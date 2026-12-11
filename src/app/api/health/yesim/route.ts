import { NextResponse } from "next/server";
import { fetchBalance } from "@/lib/api/client";

export const dynamic = "force-dynamic";

/**
 * Liveness of the Yesim integration: reports only whether the configured API
 * token works (no balance or account data is exposed).
 */
export async function GET() {
  try {
    const { balance } = await fetchBalance();
    return NextResponse.json({ ok: typeof balance === "number" });
  } catch (err) {
    console.error("[health] Yesim check failed:", (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
