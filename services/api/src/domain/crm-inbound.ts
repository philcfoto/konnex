import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { tx } from "../platform/db";
import type { EventRecord } from "../platform/events";
import { applyConsentChange, customerIdByExternal } from "./crm";

// Changes that come back from Salesforce and the marketing vendors
// (ADR 0010). Salesforce Change Data Capture events for Contact and Case are
// relayed by Salesforce Event Relay to an EventBridge partner event bus; a
// rule sends them to the CrmInbound function (outside the VPC), which turns
// them into inbound records on the event table. The data worker applies
// them here, writing to PostgreSQL first; the sync then tells everyone else.

/** An EventBridge event from Salesforce Event Relay (detail.payload) or AppFlow (detail). */
export type SalesforceBridgeEvent = {
  id?: string;
  "detail-type"?: string;
  source?: string;
  time?: string;
  detail?: { id?: string; payload?: Record<string, unknown> } & Record<string, unknown>;
};

type ChangeHeader = {
  entityName: string;
  changeType: "CREATE" | "UPDATE" | "DELETE" | "UNDELETE" | string;
  changedFields?: string[];
  recordIds: string[];
  commitUser?: string;
  commitTimestamp?: number;
  transactionKey?: string;
  sequenceNumber?: number;
};

/**
 * Turns one Salesforce change event into inbound records. Changes made by
 * the Konnex integration user are dropped: they are our own upserts coming
 * back, and applying them would start a loop.
 */
export function salesforceToInbound(ev: SalesforceBridgeEvent, integrationUserId?: string): EventRecord[] {
  const detail = ev.detail ?? {};
  const payload = (detail.payload ?? detail) as Record<string, unknown> & { ChangeEventHeader?: ChangeHeader };
  const h = payload.ChangeEventHeader;
  if (!h || !Array.isArray(h.recordIds)) return [];
  if (integrationUserId && h.commitUser && sameSfId(h.commitUser, integrationUserId)) return [];
  const changed = new Set(h.changedFields ?? []);
  const at = h.commitTimestamp ? new Date(h.commitTimestamp).toISOString() : ev.time ?? new Date().toISOString();
  const key = detail.id ?? ev.id ?? `${h.transactionKey}:${h.sequenceNumber ?? 0}`;
  const has = (f: string) => h.changeType === "CREATE" || changed.has(f);

  if (h.entityName === "Contact" && (h.changeType === "UPDATE" || h.changeType === "CREATE")) {
    const fields: Record<string, boolean> = {};
    if (has("HasOptedOutOfEmail") && typeof payload.HasOptedOutOfEmail === "boolean") fields.email = !payload.HasOptedOutOfEmail;
    if (has("Konnex_SMS_Opt_In__c") && typeof payload.Konnex_SMS_Opt_In__c === "boolean") fields.sms = payload.Konnex_SMS_Opt_In__c;
    if (!Object.keys(fields).length) return [];
    return h.recordIds.map((rid) => ({
      id: `sf:${key}:${rid}`,
      direction: "in" as const,
      type: "crm.contact_changed",
      aggregate: `contact#${rid}`,
      payload: { salesforce_id: rid, consent: fields, at },
      createdAt: at,
    }));
  }

  if (h.entityName === "Case") {
    const pick = (f: string) => (has(f) ? payload[f] ?? null : undefined);
    return h.recordIds.map((rid) => ({
      id: `sf:${key}:${rid}`,
      direction: "in" as const,
      type: "crm.case_changed",
      aggregate: `case#${rid}`,
      payload: {
        salesforce_id: rid,
        change_type: h.changeType,
        contact_id: pick("ContactId"),
        case_number: pick("CaseNumber"),
        subject: pick("Subject"),
        status: pick("Status"),
        is_closed: pick("IsClosed"),
        closed_at: pick("ClosedDate"),
        at,
      },
      createdAt: at,
    }));
  }
  return [];
}

/** Salesforce ids come in 15- and 18-character forms; the first 15 identify the record. */
const sameSfId = (a: string, b: string) => a.slice(0, 15) === b.slice(0, 15);

