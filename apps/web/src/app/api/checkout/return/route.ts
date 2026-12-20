import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { BASKET_COOKIE } from "@/lib/basket";
import { confirmFromIntent } from "@/lib/confirm";
import { cookieOpts } from "@/lib/http";
import { ORDERS_COOKIE, PENDING_COOKIE } from "@/lib/orders";
import { paymentMode, stripe } from "@/lib/stripe";

/**
 * Stripe redirects here after the Payment Element (including 3D Secure).
 * The PaymentIntent is fetched from Stripe, so a forged query string can't
 * mark an order paid; this also covers local runs without webhook forwarding.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("payment_intent");
  const jar = await cookies();
  const pending = jar.get(PENDING_COOKIE)?.value;
  if (paymentMode() !== "stripe" || !id || !/^pi_[A-Za-z0-9_]+$/.test(id)) {
    return NextResponse.redirect(new URL("/checkout", url));
  }
  const pi = await stripe().paymentIntents.retrieve(id);
  if (pi.metadata.order_number !== pending) return NextResponse.redirect(new URL("/checkout?error=expired", url));
  if (pi.status !== "succeeded" && pi.status !== "processing") {
    return NextResponse.redirect(new URL("/checkout?error=payment", url));
  }
  await confirmFromIntent(pi);
  const placed = new Set((jar.get(ORDERS_COOKIE)?.value ?? "").split(",").filter(Boolean));
  placed.add(pi.metadata.order_number);
  jar.set(ORDERS_COOKIE, [...placed].slice(-10).join(","), cookieOpts(90));
  jar.delete(PENDING_COOKIE);
  jar.delete(BASKET_COOKIE);
  return NextResponse.redirect(new URL(`/order/${pi.metadata.order_number}`, url));
}
