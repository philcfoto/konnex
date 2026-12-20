import Stripe from "stripe";

// Stripe runs in test mode only. Live keys are refused outright so the demo
// can never take a real payment. With no keys the checkout simulates
// Stripe's test cards, clearly labelled, through the same confirmation path.
export type PaymentMode = "stripe" | "simulated";

export function paymentMode(): PaymentMode {
  const sk = process.env.STRIPE_SECRET_KEY ?? "";
  if (!sk) return "simulated";
  if (!sk.startsWith("sk_test_") && !sk.startsWith("rk_test_")) {
    throw new Error("STRIPE_SECRET_KEY must be a test-mode key (sk_test_...). Live keys are not allowed in the demo.");
  }
  return "stripe";
}

let client: Stripe | null = null;
export function stripe(): Stripe {
  if (paymentMode() !== "stripe") throw new Error("Stripe is not configured");
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY!);
  return client;
}

/** Stripe test card numbers the simulated checkout understands. */
export const SIMULATED_CARDS: Record<string, "ok" | "decline" | "3ds"> = {
  "4242424242424242": "ok",
  "4000002760003184": "3ds",
  "4000000000009995": "decline",
};
