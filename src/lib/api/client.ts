import "server-only";
import type { Country, Plan } from "@/lib/types";
import { countries } from "@/lib/data/countries";
import { plansFor, yesimPlanIdFor } from "@/lib/data/plans";

/**
 * Yesim Partner API client (core.yesim.biz).
 * Docs: https://documenter.getpostman.com/view/19324374/2sA3kbgy28
 *
 * Auth is a `token` query parameter (from core.yesim.biz → API token).
 * The catalogue is served from the committed snapshot of /plans
 * (src/lib/data/yesim-plans.json); only eSIM issuance calls the API live.
 */
const BASE_URL = (process.env.YESIM_API_URL || "https://partners-api.yesim.biz").replace(/\/+$/, "");
const API_KEY = process.env.YESIM_API_KEY;

export class YesimError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "YesimError";
  }
}

async function call<T>(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<T> {
  if (!API_KEY) throw new YesimError("YESIM_API_KEY is not configured");
  const qs = new URLSearchParams({ ...params, token: API_KEY });
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}?${qs}`, { method, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new YesimError(`Yesim ${path} request failed: ${(err as Error).message}`);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!res.ok) {
    // Errors come back as a JSON array of messages, e.g. ["eSIMs out of stock"].
    const msg = Array.isArray(body) ? body.join("; ") : typeof body === "string" ? body : JSON.stringify(body);
    throw new YesimError(`Yesim ${path} → ${res.status}: ${msg.slice(0, 300)}`, res.status);
  }
  return body as T;
}

/** Catalogue (snapshot-backed; kept async so callers don't change if it goes live). */
export async function fetchCountries(): Promise<Country[]> {
  return countries;
}

export async function fetchPlans(countrySlug: string): Promise<Plan[]> {
  return plansFor(countrySlug);
}

export interface OrderResult {
  /** Yesim ICCID of the issued eSIM. */
  orderId: string;
  iccid: string;
  /** Full LPA string, e.g. `LPA:1$smdp.io$K2-…` — this is what the QR code encodes. */
  qrCode: string;
  activationCode: string;
  smdpAddress: string;
  iosInstallUrl?: string;
  androidInstallUrl?: string;
}

interface YesimSim {
  iccid?: string;
  qrcode?: string;
  ios_tap_link?: string;
  android_tap_link?: string;
}

/** `LPA:1$smdp.io$K2-ABC` → { smdp: "smdp.io", matchingId: "K2-ABC" }. */
export function parseLpa(lpa: string): { smdp: string; matchingId: string } {
  const [, smdp = "", matchingId = ""] = lpa.split("$");
  return { smdp, matchingId };
}

/**
 * Issues a real eSIM with the plan attached (Yesim /new_esim).
 * `paymentId` is stored by Yesim as the transaction reference (our order ref),
 * so Yesim's order history can be reconciled with ours.
 * Throws YesimError on any failure — never returns a placeholder eSIM.
 */
export async function createOrder(planId: string, paymentId: string): Promise<OrderResult> {
  const yesimPlanId = yesimPlanIdFor(planId);
  if (!yesimPlanId) throw new YesimError(`No Yesim plan mapped for ${planId}`);

  const sim = await call<YesimSim | string[]>("GET", "/new_esim", { plan_id: yesimPlanId, payment_id: paymentId });
  if (Array.isArray(sim) || !sim || typeof sim !== "object") {
    throw new YesimError(`Yesim /new_esim: ${Array.isArray(sim) ? sim.join("; ") : "unexpected response"}`);
  }
  if (!sim.iccid || !sim.qrcode?.startsWith("LPA:")) {
    throw new YesimError("Yesim /new_esim returned no ICCID or QR code");
  }
  const { smdp } = parseLpa(sim.qrcode);
  return {
    orderId: sim.iccid,
    iccid: sim.iccid,
    qrCode: sim.qrcode,
    activationCode: sim.qrcode,
    smdpAddress: smdp,
    iosInstallUrl: sim.ios_tap_link,
    androidInstallUrl: sim.android_tap_link,
  };
}

/** Partner account balance (for monitoring). */
export async function fetchBalance(): Promise<{ balance: number; currency: string }> {
  return call("GET", "/balance", {});
}