/** An unsubscribe from Klaviyo (flow webhook) or a STOP reply to Twilio. */
export function unsubscribeRecord(args: { channel: "email" | "sms"; email?: string | null; phone?: string | null; externalId?: string | null; via: "klaviyo" | "twilio"; key: string }): EventRecord {
  const now = new Date().toISOString();
  return {
    id: `${args.via}:${createHash("sha256").update(args.key).digest("hex").slice(0, 32)}`,
    direction: "in",
    type: "marketing.unsubscribed",
    aggregate: `consent#${args.channel}`,
    payload: { channel: args.channel, email: args.email ?? null, phone: args.phone ?? null, external_id: args.externalId ?? null, via: args.via },
    createdAt: now,
  };
}

// ---------- applied in the data worker ----------

export async function applyContactChanged(p: { salesforce_id: string; consent: { email?: boolean; sms?: boolean } }): Promise<string> {
  return tx(async (c) => {
    const customerId = await customerIdByExternal(c, "salesforce", p.salesforce_id);
    if (!customerId) return "unknown-contact";
    const out: string[] = [];
    for (const channel of ["email", "sms"] as const) {
      const granted = p.consent[channel];
      if (granted === undefined) continue;
      if (await applyConsentChange(c, customerId, channel, granted, "salesforce", "salesforce")) out.push(`${channel}:${granted}`);
    }
    return out.length ? `consent ${out.join(",")}` : "no-change";
  });
}

export async function applyCaseChanged(p: {
  salesforce_id: string; change_type: string; contact_id?: string | null; case_number?: string | null; subject?: string | null;
  status?: string | null; is_closed?: boolean | null; closed_at?: string | null; at: string;
}): Promise<string> {
  return tx(async (c: PoolClient) => {
    if (p.change_type === "DELETE") {
      await c.query(`DELETE FROM crm_case WHERE salesforce_id = $1`, [p.salesforce_id]);
      return "case deleted";
    }
    const customerId = p.contact_id ? await customerIdByExternal(c, "salesforce", p.contact_id) : null;
    // Only fields present in the event are written: an UPDATE carries just
    // what changed, so undefined means "leave as is".
    await c.query(
      `INSERT INTO crm_case (salesforce_id, customer_id, case_number, subject, status, is_closed, opened_at, closed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, coalesce($6, false), $7, $8, now())
       ON CONFLICT (salesforce_id) DO UPDATE SET
         customer_id = CASE WHEN $9 THEN EXCLUDED.customer_id ELSE crm_case.customer_id END,
         case_number = coalesce(EXCLUDED.case_number, crm_case.case_number),
         subject     = CASE WHEN $10 THEN EXCLUDED.subject ELSE crm_case.subject END,
         status      = CASE WHEN $11 THEN EXCLUDED.status ELSE crm_case.status END,
         is_closed   = CASE WHEN $12 THEN coalesce($6, false) ELSE crm_case.is_closed END,
         closed_at   = CASE WHEN $13 THEN EXCLUDED.closed_at ELSE crm_case.closed_at END,
         updated_at  = now()`,
      [p.salesforce_id, customerId, p.case_number ?? null, p.subject ?? null, p.status ?? null, p.is_closed ?? null,
       p.change_type === "CREATE" ? p.at : null, p.closed_at ?? null,
       p.contact_id !== undefined, p.subject !== undefined, p.status !== undefined, p.is_closed !== undefined, p.closed_at !== undefined]);
    return customerId ? "case saved" : "case saved (no linked customer)";
  });
}

export async function applyUnsubscribed(p: { channel: "email" | "sms"; email: string | null; phone: string | null; external_id: string | null; via: "klaviyo" | "twilio" }): Promise<string> {
  return tx(async (c) => {
    const r = p.channel === "email"
      ? await c.query<{ id: string }>(
          `SELECT id FROM customer WHERE deleted_at IS NULL AND (customer_ref::text = $1 OR email = $2)
            ORDER BY (customer_ref::text = $1) DESC LIMIT 1`, [p.external_id ?? "", p.email ?? ""])
      : await c.query<{ id: string }>(`SELECT id FROM customer WHERE deleted_at IS NULL AND phone_e164 = $1 LIMIT 1`, [p.phone ?? ""]);
    const id = r.rows[0]?.id;
    if (!id) return "unknown-customer";
    const changed = await applyConsentChange(c, id, p.channel, false, p.via === "klaviyo" ? "klaviyo_unsubscribe" : "twilio_stop", p.via);
    return changed ? `${p.channel} consent withdrawn` : "no-change";
  });
}
