import { sendOrderConfirmation, type OrderPaidEvent } from "../integrations/email";
import type { EventRecord } from "../platform/events";

/**
 * Outbound events, handled outside the VPC. Phase 3 sends the order
 * confirmation email and tells the storefront to refresh its cached
 * catalogue (stock changed). Phase 4 adds Klaviyo and Salesforce here.
 */
export async function handleOutbound(e: EventRecord): Promise<string[]> {
  const done: string[] = [];
  if (e.type === "order.paid") {
    done.push(`email:${await sendOrderConfirmation(e.payload as unknown as OrderPaidEvent)}`);
    done.push(`revalidate:${await revalidateStorefront()}`);
  } else {
    // customer.created, signup.confirmed: CRM and marketing sync arrive in phase 4.
    console.log(JSON.stringify({ level: "INFO", msg: "outbound event noted for phase 4 consumers", type: e.type, aggregate: e.aggregate }));
    done.push("noted");
  }
  return done;
}

/** Calls the storefront's on-demand revalidation hook, when one is configured. */
async function revalidateStorefront(): Promise<"sent" | "skipped"> {
  const url = process.env.STOREFRONT_REVALIDATE_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!url || !secret) return "skipped";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-konnex-revalidate-secret": secret },
    body: JSON.stringify({ tag: "catalogue" }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`storefront revalidate failed: ${res.status}`);
  return "sent";
}
