"use client";

import { useSyncExternalStore } from "react";
import { MAX_QTY_PER_LINE, cartUnits, normalizeLines, type CartLine } from "@/lib/cart";

/**
 * Browser cart persisted in localStorage and shared across tabs. Prices are
 * never stored here — the server re-prices every line at checkout.
 */
const STORAGE_KEY = "velusim.cart.v1";
/** sessionStorage key: the order ref of a cart checkout sent to the card payment page. */
export const PENDING_CART_REF_KEY = "velusim.cart.pendingRef";
const EMPTY: CartLine[] = [];

let lines: CartLine[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function read(): CartLine[] {
  try {
    return normalizeLines(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]"));
  } catch {
    return EMPTY;
  }
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  lines = read();
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    lines = read();
    listeners.forEach((l) => l());
  });
}

function write(next: CartLine[]) {
  ensureLoaded();
  lines = normalizeLines(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  } catch {
    // Storage full or blocked: keep the in-memory cart for this tab.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  ensureLoaded();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  ensureLoaded();
  return lines;
}

const getServerSnapshot = () => EMPTY;

export function addToCart(planId: string, qty = 1) {
  ensureLoaded();
  const current = lines.find((l) => l.planId === planId)?.qty ?? 0;
  setCartQty(planId, Math.min(MAX_QTY_PER_LINE, current + qty));
}

export function setCartQty(planId: string, qty: number) {
  ensureLoaded();
  const exists = lines.some((l) => l.planId === planId);
  const next = exists
    ? lines.map((l) => (l.planId === planId ? { ...l, qty } : l))
    : [...lines, { planId, qty }];
  write(next.filter((l) => l.qty > 0));
}

export function replaceCart(next: CartLine[]) {
  write(next);
}

export function clearCart() {
  ensureLoaded();
  if (lines.length) write(EMPTY);
}

export function useCart() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { lines: current, units: cartUnits(current) };
}
