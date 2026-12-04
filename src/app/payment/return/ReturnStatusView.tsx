"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EsimDeliveryCard, type DeliveredEsim } from "@/components/checkout/EsimDeliveryCard";
import { clearCart, PENDING_CART_REF_KEY } from "@/components/cart/useCart";
import { InstallSteps } from "@/components/how/InstallSteps";
import { Check, ArrowRight, Shield } from "@/components/ui/icons";

interface OrderStatusResponse {
  transactionRef: string;
  status: "pending" | "processed" | "failed" | "refunded";
  planTitle: string;
  planData: string;
  planDays: number;
  amountCents: number;
  currency: string;
  customerEmail: string;
  completedAt: string | null;
  esimActivationCode: string | null;
  esimSmdpAddress: string | null;
  esims?: DeliveredEsim[];
}

export function ReturnStatusView({ initialRef }: { initialRef: string }) {
  const [ref] = useState(initialRef);
  const [order, setOrder] = useState<OrderStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState(0);
  const paidRef = order?.status === "processed" && order.esimActivationCode ? order.transactionRef : null;

  // Empty the cart once the order it was checked out into is paid.
  useEffect(() => {
    if (paidRef && sessionStorage.getItem(PENDING_CART_REF_KEY) === paidRef) {
      sessionStorage.removeItem(PENDING_CART_REF_KEY);
      clearCart();
    }
  }, [paidRef]);

  useEffect(() => {
    let ignore = false;

    async function checkStatus() {
      if (!ref) {
        if (!ignore) {
          setError("No transaction reference provided.");
          setLoading(false);
        }
        return;
      }

      try {
        const res = await fetch(`/api/payments/orders/${encodeURIComponent(ref)}/status`, {
          cache: "no-store",
        });

        if (!res.ok) {
          if (!ignore) {
            setError(
              res.status === 404
                ? "Order not found. Please verify your reference or contact support."
                : "Failed to retrieve order status from server."
            );
            setLoading(false);
          }
          return;
        }

        const data: OrderStatusResponse = await res.json();
        if (!ignore) {
          setOrder(data);
          setLoading(false);
        }
      } catch {
        if (!ignore) {
          setError("Network error checking order status.");
          setLoading(false);
        }
      }
    }

    checkStatus();
    return () => {
      ignore = true;
    };
  }, [ref, pollCount]);

  // Polling while status is pending (up to 40 polls, every 2.5 seconds)
  useEffect(() => {
    if (!order || order.status !== "pending") return;
    if (pollCount > 40) return;

    const timer = setTimeout(() => {
      setPollCount((prev) => prev + 1);
    }, 2500);

    return () => clearTimeout(timer);
  }, [order, pollCount]);

  if (loading) {
    return (
      <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
        <span className="relative inline-grid size-12 place-items-center rounded-full bg-surface">
          <span className="absolute inset-0 rounded-full border border-aurora-1/50 animate-pulse-ring" />
          <span className="size-2 rounded-full bg-emerald" />
        </span>
        <h2 className="mt-4 font-display text-2xl text-ink">Checking order status…</h2>
        <p className="mt-1 text-sm text-ink-muted">Verifying with secure banking gateway.</p>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-danger-soft text-danger">!</div>
        <h2 className="mt-4 font-display text-2xl text-ink">Order lookup</h2>
        <p className="mt-2 text-sm text-danger">{error || "Could not retrieve order details."}</p>
        <div className="mt-6">
          <Link href="/destinations" className="inline-flex h-12 items-center gap-2 rounded-full bg-aurora px-6 text-sm font-medium text-on-aurora">
            Browse eSIM plans <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    );
  }

  // 1. Success state for Wallet Top-up
  if (order.status === "processed" && (!order.esimActivationCode || order.planTitle === "Wallet Top-up")) {
    const receiptUrl = `/api/payments/orders/${encodeURIComponent(order.transactionRef)}/invoice?email=${encodeURIComponent(order.customerEmail)}`;
    return (
      <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
        <span className="relative inline-grid size-16 place-items-center rounded-full bg-emerald text-on-aurora animate-fade-up">
          <span aria-hidden className="absolute inset-0 rounded-full border border-aurora-1/60 animate-pulse-ring" />
          <Check className="size-7" />
        </span>
        <h1 className="mt-4 font-display text-3xl text-ink">Balance topped up!</h1>
        <p className="mt-2 text-ink-muted">
          Your wallet was credited with{" "}
          <span className="font-semibold text-ink">€{(order.amountCents / 100).toFixed(2)}</span>.
        </p>
        <div className="mt-6 rounded-field bg-night p-4 text-left font-mono text-xs">
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Reference:</span>
            <span className="text-ink">{order.transactionRef}</span>
          </p>
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Amount:</span>
            <span className="font-semibold text-teal">+ €{(order.amountCents / 100).toFixed(2)}</span>
          </p>
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Status:</span>
            <span className="text-emerald">Payment Confirmed</span>
          </p>
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            href="/account?tab=wallet"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-aurora px-6 text-sm font-medium text-on-aurora"
          >
            Go to My Account <ArrowRight className="size-4" />
          </Link>
          <a
            href={receiptUrl}
            download
            className="inline-flex h-11 items-center gap-2 rounded-full glass px-5 text-sm font-medium text-ink hover:border-emerald"
          >
            Download Receipt
          </a>
        </div>
      </div>
    );
  }

  // 2. Success state: eSIM purchase
  if (order.status === "processed" && order.esimActivationCode) {
    const invoiceUrl = `/api/payments/orders/${encodeURIComponent(order.transactionRef)}/invoice?email=${encodeURIComponent(order.customerEmail)}`;
    const esims: DeliveredEsim[] = order.esims?.length
      ? order.esims
      : [
          {
            esimRef: order.transactionRef,
            title: order.planTitle,
            flag: "🌐",
            dataLabel: order.planData,
            days: order.planDays,
            activationCode: order.esimActivationCode,
            smdpAddress: order.esimSmdpAddress ?? "",
          },
        ];

    return (
      <div className="mx-auto max-w-3xl">
        <div className="text-center">
          <span className="relative inline-grid size-16 place-items-center rounded-full bg-emerald text-on-aurora animate-fade-up">
            <span aria-hidden className="absolute inset-0 rounded-full border border-aurora-1/60 animate-pulse-ring" />
            <span aria-hidden className="absolute -inset-2 rounded-full border border-aurora-2/30 animate-pulse-ring [animation-delay:0.6s]" />
            <Check className="size-7" />
          </span>
          <h1 className="mt-4 font-display text-4xl text-ink">Payment confirmed</h1>
          <p className="mt-2 text-ink-muted">
            Order <span className="font-mono text-ink">{order.transactionRef}</span> · a confirmation invoice was sent to{" "}
            <span className="font-medium text-ink">{order.customerEmail}</span>.
          </p>
        </div>

        {/* eSIM delivery cards — one per issued eSIM */}
        <div className="mt-8 space-y-6">
          {esims.map((esim, i) => (
            <EsimDeliveryCard key={esim.esimRef} esim={esim} index={i + 1} total={esims.length}>
              {i === 0 ? (
                <a
                  href={invoiceUrl}
                  download
                  className="inline-flex h-10 items-center gap-2 rounded-full glass px-4 text-sm font-medium text-ink hover:border-emerald"
                >
                  Download PDF Invoice
                </a>
              ) : null}
            </EsimDeliveryCard>
          ))}
        </div>

        {/* Installation Guide */}
        <div className="mt-6 rounded-panel glass p-6 sm:p-8">
          <h3 className="font-display text-2xl text-ink">Install in about a minute</h3>
          <p className="mb-5 mt-1 text-sm text-ink-muted">Select your device operating system below.</p>
          <InstallSteps />
        </div>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            href="/account?tab=esims"
            className="inline-flex h-12 items-center gap-2 rounded-full bg-aurora px-6 font-medium text-on-aurora hover:brightness-[1.06]"
          >
            Go to My Account <ArrowRight className="size-4" />
          </Link>
          <Link
            href="/destinations"
            className="inline-flex h-12 items-center rounded-full glass px-6 font-medium text-ink hover:border-hairline-strong"
          >
            Add another destination
          </Link>
        </div>
      </div>
    );
  }

  // 2. Pending confirmation state (Polling)
  if (order.status === "pending") {
    return (
      <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
        <span className="relative inline-grid size-14 place-items-center rounded-full bg-emerald/10 text-emerald">
          <span className="absolute inset-0 rounded-full border border-emerald/40 animate-pulse-ring" />
          <Shield className="size-6" />
        </span>
        <h2 className="mt-4 font-display text-2xl text-ink">Awaiting payment confirmation</h2>
        <p className="mt-2 text-sm text-ink-muted">
          Your payment is being confirmed by Corefy / Sterling Pay. This usually takes just a few seconds.
        </p>

        <div className="mt-6 rounded-field bg-surface p-4 text-left font-mono text-xs">
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Reference:</span>
            <span className="font-semibold text-ink">{order.transactionRef}</span>
          </p>
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Plan:</span>
            <span className="text-ink">{order.planTitle} ({order.planData})</span>
          </p>
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Total:</span>
            <span className="text-ink">€{(order.amountCents / 100).toFixed(2)}</span>
          </p>
          <p className="flex justify-between py-1">
            <span className="text-ink-muted">Status:</span>
            <span className="text-emerald animate-pulse">Waiting for gateway webhook…</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => setPollCount((p) => p + 1)}
          className="mt-6 inline-flex h-11 items-center gap-2 rounded-full glass px-5 text-sm font-medium text-ink hover:border-hairline-strong"
        >
          Refresh status
        </button>
      </div>
    );
  }

  // 3. Failed or Terminated state
  if (order.status === "failed") {
    return (
      <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-danger-soft text-danger">✕</div>
        <h2 className="mt-4 font-display text-2xl text-ink">Payment not completed</h2>
        <p className="mt-2 text-sm text-ink-muted">
          The payment provider reported that this transaction was not completed or was cancelled.
        </p>
        <div className="mt-4 rounded-field bg-night p-3 font-mono text-xs text-ink-muted">
          Reference: {order.transactionRef}
        </div>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            href="/destinations"
            className="inline-flex h-12 items-center gap-2 rounded-full bg-aurora px-6 text-sm font-medium text-on-aurora"
          >
            Try another plan <ArrowRight className="size-4" />
          </Link>
          <Link
            href="/help"
            className="inline-flex h-12 items-center rounded-full glass px-6 text-sm font-medium text-ink"
          >
            Contact support
          </Link>
        </div>
      </div>
    );
  }

  // 4. Refunded state
  return (
    <div className="mx-auto max-w-lg rounded-panel glass p-8 text-center">
      <div className="mx-auto grid size-12 place-items-center rounded-full bg-surface text-ink-muted">↺</div>
      <h2 className="mt-4 font-display text-2xl text-ink">Order refunded</h2>
      <p className="mt-2 text-sm text-ink-muted">
        This transaction has been refunded. Associated eSIM credits were reversed.
      </p>
      <div className="mt-4 rounded-field bg-night p-3 font-mono text-xs text-ink-muted">
        Reference: {order.transactionRef}
      </div>
    </div>
  );
}
