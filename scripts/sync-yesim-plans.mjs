#!/usr/bin/env node
/**
 * Snapshots the Yesim partner plan list into src/lib/data/yesim-plans.json.
 * The storefront sells only plans present in this file, so every plan a
 * customer can buy maps to a real Yesim plan id.
 *
 * Usage: node --env-file=.env scripts/sync-yesim-plans.mjs
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = process.env.YESIM_API_URL || "https://partners-api.yesim.biz";
const token = process.env.YESIM_API_KEY;
if (!token) {
  console.error("YESIM_API_KEY is not set");
  process.exit(1);
}

const res = await fetch(`${base}/plans?token=${encodeURIComponent(token)}`);
if (!res.ok) {
  console.error(`Yesim /plans → ${res.status}`, await res.text());
  process.exit(1);
}
const raw = await res.json();
if (!Array.isArray(raw) || !raw.length) {
  console.error("Unexpected /plans response", raw);
  process.exit(1);
}

const toData = (d) => (String(d).toLowerCase() === "unlimited" ? null : Number(d));

/** Plan shapes the storefront sells: [GB or null for unlimited, days]. */
const SOLD = [
  [1, 7],
  [3, 7],
  [5, 15],
  [10, 30],
  [20, 30],
  [null, 7],
  [null, 15],
  [null, 30],
];
const isSold = (gb, days) => SOLD.some(([g, d]) => g === gb && d === days);

/**
 * Retail floor: never sell below Yesim cost × MIN_MARKUP. Only the floor is
 * written to the snapshot (it ships to the browser), not the wholesale cost.
 */
const MIN_MARKUP = 1.6;
const floorPrice = (cost) => Math.ceil(cost * MIN_MARKUP * 100) / 100;
/** Global plans: fixed retail = cost × 1.7, rounded up to x.99. */
const globalPrice = (cost) => Math.ceil(cost * 1.7) - 0.01;

/** Compact shape (shipped to the browser too): { iso2: { ops, plans: [[yesimId, gb|null, days, minPriceEur]] } } */
const countries = {};
for (const p of raw) {
  if (p.plan_type !== "country" || !/^[A-Z]{2}$/.test(p.countryIso2)) continue;
  const gb = toData(p.data);
  const days = Number(p.days);
  if (!isSold(gb, days)) continue;
  const iso2 = p.countryIso2.toLowerCase();
  const entry = (countries[iso2] ??= { ops: [], plans: [] });
  for (const op of String(p.operators || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!entry.ops.includes(op)) entry.ops.push(op);
  }
  if (entry.plans.some(([, g, d]) => g === gb && d === days)) continue; // keep the first duplicate
  entry.plans.push([p.id, gb, days, floorPrice(Number(p.price))]);
}
for (const entry of Object.values(countries)) {
  entry.plans.sort((a, b) => (a[1] === null) - (b[1] === null) || a[2] - b[2] || (a[1] ?? 0) - (b[1] ?? 0));
}

const global = raw
  .filter((p) => p.plan_type === "region" && /^Global Package /.test(p.name))
  .map((p) => ({
    id: p.id,
    dataGb: toData(p.data),
    days: Number(p.days),
    price: globalPrice(Number(p.price)),
    countries: String(p.countryIso2 || "").split(",").filter(Boolean).length,
  }))
  .sort((a, b) => a.price - b.price);

const out = {
  syncedAt: new Date().toISOString(),
  currency: raw[0]?.currency ?? "EUR",
  countries: Object.fromEntries(Object.entries(countries).sort(([a], [b]) => a.localeCompare(b))),
  global,
};
const file = fileURLToPath(new URL("../src/lib/data/yesim-plans.json", import.meta.url));
writeFileSync(file, JSON.stringify(out) + "\n");
console.log(`Wrote ${Object.keys(countries).length} countries and ${global.length} global plans → ${file}`);
