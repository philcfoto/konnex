import { revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { cookieOpts } from "@/lib/http";
import { addOrder, BASKET_COOKIE, ORDERS_COOKIE, parseRef, PENDING_COOKIE } from "@/lib/session";

/**
 * Stripe redirects here after the Payment Element (including 3D Secure).
 * The API looks the PaymentIntent up at Stripe, so a forged query string
 * can't mark an order paid; this also covers runs without the webhook.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("payment_intent");
  const jar = await cookies();
  const pending = parseRef(jar.get(PENDING_COOKIE)?.value);
  if (!id || !/^pi_[A-Za-z0-9_]+$/.test(id) || !pending) return NextResponse.redirect(new URL("/checkout", url));
  let status = "failed";
  try {
    status = (await api<{ status: string }>("/checkout/confirm", { body: { ...pending, paymentIntentId: id } })).status;
  } catch (e) {
    console.error("payment confirm failed", e);
    return NextResponse.redirect(new URL("/checkout?error=expired", url));
  }
  if (status !== "succeeded" && status !== "processing") return NextResponse.redirect(new URL("/checkout?error=payment", url));
  jar.set(ORDERS_COOKIE, addOrder(jar.get(ORDERS_COOKIE)?.value, pending), cookieOpts(90));
  jar.delete(PENDING_COOKIE);
  jar.delete(BASKET_COOKIE);
  if (status === "succeeded") revalidateTag("catalogue", "max");
  return NextResponse.redirect(new URL(`/order/${pending.orderNumber}`, url));
}
