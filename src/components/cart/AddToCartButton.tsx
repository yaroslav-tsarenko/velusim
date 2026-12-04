"use client";

import { useState } from "react";
import Link from "next/link";
import { addToCart, useCart } from "./useCart";
import { encodeItemsParam, MAX_QTY_PER_LINE } from "@/lib/cart";
import { Cart, Check } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/** Secondary plan CTA: adds one unit to the cart and links to the cart checkout. */
export function AddToCartButton({ planId, className }: { planId: string; className?: string }) {
  const cart = useCart();
  const [justAdded, setJustAdded] = useState(false);
  const inCart = cart.lines.find((l) => l.planId === planId)?.qty ?? 0;
  const atMax = inCart >= MAX_QTY_PER_LINE;

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <button
        type="button"
        disabled={atMax}
        onClick={() => {
          addToCart(planId);
          setJustAdded(true);
          setTimeout(() => setJustAdded(false), 1600);
        }}
        className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full border border-hairline text-sm font-medium text-ink transition-colors hover:border-emerald disabled:cursor-not-allowed disabled:opacity-50"
      >
        {justAdded ? <Check className="size-4 text-emerald" /> : <Cart className="size-4" />}
        {justAdded ? "Added" : inCart ? `Add another (${inCart} in cart)` : "Add to cart"}
      </button>
      {inCart ? (
        <Link
          href={`/checkout?items=${encodeURIComponent(encodeItemsParam(cart.lines))}`}
          className="inline-flex h-10 items-center rounded-full px-3 text-sm font-medium text-emerald underline-offset-4 hover:underline"
        >
          View cart
        </Link>
      ) : null}
    </div>
  );
}
