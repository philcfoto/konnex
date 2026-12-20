import type { EventRecord } from "../platform/events";
import { relaySoon } from "../platform/outbox";
import { applyCaseChanged, applyContactChanged, applyUnsubscribed } from "./crm-inbound";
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
  // Phase 4: changes from Salesforce, Klaviyo and Twilio. Each writes to
  // PostgreSQL first and may write customer.changed to the outbox.
  let result: string | null = null;
  if (e.type === "crm.contact_changed") result = await applyContactChanged(e.payload as Parameters<typeof applyContactChanged>[0]);
  else if (e.type === "crm.case_changed") result = await applyCaseChanged(e.payload as Parameters<typeof applyCaseChanged>[0]);
  else if (e.type === "marketing.unsubscribed") result = await applyUnsubscribed(e.payload as Parameters<typeof applyUnsubscribed>[0]);
  if (result !== null) {
    await relaySoon();
    return result;
  }
  console.log(JSON.stringify({ level: "INFO", msg: "inbound event ignored", type: e.type }));
  return "ignored";
}
