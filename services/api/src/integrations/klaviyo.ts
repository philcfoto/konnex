import type { CustomerSnapshot } from "../domain/crm";

// Klaviyo server-side API (private key), used by the sync worker. The
// storefront's sign-up forms use the public Client Subscriptions API in
// messaging.ts; this file keeps customer profiles in step with PostgreSQL.
// Every profile carries external_id = customer_ref, the same id Salesforce
// holds in Konnex_Customer_Id__c (the phase 4 gate).

export const klaviyoServerEnabled = () => !!process.env.KLAVIYO_PRIVATE_KEY;
export const klaviyoBase = () => (process.env.KLAVIYO_API_URL ?? "https://a.klaviyo.com").replace(/\/$/, "");
const revision = () => process.env.KLAVIYO_REVISION ?? "2026-07-15";

async function kl<T>(method: string, path: string, body?: unknown, allow404 = false): Promise<{ status: number; body: T | null }> {
  const url = path.startsWith("http") ? path : `${klaviyoBase()}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Klaviyo-API-Key ${process.env.KLAVIYO_PRIVATE_KEY}`,
      revision: revision(),
      accept: "application/vnd.api+json",
      "content-type": "application/vnd.api+json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404 && allow404) return { status: 404, body: null };
  const text = await res.text();
  if (!res.ok) throw new Error(`Klaviyo ${method} ${path.split("?")[0]} failed: ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, body: text ? (JSON.parse(text) as T) : null };
}

/** Custom properties shown on the Klaviyo profile and usable in segments. */
export function profileAttributes(c: CustomerSnapshot) {
  return {
    email: c.email,
    external_id: c.customerRef,
    first_name: c.firstName,
    last_name: c.lastName,
    ...(c.phone ? { phone_number: c.phone } : {}),
    location: { country: "United Kingdom" },
    properties: {
      konnex_customer_ref: c.customerRef,
      konnex_source: c.source,
      lifetime_value_gbp: c.metrics.totalSpendPence / 100,
      order_count: c.metrics.orderCount,
      last_order_date: c.metrics.lastOrderAt?.slice(0, 10) ?? null,
      rfm_segment: c.metrics.rfmSegment,
      preferred_category: c.metrics.preferredCategory,
      open_cases: c.openCases,
    },
  };
}

/**
 * Create or update the profile (POST /api/profile-import: 201 created,
 * 200 updated). It never changes consent; subscribe/unsubscribe do that.
 */
export async function upsertProfile(c: CustomerSnapshot): Promise<{ id: string; created: boolean }> {
  const r = await kl<{ data: { id: string } }>("POST", "/api/profile-import", {
    data: { type: "profile", attributes: profileAttributes(c) },
  });
  return { id: r.body!.data.id, created: r.status === 201 };
}

/**
 * Marketing consent. Klaviyo only accepts consent through the subscription
 * jobs, and a double opt-in list sends its own confirmation email.
 */
export async function setEmailSubscription(email: string, subscribed: boolean): Promise<void> {
  const listId = process.env.KLAVIYO_CUSTOMERS_LIST_ID;
  if (subscribed && !listId) throw new Error("KLAVIYO_CUSTOMERS_LIST_ID is not set");
  const job = subscribed ? "profile-subscription-bulk-create-job" : "profile-subscription-bulk-delete-job";
  await kl("POST", `/api/${job}s`, {
    data: {
      type: job,
      attributes: {
        ...(subscribed ? { custom_source: "Konnex checkout" } : {}),
        profiles: {
          data: [{
            type: "profile",
            attributes: { email, subscriptions: { email: { marketing: { consent: subscribed ? "SUBSCRIBED" : "UNSUBSCRIBED" } } } },
          }],
        },
      },
      ...(listId ? { relationships: { list: { data: { type: "list", id: listId } } } } : {}),
    },
  });
}

/**
 * A metric event on the profile: flows trigger and filter on these. The
 * unique_id makes a retried event a no-op in Klaviyo.
 */
export async function trackEvent(args: {
  metric: string;
  profile: { email?: string | null; external_id?: string | null; phone_number?: string | null };
  properties: Record<string, unknown>;
  uniqueId: string;
  valuePence?: number;
  time?: string;
}): Promise<void> {
  const profile = Object.fromEntries(Object.entries(args.profile).filter(([, v]) => v));
  await kl("POST", "/api/events", {
    data: {
      type: "event",
      attributes: {
        properties: args.properties,
        metric: { data: { type: "metric", attributes: { name: args.metric } } },
        profile: { data: { type: "profile", attributes: profile } },
        unique_id: args.uniqueId,
        ...(args.valuePence !== undefined ? { value: args.valuePence / 100, value_currency: "GBP" } : {}),
        ...(args.time ? { time: args.time } : {}),
      },
    },
  });
}

/** GDPR erasure: Klaviyo's data privacy deletion job, by email. */
export async function requestProfileDeletion(email: string): Promise<void> {
  await kl("POST", "/api/data-privacy-deletion-jobs", {
    data: {
      type: "data-privacy-deletion-job",
      attributes: { profile: { data: { type: "profile", attributes: { email } } } },
    },
  });
}

export type RemoteProfile = { id: string; customerRef: string; email: string | null };

/** Profiles that carry a Konnex customer id, for the nightly reconcile. */
export async function listKonnexProfiles(): Promise<RemoteProfile[]> {
  const out: RemoteProfile[] = [];
  let next: string | null = `/api/profiles?fields[profile]=email,external_id&page[size]=100`;
  while (next) {
    const page: { status: number; body: { data: { id: string; attributes: { email: string | null; external_id: string | null } }[]; links?: { next?: string | null } } | null } =
      await kl("GET", next);
    for (const p of page.body?.data ?? []) {
      if (p.attributes.external_id) out.push({ id: p.id, customerRef: p.attributes.external_id, email: p.attributes.email });
    }
    next = page.body?.links?.next ?? null;
  }
  return out;
}

/** One profile by external_id, for the phase 4 gate check. */
export async function getProfileByCustomerRef(customerRef: string): Promise<{ id: string; attributes: Record<string, unknown> } | null> {
  const filter = encodeURIComponent(`equals(external_id,"${customerRef.replace(/"/g, "")}")`);
  const r = await kl<{ data: { id: string; attributes: Record<string, unknown> }[] }>("GET", `/api/profiles?filter=${filter}`);
  return r.body?.data[0] ?? null;
}
