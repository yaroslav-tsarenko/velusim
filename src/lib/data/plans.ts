import type { Country, Plan } from "@/lib/types";
import { getCountry, basePriceOf } from "@/lib/data/countries";
import yesim from "@/lib/data/yesim-plans.json";
import { YESIM_COUNTRIES as SNAPSHOT, retailPrice } from "@/lib/data/pricing";

/**
 * Plans come from the Yesim partner catalogue snapshot
 * (src/lib/data/yesim-plans.json, refreshed with `scripts/sync-yesim-plans.mjs`).
 * Every plan listed here maps 1:1 to a real Yesim plan id, so what the customer
 * buys (data and validity) is exactly what Yesim issues.
 *
 * Prices follow `retailPrice` (src/lib/data/pricing.ts), so no plan sells at a loss.
 */
/** True when Yesim sells plans for this country (ISO alpha-2, lowercase). */
export function hasYesimCoverage(slug: string): boolean {
  return Boolean(SNAPSHOT[slug]?.plans.length);
}

export function plansFor(slug: string): Plan[] {
  const country = getCountry(slug);
  if (!country) return [];
  return buildPlans(country);
}

function buildPlans(country: Country): Plan[] {
  const entry = SNAPSHOT[country.slug];
  if (!entry) return [];
  const speed = country.speeds.includes("5G") ? "5G" : "4G";
  const network = entry.ops[0] ?? country.networks[0];
  let unlimitedBadged = false;

  return entry.plans.map(([yesimPlanId, dataGb, days, minPrice]) => {
    const unlimited = dataGb === null;
    let badge: Plan["badge"];
    if (!unlimited && dataGb === 3) badge = "BESTSELLER";
    if (unlimited && !unlimitedBadged) {
      badge = "UNLIMITED";
      unlimitedBadged = true;
    }
    return {
      id: `${country.slug}-${unlimited ? "unl" : dataGb}-${days}`,
      countrySlug: country.slug,
      dataGb,
      unlimited: unlimited || undefined,
      validityDays: days,
      network,
      speed,
      price: retailPrice(basePriceOf(country.slug), dataGb, days, minPrice),
      badge,
      yesimPlanId,
    };
  });
}

export function getPlan(id: string): Plan | undefined {
  const slug = id.split("-")[0];
  return plansFor(slug).find((p) => p.id === id);
}

export function formatData(plan: Pick<Plan, "dataGb" | "unlimited">): string {
  if (plan.unlimited) return "Unlimited";
  return `${plan.dataGb} GB`;
}

export interface GlobalPlan {
  id: string;
  dataGb: number;
  days: number;
  price: number;
  countries: number;
  yesimPlanId: string;
}

/** Yesim "Global Package" plans (one eSIM, ~120 countries). */
export const globalPlans: GlobalPlan[] = yesim.global.map((g) => ({
  id: `global-${g.dataGb}-${g.days}`,
  dataGb: Number(g.dataGb),
  days: g.days,
  price: g.price,
  countries: g.countries,
  yesimPlanId: g.id,
}));

export function getGlobalPlan(id: string): GlobalPlan | undefined {
  return globalPlans.find((g) => g.id === id);
}

/** Yesim plan id for any sellable plan id (country or global). */
export function yesimPlanIdFor(planId: string): string | undefined {
  return planId.startsWith("global-") ? getGlobalPlan(planId)?.yesimPlanId : getPlan(planId)?.yesimPlanId;
}
