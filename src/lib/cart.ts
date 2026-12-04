/** Cart lines shared by the browser cart, the checkout URL and the server actions. */
export interface CartLine {
  planId: string;
  qty: number;
}

export const MAX_QTY_PER_LINE = 10;
export const MAX_CART_LINES = 10;

const PLAN_ID = /^[a-z0-9-]{1,64}$/;

/** Validates untrusted input, merges duplicate plans and clamps quantities. */
export function normalizeLines(input: unknown): CartLine[] {
  if (!Array.isArray(input)) return [];
  const merged = new Map<string, number>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const { planId, qty } = raw as Record<string, unknown>;
    if (typeof planId !== "string" || !PLAN_ID.test(planId)) continue;
    const n = typeof qty === "number" ? Math.floor(qty) : Number.parseInt(String(qty), 10);
    if (!Number.isFinite(n) || n < 1) continue;
    merged.set(planId, Math.min(MAX_QTY_PER_LINE, (merged.get(planId) ?? 0) + n));
  }
  return [...merged].slice(0, MAX_CART_LINES).map(([planId, qty]) => ({ planId, qty }));
}

/** `france-1-7:3,global-1-7:1` — the checkout `items` query parameter. */
export function encodeItemsParam(lines: CartLine[]): string {
  return lines.map((l) => `${l.planId}:${l.qty}`).join(",");
}

export function parseItemsParam(param: string): CartLine[] {
  return normalizeLines(
    param.split(",").map((part) => {
      const [planId, qty] = part.split(":");
      return { planId, qty: qty ?? "1" };
    }),
  );
}

export function cartUnits(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.qty, 0);
}
