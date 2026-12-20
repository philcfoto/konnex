import { NextResponse } from "next/server";
import { confirmFromIntent } from "@/lib/confirm";
import { bad } from "@/lib/http";
import { paymentMode, stripe } from "@/lib/stripe";

// Stripe webhook. Locally: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.
// In AWS this moves to the integration function behind API Gateway, which
// writes to the event table; the data function then marks the order paid.
export async function POST(req: Request) {
  if (paymentMode() !== "stripe" || !process.env.STRIPE_WEBHOOK_SECRET) return bad("Webhook not configured", 404);
  const sig = req.headers.get("stripe-signature");
  if (!sig) return bad("Missing signature", 400);
  let event;
  try {
    event = stripe().webhooks.constructEvent(await req.text(), sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return bad("Invalid signature", 400);
  }
  if (event.type === "payment_intent.succeeded") {
    const result = await confirmFromIntent(event.data.object);
    return NextResponse.json({ received: true, result });
  }
  return NextResponse.json({ received: true });
}
