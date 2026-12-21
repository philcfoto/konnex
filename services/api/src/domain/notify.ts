import { sendOrderConfirmation, type OrderPaidEvent } from "../integrations/email";
import type { DataPort } from "../platform/data-port";
import type { EventRecord } from "../platform/events";
import type { ChangeOrigin } from "./crm";
import { SyncError, syncCustomer, trackPlacedOrder, welcomeCodeIssued, welcomeReminder } from "./crm-sync";
import { runJob, type RunRequest } from "./reconcile";

/**
 * Outbound events, handled outside the VPC. The order confirmation email and
 * storefront revalidation (phase 3), then the CRM and marketing sync (phase
 * 4): Salesforce and Klaviyo for customer events, Klaviyo metrics for orders
 * and welcome codes, Twilio for the welcome reminder.
 *
 * A failure throws, so the stream retries the event. The sync steps are
 * idempotent (upserts on customer_ref, Klaviyo events on unique_id); the
 * order email is not, so order.paid never retries for a CRM failure.
 */
export async function handleOutbound(e: EventRecord, data: DataPort): Promise<string[]> {
  const done: string[] = [];
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case "order.paid": {
      done.push(`email:${await sendOrderConfirmation(p as unknown as OrderPaidEvent)}`);
      done.push(`revalidate:${await revalidateStorefront()}`);
      // The email has gone, so a CRM failure must not make the stream retry
      // this event (the customer would get a second email). The failure is
      // logged to integration_issue and the next change or backfill repairs it.
      try {
        done.push(await trackPlacedOrder(p as unknown as Parameters<typeof trackPlacedOrder>[0]));
        done.push(...(await syncCustomer(data, String(p.customer_ref), { origin: "konnex", reason: "order" })));
      } catch (err) {
        if (!(err instanceof SyncError)) {
          await data.recordIntegrationIssues([{ system: "crm", entity: "order", entityId: String(p.order_number), problem: "sync_failed", detail: { error: String(err).slice(0, 500) } }]);
        }
        console.error(JSON.stringify({ level: "WARN", msg: "order CRM sync deferred", order: p.order_number, err: String(err) }));
        done.push("crm:deferred");
      }
      break;
    }
    case "customer.created":
      done.push(...(await syncCustomer(data, String(p.customer_ref), { origin: "konnex", reason: "created" })));
      break;
    case "customer.changed":
      done.push(...(await syncCustomer(data, String(p.customer_ref), {
        origin: (p.origin as ChangeOrigin) ?? "konnex",
        reason: String(p.reason ?? "changed"),
        channel: p.channel as "email" | "sms" | undefined,
      })));
      break;
    case "signup.confirmed":
      done.push(await welcomeCodeIssued(data, String(p.signup_ref)));
      break;
    // Admin console catalogue and stock changes (ADR 0011): refresh the
    // storefront's cached catalogue so prices, copy and stock show at once.
    case "product.changed":
    case "stock.adjusted":
      done.push(`revalidate:${await revalidateStorefront()}`);
      break;
    // Admin console step 4: a reconcile or backfill asked for on demand. In
    // AWS it goes to the Reconcile function (5 minute timeout) without
    // waiting; locally it runs here.
    case "integration.run_requested": {
      const req = { ...(p as RunRequest), trigger: "admin" } as RunRequest;
      const fn = process.env.RECONCILE_FUNCTION;
      if (fn) {
        const { InvokeCommand, LambdaClient } = await import("@aws-sdk/client-lambda");
        await new LambdaClient({}).send(new InvokeCommand({ FunctionName: fn, InvocationType: "Event", Payload: new TextEncoder().encode(JSON.stringify(req)) }));
        done.push("reconcile:invoked");
      } else {
        await runJob(data, req);
        done.push("reconcile:ran");
      }
      break;
    }
    case "welcome.reminder_due":
      done.push(await welcomeReminder(data, String(p.signup_ref)));
      break;
    default:
      console.log(JSON.stringify({ level: "INFO", msg: "outbound event has no consumer", type: e.type, aggregate: e.aggregate }));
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
