import type { EventRecord } from "../platform/events";
import { relaySoon } from "../platform/outbox";
import { markPaid } from "./orders";

/**
 * Applies an inbound event (written by a webhook outside the VPC) to
 * PostgreSQL. Idempotent, because streams deliver at least once.
 */
export async function applyInbound(e: EventRecord): Promise<string> {
  if (e.type === "payment.succeeded") {
    const p = e.payload as { order_number: string; payment_ref: string; amount: number; basket_ref?: string | null; session_id?: string | null };
    const result = await markPaid({
      orderNumber: p.order_number,
      providerRef: p.payment_ref,
      amount: p.amount,
      basketRef: p.basket_ref ?? null,
      sessionId: p.session_id ?? null,
    });
    if (result === "paid") await relaySoon();
    // "already" is the normal case when the return page confirmed first.
    if (result === "mismatch" || result === "missing") {
      console.error(JSON.stringify({ level: "WARN", msg: "payment not applied", result, order: p.order_number, payment: p.payment_ref }));
    }
    return result;
  }
  console.log(JSON.stringify({ level: "INFO", msg: "inbound event ignored", type: e.type }));
  return "ignored";
}
