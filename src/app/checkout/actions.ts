"use server";

import { z } from "zod";
import { sql, ensureSchema, hasDatabase } from "@/lib/auth/db";
import { readSession } from "@/lib/auth/session";
import { createOrder as issueEsimOrder, type OrderResult } from "@/lib/api/client";
import { sendMail, invoiceEmail, esimQrAttachments } from "@/lib/auth/mailer";
import { generateInvoicePdf } from "@/lib/auth/invoice";
import { getPlan } from "@/lib/data/plans";
import {
  createLocalOrder,
  lockOrderForPayment,
  attachProviderHpp,
  type CustomerSnapshot,
} from "@/lib/payments/orders";
import { createPaymentInvoice } from "@/lib/payments/corefy/client";
import { logCorefyEvent } from "@/lib/payments/corefy/logger";
import { getCurrentUser } from "@/lib/auth/dal";
import { TOP_UP_MIN_EUR, TOP_UP_MAX_EUR, CARD_PAYMENT_MIN_EUR } from "@/lib/payments/limits";
import type { CartLine } from "@/lib/cart";
import { resolveCart, describeCart, type ResolvedCart } from "@/lib/data/cart";
import { generateTransactionRef, type IssuedEsim } from "@/lib/payments/orders";

const checkoutCustomerSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(60),
  lastName: z.string().trim().min(1, "Last name is required").max(60),
  email: z.string().trim().email("Invalid email address").toLowerCase(),
  phone: z.string().trim().min(6, "Phone number is too short").max(25),
  country: z.string().trim().length(2, "Country must be a 2-letter ISO code").toUpperCase(),
  street: z.string().trim().min(2, "Street address is required").max(120),
  city: z.string().trim().min(1, "City is required").max(80),
  postalCode: z.string().trim().min(2, "Postal code is required").max(20),
});

export type CheckoutCustomerInput = z.infer<typeof checkoutCustomerSchema>;

export interface CreateCorefyPaymentResult {
  ok: boolean;
  hppUrl?: string;
  transactionRef?: string;
  error?: string;
}

/**
 * Initiates an HPP payment flow with Corefy / Sterling Pay:
 * 1. Validates buyer data.
 * 2. Calculates total amount on the server (never trusts client amount).
 * 3. Creates a local order with status 'pending' and fixes customer snapshot.
 * 4. Locks the order with payment_requested_at.
 * 5. Calls Corefy API /payment-invoices.
 * 6. Stores provider invoice ID and returns verified HPP URL.
 */
export async function createCorefyPayment(
  items: CartLine[],
  rawCustomer: CheckoutCustomerInput
): Promise<CreateCorefyPaymentResult> {
  const cart = resolveCart(items);
  if (!cart) {
    return { ok: false, error: "Your order is empty or contains a plan we no longer sell." };
  }

  const parsed = checkoutCustomerSchema.safeParse(rawCustomer);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid form fields." };
  }
  const customer: CustomerSnapshot = parsed.data;

  if (cart.totalCents < CARD_PAYMENT_MIN_EUR * 100) {
    return {
      ok: false,
      error: `Card payments start at €${CARD_PAYMENT_MIN_EUR}. Add more eSIMs to your order or pay from your balance.`,
    };
  }

  // Session user if authenticated
  let userId: number | null = null;
  const session = await readSession();
  if (session?.userId) {
    userId = Number(session.userId);
  }

  // 1. Create local order with status 'pending'
  const order = await createLocalOrder({
    items,
    userId,
    customer,
  });

  // 2. Lock order for payment (payment_requested_at)
  await lockOrderForPayment(order.transactionRef);

  // If HPP URL already exists on this order, return existing (preventing duplicate invoices)
  if (order.hppUrl) {
    return { ok: true, hppUrl: order.hppUrl, transactionRef: order.transactionRef };
  }

  // 3. Call Corefy API
  try {
    const invoice = await createPaymentInvoice({
      transactionRef: order.transactionRef,
      amountEur: order.amountCents / 100,
      description: `Velusim eSIM: ${order.planTitle} (${order.planData})`.slice(0, 250),
      customer: {
        userId,
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        phone: customer.phone,
        country: customer.country,
        street: customer.street,
        city: customer.city,
        postalCode: customer.postalCode,
      },
    });

    // 4. Save provider invoice ID & HPP URL
    await attachProviderHpp(order.transactionRef, invoice.invoiceId, invoice.hppUrl);

    return {
      ok: true,
      hppUrl: invoice.hppUrl,
      transactionRef: order.transactionRef,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logCorefyEvent({
      level: "error",
      event: "checkout_create_payment_failed",
      transactionRef: order.transactionRef,
      error: errorMsg,
    });

    return {
      ok: false,
      transactionRef: order.transactionRef,
      error: errorMsg || "Failed to initialize payment gateway. Please try again.",
    };
  }
}

