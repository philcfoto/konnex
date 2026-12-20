import { randomBytes } from "node:crypto";
import { revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { BASKET_COOKIE } from "@/lib/basket";
import { query } from "@/lib/db";
import { bad, body, cookieOpts } from "@/lib/http";
import { markPaid, ORDERS_COOKIE, PENDING_COOKIE } from "@/lib/orders";
import { paymentMode, SIMULATED_CARDS } from "@/lib/stripe";

const Input = z.object({
  orderNumber: z.string().regex(/^KX-\d{6,}$/),
  card: z.string().regex(/^\d{16}$/),
  threeDsPassed: z.boolean().optional(),
  sessionId: z.string().uuid().optional().nullable(),
});

/**
 * Only when no Stripe keys are configured: stands in for Stripe test mode
 * using Stripe's own test card numbers, and confirms the order the same way
 * the webhook would.
 */
export async function POST(req: Request) {
  if (paymentMode() !== "simulated") return bad("Stripe is configured; use the Payment Element.", 400);
  const input = await body(req, Input);
  if (!input) return bad("Invalid payment details");
  const jar = await cookies();
  if (jar.get(PENDING_COOKIE)?.value !== input.orderNumber) return bad("This checkout has expired. Please try again.", 409);

  const outcome = SIMULATED_CARDS[input.card] ?? "ok";
  if (outcome === "decline") return NextResponse.json({ status: "declined", message: "Your card was declined (test card 4000 0000 0000 9995)." });
  if (outcome === "3ds" && input.threeDsPassed === undefined) return NextResponse.json({ status: "requires_action" });
  if (outcome === "3ds" && !input.threeDsPassed) return NextResponse.json({ status: "declined", message: "3D Secure authentication failed." });

  const o = await query<{ total_pence: number }>(`SELECT total_pence FROM orders WHERE order_number = $1`, [input.orderNumber]);
  if (!o[0]) return bad("Order not found", 404);
  const result = await markPaid({
    orderNumber: input.orderNumber,
    providerRef: `pi_sim_${randomBytes(12).toString("hex")}`,
    amount: o[0].total_pence,
    basketRef: jar.get(BASKET_COOKIE)?.value,
    sessionId: input.sessionId,
  });
  if (result === "paid" || result === "already") {
    const placed = new Set((jar.get(ORDERS_COOKIE)?.value ?? "").split(",").filter(Boolean));
    placed.add(input.orderNumber);
    jar.set(ORDERS_COOKIE, [...placed].slice(-10).join(","), cookieOpts(90));
    jar.delete(PENDING_COOKIE);
    jar.delete(BASKET_COOKIE);
    revalidateTag("catalogue", "max");
    return NextResponse.json({ status: "succeeded", orderNumber: input.orderNumber });
  }
  return bad(`Could not confirm the order (${result}).`, 409);
}
