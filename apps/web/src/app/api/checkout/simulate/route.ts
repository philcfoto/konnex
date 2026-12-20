import { revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { api, relayError } from "@/lib/api";
import { bad } from "@/lib/http";
import { cookieOpts } from "@/lib/http";
import { addOrder, BASKET_COOKIE, ORDERS_COOKIE, parseRef, PENDING_COOKIE } from "@/lib/session";

/**
 * Only when no Stripe keys are configured: the API stands in for Stripe
 * test mode with Stripe's own test card numbers and confirms the order the
 * way the webhook would.
 */
export async function POST(req: Request) {
  let input: { orderNumber?: string; card?: string; threeDsPassed?: boolean; sessionId?: string | null };
  try {
    input = await req.json();
  } catch {
    return bad("Invalid payment details");
  }
  const jar = await cookies();
  const pending = parseRef(jar.get(PENDING_COOKIE)?.value);
  if (!pending || pending.orderNumber !== input.orderNumber) return bad("This checkout has expired. Please try again.", 409);
  try {
    const r = await api<{ status: string; message?: string; orderNumber?: string }>("/checkout/simulate", {
      body: { ...pending, card: input.card, threeDsPassed: input.threeDsPassed, sessionId: input.sessionId ?? null, basketRef: jar.get(BASKET_COOKIE)?.value ?? null },
    });
    if (r.status === "succeeded") {
      jar.set(ORDERS_COOKIE, addOrder(jar.get(ORDERS_COOKIE)?.value, pending), cookieOpts(90));
      jar.delete(PENDING_COOKIE);
      jar.delete(BASKET_COOKIE);
      revalidateTag("catalogue", "max");
    }
    return NextResponse.json(r);
  } catch (e) {
    return relayError(e);
  }
}