export interface WalletPayResult {
  ok: boolean;
  error?: string;
  /** Reference shared by every eSIM of this purchase. */
  ref?: string;
  esims?: IssuedEsim[];
}

/**
 * Initiates an HPP payment flow with Corefy / Sterling Pay specifically for Wallet Top-up.
 */
export async function createWalletTopUpPayment(amountEur: number): Promise<CreateCorefyPaymentResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Please sign in to top up your balance." };
  }

  if (!Number.isFinite(amountEur) || amountEur < TOP_UP_MIN_EUR || amountEur > TOP_UP_MAX_EUR) {
    return { ok: false, error: `Please enter an amount between €${TOP_UP_MIN_EUR} and €${TOP_UP_MAX_EUR}.` };
  }

  const amountCents = Math.round(amountEur * 100);

  const customerSnapshot: CustomerSnapshot = {
    firstName: user.firstName || "Customer",
    lastName: user.lastName || "Account",
    email: user.email,
    phone: user.phone || "+447476928624",
    country: user.country || "GB",
    street: user.street || "Main Street 1",
    city: user.city || "London",
    postalCode: user.postalCode || "SW1A 1AA",
  };

  const order = await createLocalOrder({
    planId: "wallet-topup",
    userId: user.id,
    amountCents,
    customer: customerSnapshot,
  });

  await lockOrderForPayment(order.transactionRef);

  if (order.hppUrl) {
    return { ok: true, hppUrl: order.hppUrl, transactionRef: order.transactionRef };
  }

  try {
    const invoice = await createPaymentInvoice({
      transactionRef: order.transactionRef,
      amountEur: Number((amountCents / 100).toFixed(2)),
      description: `Velusim Wallet Top-up: €${(amountCents / 100).toFixed(2)} credits`,
      customer: {
        userId: user.id,
        firstName: customerSnapshot.firstName,
        lastName: customerSnapshot.lastName,
        email: customerSnapshot.email,
        phone: customerSnapshot.phone,
        country: customerSnapshot.country,
        street: customerSnapshot.street,
        city: customerSnapshot.city,
        postalCode: customerSnapshot.postalCode,
      },
    });

    await attachProviderHpp(order.transactionRef, invoice.invoiceId, invoice.hppUrl);

    return {
      ok: true,
      hppUrl: invoice.hppUrl,
      transactionRef: order.transactionRef,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logCorefyEvent({
      level: "error",
      event: "wallet_topup_payment_failed",
      transactionRef: order.transactionRef,
      error: errorMsg,
    });

    return {
      ok: false,
      transactionRef: order.transactionRef,
      error: errorMsg || "Failed to initialize payment gateway. Please try again.",
    };
  }
}

/**
 * Charges a signed-in buyer's wallet balance for the order and issues one eSIM
 * per unit. Units that fail to issue are credited back.
 */
