import type { CustomerSnapshot } from "../domain/crm";

// Salesforce Developer Edition, the CRM for sales and service (ADR 0010).
// The sync signs in as a dedicated integration user through an External
// Client App with the OAuth 2.0 client credentials flow, so no person's
// password or refresh token is stored. Contacts are upserted on the External
// ID field Konnex_Customer_Id__c (= customer_ref), which makes every write
// idempotent: a retried event updates the same Contact, never a duplicate.

export const salesforceEnabled = () =>
  !!(process.env.SALESFORCE_LOGIN_URL && process.env.SALESFORCE_CLIENT_ID && process.env.SALESFORCE_CLIENT_SECRET);

const apiVersion = () => process.env.SALESFORCE_API_VERSION ?? "v66.0";
export const EXTERNAL_ID_FIELD = "Konnex_Customer_Id__c";
/** sObject Collections take at most 200 records a call. */
export const SALESFORCE_BATCH = 200;

type Session = { token: string; instanceUrl: string; expiresAt: number };
let session: Session | undefined;

async function signIn(): Promise<Session> {
  const login = process.env.SALESFORCE_LOGIN_URL!.replace(/\/$/, "");
  const res = await fetch(`${login}/services/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.SALESFORCE_CLIENT_ID!,
      client_secret: process.env.SALESFORCE_CLIENT_SECRET!,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; instance_url?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Salesforce sign-in failed: ${res.status} ${body.error_description ?? ""}`.trim());
  // Client credentials tokens carry no expiry; refresh well inside the
  // org's default 2-hour session timeout, and on any 401.
  session = { token: body.access_token, instanceUrl: (body.instance_url ?? login).replace(/\/$/, ""), expiresAt: Date.now() + 45 * 60_000 };
  return session;
}

/** Calls the REST API, signing in again once if the session has expired. */
async function sf<T>(method: string, path: string, body?: unknown, allow404 = false): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = session && session.expiresAt > Date.now() ? session : await signIn();
    const url = path.startsWith("/services/") ? `${s.instanceUrl}${path}` : `${s.instanceUrl}/services/data/${apiVersion()}${path}`;
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 && attempt === 0) {
      session = undefined;
      continue;
    }
    if (res.status === 404 && allow404) return null;
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`Salesforce ${method} ${path.split("?")[0]} failed: ${res.status} ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : null) as T;
  }
  throw new Error("Salesforce session could not be refreshed");
}

/** Tests reset the cached session between fake servers. */
export function resetSalesforceSession() {
  session = undefined;
}

/**
 * The Contact as Salesforce sees it: identity, consent and summary fields
 * only. Order lines stay in PostgreSQL (Developer Edition storage is small).
 */
export function contactFields(c: CustomerSnapshot): Record<string, unknown> {
  return {
    [EXTERNAL_ID_FIELD]: c.customerRef,
    FirstName: c.firstName,
    LastName: c.lastName || "-",
    Email: c.email,
    MobilePhone: c.phone,
    HasOptedOutOfEmail: !c.consent.email,
    Konnex_SMS_Opt_In__c: c.consent.sms,
    LeadSource: "Web",
    Konnex_Source__c: c.source,
    Konnex_Lifetime_Value__c: c.metrics.totalSpendPence / 100,
    Konnex_Order_Count__c: c.metrics.orderCount,
    Konnex_Last_Order_Date__c: c.metrics.lastOrderAt?.slice(0, 10) ?? null,
    Konnex_RFM_Segment__c: c.metrics.rfmSegment,
    Konnex_Preferred_Category__c: c.metrics.preferredCategory,
  };
}

type CollectionResult = { id?: string; success: boolean; created?: boolean; errors: { message: string; statusCode: string }[] };

export type UpsertOutcome = { customerRef: string; ok: true; id: string; created: boolean } | { customerRef: string; ok: false; error: string };

/**
 * Upserts up to 200 Contacts in one call (sObject Collections, upsert on the
 * External ID). allOrNone is false, so one bad record doesn't block the rest;
 * each outcome is reported back for external_ref and integration_issue.
 */
export async function upsertContacts(customers: CustomerSnapshot[]): Promise<UpsertOutcome[]> {
  if (!customers.length) return [];
  if (customers.length > SALESFORCE_BATCH) throw new Error(`At most ${SALESFORCE_BATCH} Contacts per call`);
  const results = (await sf<CollectionResult[]>("PATCH", `/composite/sobjects/Contact/${EXTERNAL_ID_FIELD}`, {
    allOrNone: false,
    records: customers.map((c) => ({ attributes: { type: "Contact" }, ...contactFields(c) })),
  })) ?? [];
  return customers.map((c, i): UpsertOutcome => {
    const r = results[i];
    if (r?.success && r.id) return { customerRef: c.customerRef, ok: true, id: r.id, created: !!r.created };
    return { customerRef: c.customerRef, ok: false, error: r?.errors?.map((e) => `${e.statusCode}: ${e.message}`).join("; ") || "no result" };
  });
}

/** GDPR erasure: deletes the Contact by its External ID (already gone is fine). */
export async function deleteContact(customerRef: string): Promise<void> {
  await sf("DELETE", `/sobjects/Contact/${EXTERNAL_ID_FIELD}/${encodeURIComponent(customerRef)}`, undefined, true);
}

export type RemoteContact = { id: string; customerRef: string; email: string | null };

/** Every Contact that carries a Konnex customer id, for the nightly reconcile. */
export async function listKonnexContacts(): Promise<RemoteContact[]> {
  const soql = `SELECT Id, ${EXTERNAL_ID_FIELD}, Email FROM Contact WHERE ${EXTERNAL_ID_FIELD} != null`;
  const out: RemoteContact[] = [];
  let next: string | null = `/query?q=${encodeURIComponent(soql)}`;
  while (next) {
    const page: { records: Record<string, string | null>[]; nextRecordsUrl?: string } | null = await sf("GET", next);
    for (const r of page?.records ?? []) out.push({ id: r.Id!, customerRef: r[EXTERNAL_ID_FIELD]!, email: r.Email });
    next = page?.nextRecordsUrl ?? null;
  }
  return out;
}

/** One Contact by External ID, for the phase 4 gate check. */
export async function getContactByCustomerRef(customerRef: string): Promise<Record<string, unknown> | null> {
  return sf("GET", `/sobjects/Contact/${EXTERNAL_ID_FIELD}/${encodeURIComponent(customerRef)}`, undefined, true);
}

/** The Konnex id on the Contact with this email, for the gate check. */
export async function customerRefByEmail(email: string): Promise<string | null> {
  const soql = `SELECT ${EXTERNAL_ID_FIELD} FROM Contact WHERE Email = '${email.replace(/['\\]/g, "")}' AND ${EXTERNAL_ID_FIELD} != null LIMIT 1`;
  const r = await sf<{ records: Record<string, string>[] }>("GET", `/query?q=${encodeURIComponent(soql)}`);
  return r?.records[0]?.[EXTERNAL_ID_FIELD] ?? null;
}
