import {
  klaviyoServerEnabled, requestProfileDeletion, setEmailSubscription, trackEvent, upsertProfile,
} from "../integrations/klaviyo";
import { twilioMessagingEnabled, twilioSend } from "../integrations/messaging";
import { deleteContact, salesforceEnabled, upsertContacts } from "../integrations/salesforce";
import type { DataPort } from "../platform/data-port";
import type { ChangeOrigin, CustomerSnapshot, ExternalRefInput, IssueInput } from "./crm";

// The sync worker (ADR 0010). Runs in the Notify function, outside the VPC,
// on outbound events from the event table. For each customer event it reads
// a fresh snapshot through the DataPort, upserts Salesforce and Klaviyo on
// the shared customer_ref, and writes their record ids back to external_ref.
// A vendor that fails is logged to integration_issue and the event is
// retried from the stream; the other vendor's write is idempotent, so the
// retry is safe.

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ level: "INFO", msg, ...extra }));

export class SyncError extends Error {}

/** Sign-ups through Konnex forms were already subscribed in Klaviyo by the form itself. */
const SUBSCRIBED_BY_FORM = new Set(["welcome_popup", "newsletter"]);

export type SyncOptions = { origin: ChangeOrigin; reason: string; channel?: "email" | "sms" };

export async function syncCustomer(data: DataPort, customerRef: string, opts: SyncOptions): Promise<string[]> {
  const snap = await data.customerSnapshot(customerRef);
  if (!snap) return ["skipped:unknown-customer"];
  if (snap.deleted) return eraseEverywhere(data, snap);

  const done: string[] = [];
  const refs: ExternalRefInput[] = [];
  const issues: IssueInput[] = [];
  const fail = (system: "salesforce" | "klaviyo", err: unknown) => {
    issues.push({ system, entity: "customer", entityId: customerRef, problem: "sync_failed", detail: { reason: opts.reason, error: String(err).slice(0, 500) } });
    done.push(`${system}:failed`);
  };

  // Salesforce: never echo a change back to the system it came from.
  if (opts.origin === "salesforce") done.push("salesforce:skipped-origin");
  else if (!salesforceEnabled()) done.push("salesforce:stub");
  else {
    try {
      const [r] = await upsertContacts([snap]);
      if (r.ok) {
        refs.push({ customerRef, system: "salesforce", externalId: r.id });
        done.push(`salesforce:${r.created ? "created" : "updated"}`);
      } else fail("salesforce", r.error);
    } catch (e) {
      fail("salesforce", e);
    }
  }

  if (opts.origin === "klaviyo") done.push("klaviyo:skipped-origin");
  else if (!klaviyoServerEnabled()) done.push("klaviyo:stub");
  else {
    try {
      const p = await upsertProfile(snap);
      refs.push({ customerRef, system: "klaviyo", externalId: p.id });
      done.push(`klaviyo:${p.created ? "created" : "updated"}`);
      const subscribe =
        (opts.reason === "consent" && opts.channel === "email") ||
        (opts.reason === "created" && snap.consent.email && !SUBSCRIBED_BY_FORM.has(snap.source));
      if (subscribe) {
        await setEmailSubscription(snap.email, snap.consent.email);
        done.push(`klaviyo:${snap.consent.email ? "subscribed" : "unsubscribed"}`);
      }
    } catch (e) {
      fail("klaviyo", e);
    }
  }

  if (refs.length) await data.recordExternalRefs(refs);
  if (issues.length) {
    await data.recordIntegrationIssues(issues);
    throw new SyncError(`sync incomplete for ${customerRef}: ${done.join(", ")}`);
  }
  return done;
}

/** GDPR erasure carried out in each vendor, then the links removed. */
async function eraseEverywhere(data: DataPort, snap: CustomerSnapshot): Promise<string[]> {
  const done: string[] = [];
  if (snap.externalIds.salesforce && salesforceEnabled()) {
    await deleteContact(snap.customerRef);
    await data.removeExternalRef(snap.customerRef, "salesforce");
    done.push("salesforce:deleted");
  }
  if (snap.externalIds.klaviyo && klaviyoServerEnabled()) {
    await requestProfileDeletion(snap.email);
    await data.removeExternalRef(snap.customerRef, "klaviyo");
    done.push("klaviyo:deletion-requested");
  }
  return done.length ? done : ["erased:nothing-to-do"];
}

type OrderPaid = {
  order_number: string; customer_ref: string; email: string; first_name: string; total_pence: number; discount_pence: number;
  code: string | null; lines: { sku: string; name: string; qty: number; total_pence: number }[];
};

/** Klaviyo "Placed Order": ends the welcome flow and feeds post-purchase flows. */
export async function trackPlacedOrder(o: OrderPaid): Promise<string> {
  if (!klaviyoServerEnabled()) return "klaviyo-order:stub";
  await trackEvent({
    metric: "Placed Order",
    profile: { email: o.email, external_id: o.customer_ref },
    uniqueId: o.order_number,
    valuePence: o.total_pence,
    properties: {
      OrderId: o.order_number,
      DiscountCode: o.code,
      DiscountValue: o.discount_pence / 100,
      ItemNames: o.lines.map((l) => l.name),
      Items: o.lines.map((l) => ({ SKU: l.sku, ProductName: l.name, Quantity: l.qty, RowTotal: l.total_pence / 100 })),
    },
  });
  return "klaviyo-order:tracked";
}

/**
 * Email sign-up confirmed and code issued: tell Klaviyo, whose "Konnex
 * welcome" flow sends the code, then two follow-ups over 7 days unless the
 * profile places an order. SMS sign-ups get their code by text at once
 * (the edge route) and a reminder on day 5 (welcome.reminder_due).
 */
export async function welcomeCodeIssued(data: DataPort, signupRef: string): Promise<string> {
  const s = await data.signupSnapshot(signupRef);
  if (!s) return "welcome:unknown-signup";
  if (s.channel !== "email") return "welcome:sms-sent-by-edge";
  if (!s.code) return "welcome:no-code (returning customer)";
  if (!klaviyoServerEnabled()) {
    log("welcome code event (stub, not sent to Klaviyo)", { signup: signupRef, code: s.code });
    return "welcome:stub";
  }
  await trackEvent({
    metric: "Konnex Welcome Code Issued",
    profile: { email: s.email, external_id: s.customerRef },
    uniqueId: `welcome-${signupRef}`,
    properties: { code: s.code, percent_off: 10, expires_at: s.codeExpiresAt, source: s.source },
  });
  return "welcome:tracked";
}

/** Day 5 of an unused SMS welcome code: one reminder, then nothing. */
export async function welcomeReminder(data: DataPort, signupRef: string): Promise<string> {
  const s = await data.signupSnapshot(signupRef);
  if (!s || !s.phone || !s.code) return "reminder:skipped";
  if (s.codeRedeemed) return "reminder:skipped-redeemed";
  if (!s.smsConsent) return "reminder:skipped-no-consent";
  const days = s.codeExpiresAt ? Math.max(1, Math.round((Date.parse(s.codeExpiresAt) - Date.now()) / 86_400_000)) : 25;
  const text = `Konnex: your 10% code ${s.code} has ${days} days left. One use, first order. Reply STOP to opt out.`;
  if (!twilioMessagingEnabled()) {
    log("welcome reminder SMS (stub, not sent)", { signup: signupRef, text });
    return "reminder:stub";
  }
  const sid = await twilioSend(s.phone, text);
  return `reminder:sent${sid ? `:${sid}` : ""}`;
}