export async function payWithBalance(items: CartLine[]): Promise<WalletPayResult> {
  const cart = resolveCart(items);
  if (!cart) return { ok: false, error: "Your order is empty or contains a plan we no longer sell." };
  if (!hasDatabase()) return { ok: false, error: "Balance payments are unavailable right now." };

  const session = await readSession();
  if (!session) return { ok: false, error: "Please sign in to pay from your balance." };
  const userId = Number(session.userId);
  const totalCents = cart.totalCents;

  await ensureSchema();
  const rows = await sql()`SELECT email, first_name, balance_cents FROM users WHERE id = ${userId} LIMIT 1`;
  if (!rows.length) return { ok: false, error: "Account not found." };
  const email = rows[0].email as string;
  const firstName = (rows[0].first_name as string | null) ?? undefined;
  if (Number(rows[0].balance_cents) < totalCents) {
    return { ok: false, error: "Your balance is too low for this order. Top up and try again." };
  }

  const debit = await sql()`
    UPDATE users SET balance_cents = balance_cents - ${totalCents}
    WHERE id = ${userId} AND balance_cents >= ${totalCents}
    RETURNING id
  `;
  if (!debit.length) return { ok: false, error: "Your balance changed. Please try again." };

  const ref = generateTransactionRef();
  const units = cart.lines.flatMap((l) => Array.from({ length: l.qty }, () => l));
  const esims: IssuedEsim[] = [];
  let refundCents = 0;

  for (const [i, line] of units.entries()) {
    const esimRef = units.length === 1 ? ref : `${ref}-${i + 1}`;
    let issued: OrderResult;
    try {
      issued = await issueEsimOrder(line.plan.id, esimRef);
    } catch (err) {
      console.error("[checkout] Balance purchase could not issue eSIM", esimRef, err);
      refundCents += line.unitCents;
      continue;
    }
    const esim: IssuedEsim = {
      esimRef,
      planId: line.plan.id,
      title: line.plan.title,
      flag: line.plan.flag,
      dataLabel: line.plan.data,
      days: line.plan.days,
      activationCode: issued.activationCode,
      smdpAddress: issued.smdpAddress,
    };
    esims.push(esim);
    try {
      await sql()`
        INSERT INTO esims (user_id, order_ref, parent_ref, email, plan_id, country_slug, title, flag, data_label, days, price_cents, activation_code, smdp_address, iccid)
        VALUES (${userId}, ${esimRef}, ${ref}, ${email}, ${line.plan.id}, ${getPlan(line.plan.id)?.countrySlug ?? null}, ${line.plan.title}, ${line.plan.flag}, ${line.plan.data}, ${line.plan.days}, ${line.unitCents}, ${esim.activationCode}, ${esim.smdpAddress}, ${issued.iccid})
        ON CONFLICT (order_ref) DO NOTHING
      `;
    } catch (err) {
      console.error("[checkout] Failed to persist balance eSIM", esimRef, err);
    }
  }

  if (refundCents > 0) {
    await sql()`UPDATE users SET balance_cents = balance_cents + ${refundCents} WHERE id = ${userId}`;
  }
  if (!esims.length) {
    return { ok: false, error: "We couldn't issue the eSIM. Your balance was not charged." };
  }

  const chargedCents = totalCents - refundCents;
  await recordBalancePurchase({ ref, cart, esims, email, firstName, userId, chargedCents });
  return { ok: true, ref, esims };
}

async function recordBalancePurchase(args: {
  ref: string;
  cart: ResolvedCart;
  esims: IssuedEsim[];
  email: string;
  firstName?: string;
  userId: number;
  chargedCents: number;
}): Promise<void> {
  const { ref, cart, esims, email, firstName, userId, chargedCents } = args;
  // Bill only what was actually issued.
  const issuedCount = new Map<string, number>();
  for (const e of esims) issuedCount.set(e.planId, (issuedCount.get(e.planId) ?? 0) + 1);
  const lines = cart.lines
    .filter((l) => issuedCount.has(l.plan.id))
    .map((l) => ({
      title: l.plan.title,
      dataLabel: l.plan.data,
      days: l.plan.days,
      unitPriceCents: l.unitCents,
      quantity: issuedCount.get(l.plan.id)!,
    }));
  const summary = describeCart(cart);
  const description = esims.length === 1 ? `${esims[0].title} · ${esims[0].dataLabel}` : `${esims.length} eSIMs · ${summary.data}`;

  try {
    await sql()`
      INSERT INTO transactions (user_id, kind, description, amount_cents)
      VALUES (${userId}, 'balance_purchase', ${description.slice(0, 200)}, ${-chargedCents})
    `;
  } catch (err) {
    console.error("[checkout] Failed to record balance purchase:", err);
  }

  try {
    const first = lines[0];
    const pdf = await generateInvoicePdf({
      orderRef: ref,
      email,
      currency: "EUR",
      title: first.title,
      dataLabel: first.dataLabel,
      days: first.days,
      priceCents: chargedCents,
      lines,
      issuedAt: new Date(),
    });
    await sendMail({
      to: email,
      ...invoiceEmail({
        firstName,
        orderRef: ref,
        title: first.title,
        dataLabel: first.dataLabel,
        days: first.days,
        priceCents: chargedCents,
        lines,
        esims,
      }),
      attachments: [{ filename: `invoice-${ref}.pdf`, content: pdf }, ...(await esimQrAttachments(esims))],
    });
  } catch (err) {
    console.error("[checkout] Balance purchase invoice email failed:", err);
  }
}
