import "server-only";
import { revalidateTag } from "next/cache";
import type Stripe from "stripe";
import { markPaid } from "./orders";

/** Shared by the webhook and the return page: trust Stripe's record, not the browser. */
export async function confirmFromIntent(pi: Stripe.PaymentIntent) {
  if (pi.status !== "succeeded" || pi.currency !== "gbp" || !pi.metadata.order_number) return "ignored" as const;
  const result = await markPaid({
    orderNumber: pi.metadata.order_number,
    providerRef: pi.id,
    amount: pi.amount_received || pi.amount,
    basketRef: pi.metadata.basket_ref || null,
    sessionId: pi.metadata.session_id || null,
  });
  if (result === "paid") revalidateTag("catalogue", "max");
  return result;
}
