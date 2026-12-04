import { normalizeLines, type CartLine } from "@/lib/cart";
import { resolvePlanSummary, type PlanSummary } from "./summary";

export interface ResolvedLine {
  plan: PlanSummary;
  qty: number;
  unitCents: number;
  lineCents: number;
}

export interface ResolvedCart {
  lines: ResolvedLine[];
  totalCents: number;
  units: number;
}

/**
 * Prices cart lines from the catalogue. Returns null when the cart is empty or
 * contains an unknown plan, so callers never charge for something they can't issue.
 */
export function resolveCart(input: CartLine[] | unknown): ResolvedCart | null {
  const lines = normalizeLines(input);
  if (!lines.length) return null;
  const resolved: ResolvedLine[] = [];
  for (const { planId, qty } of lines) {
    const plan = resolvePlanSummary(planId);
    if (!plan) return null;
    const unitCents = Math.round(plan.price * 100);
    resolved.push({ plan, qty, unitCents, lineCents: unitCents * qty });
  }
  return {
    lines: resolved,
    totalCents: resolved.reduce((s, l) => s + l.lineCents, 0),
    units: resolved.reduce((s, l) => s + l.qty, 0),
  };
}

/** Short order title/description used on the order row, the HPP and the invoice. */
export function describeCart(cart: ResolvedCart): { planId: string; title: string; data: string; days: number } {
  if (cart.units === 1) {
    const { plan } = cart.lines[0];
    return { planId: plan.id, title: plan.title, data: plan.data, days: plan.days };
  }
  return {
    planId: "cart",
    title: `${cart.units} eSIMs`,
    data: cart.lines
      .map((l) => `${l.plan.title} ${l.plan.data}${l.qty > 1 ? ` ×${l.qty}` : ""}`)
      .join(", ")
      .slice(0, 200),
    days: Math.max(...cart.lines.map((l) => l.plan.days)),
  };
}
