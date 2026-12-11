import yesim from "@/lib/data/yesim-plans.json";

/**
 * Yesim catalogue snapshot (src/lib/data/yesim-plans.json, refreshed with
 * `node --env-file=.env scripts/sync-yesim-plans.mjs`) and the retail price rule.
 */
export type SnapshotPlan = [yesimId: string, dataGb: number | null, days: number, minPrice: number];
export interface SnapshotCountry {
  ops: string[];
  plans: SnapshotPlan[];
}

export const YESIM_COUNTRIES = yesim.countries as unknown as Record<string, SnapshotCountry>;

/** Unlimited price multipliers over the country's base price, by validity. */
const UNLIMITED_FACTOR: Record<number, number> = { 7: 4.5, 15: 6.5, 30: 9 };

function curvePrice(base: number, dataGb: number | null, days: number): number {
  if (dataGb === null) return base * (UNLIMITED_FACTOR[days] ?? days * 0.6);
  const dayFactor = days >= 30 ? 1.15 : 1;
  return base + base * 0.62 * (dataGb - 1) * dayFactor;
}

/** Retail price: the country's price curve, never below the snapshot floor (Yesim cost × markup). */
export function retailPrice(base: number, dataGb: number | null, days: number, minPrice: number): number {
  return Math.round(Math.max(curvePrice(base, dataGb, days), minPrice) * 100) / 100;
}
