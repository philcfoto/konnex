import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { api, relayError } from "@/lib/api";
import { BASKET_COOKIE, validRef } from "@/lib/basket";
import { bad, cookieOpts } from "@/lib/http";
import { formatRef, parseRef, PENDING_COOKIE } from "@/lib/session";
import type { CheckoutResult } from "@/lib/types";

/**
 * Creates the order (pending_payment, stock reserved) through the API's
 * edge function, which also creates the Stripe PaymentIntent when keys
 * exist. The order token stays in an httpOnly cookie; the browser gets the
 * same response shape as before.
 */
export async function POST(req: Request) {
  let input: Record<string, unknown>;
  try {
    input = (await req.json()) as Record<string, unknown>;
  } catch {
    return bad("Check the highlighted fields.");
  }
  const jar = await cookies();
  const basketRef = jar.get(BASKET_COOKIE)?.value;
  if (!validRef(basketRef)) return bad("Your basket is empty.");
  try {
    const r = await api<CheckoutResult>("/checkout", {
      body: { ...input, basketRef, previous: parseRef(jar.get(PENDING_COOKIE)?.value) },
    });
    jar.set(PENDING_COOKIE, formatRef(r), cookieOpts(1));
    return NextResponse.json({ mode: r.mode, orderNumber: r.orderNumber, totals: r.totals, code: r.code, clientSecret: r.clientSecret });
  } catch (e) {
    return relayError(e);
  }
}
