import type { Metadata } from "next";
import { Section, Container } from "@/components/ui/Section";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { CheckoutFlow, type CheckoutItem } from "@/components/checkout/CheckoutFlow";
import { resolvePlanSummary, fallbackSummary } from "@/lib/data/summary";
import { parseItemsParam } from "@/lib/cart";
import { getCurrentUser } from "@/lib/auth/dal";
import { Pulse } from "@/components/ui/icons";

export const metadata: Metadata = {
  title: "Secure checkout",
  description: "Complete your Velusim eSIM order. Guest checkout, instant QR delivery.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/checkout" },
};

export default async function CheckoutPage({ searchParams }: PageProps<"/checkout">) {
  const sp = await searchParams;
  // `?items=plan:qty,...` checks out the cart; `?plan=id` is a single "Get this plan".
  const fromCart = typeof sp.items === "string";
  let items: CheckoutItem[];
  if (fromCart) {
    items = parseItemsParam(sp.items as string).flatMap(({ planId, qty }) => {
      const plan = resolvePlanSummary(planId);
      return plan ? [{ plan, qty }] : [];
    });
  } else {
    const planId = typeof sp.plan === "string" ? sp.plan : undefined;
    items = [{ plan: resolvePlanSummary(planId) ?? fallbackSummary(), qty: 1 }];
  }

  const user = await getCurrentUser();
  const account = user
    ? {
        email: user.email,
        balanceCents: user.balanceCents,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        country: user.country,
        street: user.street,
        city: user.city,
        postalCode: user.postalCode,
      }
    : null;

  return (
    <Section band="night" starfield aurora>
      <Container className="py-10 sm:py-14">
        <Breadcrumbs
          trail={[
            { name: "Home", path: "/" },
            { name: "Checkout", path: "/checkout" },
          ]}
        />
        <div className="mt-6 flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-teal">
          <Pulse className="size-3.5 text-emerald" /> One-page checkout · instant delivery
        </div>
        <h1 className="mt-2 font-display text-4xl text-ink sm:text-5xl">Almost there — one tap to takeoff</h1>
        <div className="mt-10">
          <CheckoutFlow items={items} source={fromCart ? "cart" : "plan"} account={account} />
        </div>
      </Container>
    </Section>
  );
}
