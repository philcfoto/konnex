import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";

// The data-zone half of the CRM and marketing sync (ADR 0010). The sync
// worker runs outside the VPC and cannot read PostgreSQL, so it asks for a
// snapshot of the customer through the DataPort. Events stay thin (just the
// customer_ref and why it changed); the snapshot is always current, so an
// old or repeated event can never write stale data to Salesforce or Klaviyo.

export type ExternalSystem = "salesforce" | "klaviyo";
/** Which system a change came from, so the sync never echoes it back there. */
export type ChangeOrigin = "konnex" | ExternalSystem | "twilio";

export type CustomerSnapshot = {
  customerRef: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  source: string;
  createdAt: string;
  deleted: boolean;
  consent: { email: boolean; sms: boolean };
  metrics: {
    orderCount: number;
    totalSpendPence: number;
    lastOrderAt: string | null;
    rfmSegment: string | null;
    preferredCategory: string | null;
  };
  openCases: number;
  externalIds: Partial<Record<ExternalSystem, string>>;
};

type SnapshotRow = {
  customer_ref: string; email: string; first_name: string; last_name: string; phone_e164: string | null; source: string;
  created_at: Date; deleted_at: Date | null; email_ok: boolean; sms_ok: boolean; order_count: number; spend: string;
  last_order_at: Date | null; rfm_segment: string | null; category: string | null; open_cases: number;
  external: Record<string, string> | null;
};

// Order figures are computed live for the one customer (an order paid a
// second ago counts); the RFM segment comes from the nightly metrics job.
const SNAPSHOT_SQL = `
  SELECT cu.customer_ref::text, cu.email::text, cu.first_name, cu.last_name, cu.phone_e164, cu.source, cu.created_at, cu.deleted_at,
         coalesce(ce.granted, false) AS email_ok, coalesce(cs.granted, false) AS sms_ok,
         coalesce(o.order_count, 0)::int AS order_count, coalesce(o.spend, 0)::text AS spend, o.last_order_at,
         m.rfm_segment, cat.name AS category,
         (SELECT count(*) FROM crm_case k WHERE k.customer_id = cu.id AND NOT k.is_closed)::int AS open_cases,
         (SELECT jsonb_object_agg(x.system, x.external_id) FROM external_ref x WHERE x.customer_id = cu.id) AS external
    FROM customer cu
    LEFT JOIN current_consent ce ON ce.customer_id = cu.id AND ce.channel = 'email'
    LEFT JOIN current_consent cs ON cs.customer_id = cu.id AND cs.channel = 'sms'
    LEFT JOIN LATERAL (
      SELECT count(*) AS order_count, sum(total_pence) AS spend, max(placed_at) AS last_order_at
        FROM orders WHERE customer_id = cu.id AND status NOT IN ('pending_payment', 'cancelled')) o ON true
    LEFT JOIN customer_metrics m ON m.customer_id = cu.id
    LEFT JOIN category cat ON cat.id = m.preferred_category_id`;

function toSnapshot(r: SnapshotRow): CustomerSnapshot {
  return {
    customerRef: r.customer_ref,
    email: r.email,
    firstName: r.first_name,
    lastName: r.last_name,
    phone: r.phone_e164,
    source: r.source,
    createdAt: r.created_at.toISOString(),
    deleted: r.deleted_at !== null,
    consent: { email: r.email_ok, sms: r.sms_ok && !!r.phone_e164 },
    metrics: {
      orderCount: r.order_count,
      totalSpendPence: Number(r.spend),
      lastOrderAt: r.last_order_at?.toISOString() ?? null,
      rfmSegment: r.rfm_segment ?? (r.order_count === 0 ? "prospect" : null),
      preferredCategory: r.category,
    },
    openCases: r.open_cases,
    externalIds: (r.external ?? {}) as CustomerSnapshot["externalIds"],
  };
}

export async function customerSnapshot(customerRef: string): Promise<CustomerSnapshot | null> {
  const rows = await query<SnapshotRow>(`${SNAPSHOT_SQL} WHERE cu.customer_ref::text = $1`, [customerRef]);
  return rows[0] ? toSnapshot(rows[0]) : null;
}

/** Up to 200 at a time: one Salesforce sObject Collections call. */
export async function customerSnapshots(customerRefs: string[]): Promise<CustomerSnapshot[]> {
  if (!customerRefs.length) return [];
  const rows = await query<SnapshotRow>(`${SNAPSHOT_SQL} WHERE cu.customer_ref::text = ANY($1::text[])`, [customerRefs.slice(0, 200)]);
  return rows.map(toSnapshot);
}

/**
 * Customers to load into a vendor that does not have them yet, most
 * valuable first. Salesforce Developer Edition has about 5 MB of data
 * storage (2 KB a Contact) and the Klaviyo free plan counts active
 * profiles, so a backfill is capped rather than sending all 2,500.
 */
export async function backfillCandidates(system: ExternalSystem, limit: number): Promise<string[]> {
  const rows = await query<{ ref: string }>(
    `SELECT cu.customer_ref::text AS ref
       FROM customer cu
       LEFT JOIN customer_metrics m ON m.customer_id = cu.id
       LEFT JOIN current_consent ce ON ce.customer_id = cu.id AND ce.channel = 'email'
      WHERE cu.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM external_ref x WHERE x.customer_id = cu.id AND x.system = $1)
        AND ($1 <> 'klaviyo' OR coalesce(ce.granted, false))
      ORDER BY coalesce(m.total_spend_pence, 0) DESC, cu.id
      LIMIT $2`, [system, Math.max(0, Math.min(limit, 5000))]);
  return rows.map((r) => r.ref);
}

/** What the nightly reconcile compares against each vendor. */
export type ReconcileRow = { customerRef: string; email: string; deleted: boolean; recent: boolean; externalIds: Partial<Record<ExternalSystem, string>> };

/**
 * Every customer that a vendor should hold: those already linked to it, and
 * those created in the last 7 days (which the sync should have sent).
 */
export async function reconcileInventory(): Promise<ReconcileRow[]> {
  const rows = await query<{ ref: string; email: string; deleted: boolean; recent: boolean; external: Record<string, string> | null }>(
    `SELECT cu.customer_ref::text AS ref, cu.email::text AS email, cu.deleted_at IS NOT NULL AS deleted,
            cu.created_at > now() - interval '7 days' AND cu.created_at < now() - interval '15 minutes' AS recent,
            (SELECT jsonb_object_agg(x.system, x.external_id) FROM external_ref x WHERE x.customer_id = cu.id) AS external
       FROM customer cu
      WHERE cu.created_at > now() - interval '7 days'
         OR EXISTS (SELECT 1 FROM external_ref x WHERE x.customer_id = cu.id AND x.system IN ('salesforce', 'klaviyo'))
      ORDER BY cu.id`);
  return rows.map((r) => ({
    customerRef: r.ref, email: r.email, deleted: r.deleted, recent: r.recent,
    externalIds: (r.external ?? {}) as ReconcileRow["externalIds"],
  }));
}

export type ExternalRefInput = { customerRef: string; system: ExternalSystem; externalId: string };

/**
 * Records the vendor's id for each customer after a successful upsert, and
 * closes any open sync_failed issue for it. A vendor id that moves to a new
 * customer (a merged record) is re-pointed rather than rejected.
 */
export async function recordExternalRefs(refs: ExternalRefInput[]): Promise<number> {
  if (!refs.length) return 0;
  return tx(async (c) => {
    let n = 0;
    for (const r of refs) {
      await c.query(`DELETE FROM external_ref WHERE system = $1 AND external_id = $2
                       AND customer_id <> (SELECT id FROM customer WHERE customer_ref::text = $3)`, [r.system, r.externalId, r.customerRef]);
      const res = await c.query(
        `INSERT INTO external_ref (customer_id, system, external_id, synced_at)
         SELECT id, $2, $3, now() FROM customer WHERE customer_ref::text = $1
         ON CONFLICT (customer_id, system) DO UPDATE SET external_id = EXCLUDED.external_id, synced_at = now()`,
        [r.customerRef, r.system, r.externalId]);
      n += res.rowCount ?? 0;
      await c.query(
        `UPDATE integration_issue SET resolved_at = now()
          WHERE system = $1 AND entity = 'customer' AND entity_id = $2 AND resolved_at IS NULL
            AND problem IN ('sync_failed', 'missing_remote')`, [r.system, r.customerRef]);
    }
    return n;
  });
}

/** Removes the link after an erasure has been carried out in the vendor. */
export async function removeExternalRef(customerRef: string, system: ExternalSystem): Promise<void> {
  await query(`DELETE FROM external_ref WHERE system = $2 AND customer_id = (SELECT id FROM customer WHERE customer_ref::text = $1)`,
    [customerRef, system]);
}

export type IssueInput = {
  system: string;
  entity: string;
  entityId: string;
  problem: "missing_remote" | "missing_local" | "field_mismatch" | "sync_failed";
  detail?: Record<string, unknown>;
};

/** Logs drift or a failed sync; an identical open issue is not repeated. */
export async function recordIntegrationIssues(issues: IssueInput[]): Promise<number> {
  let n = 0;
  for (const i of issues.slice(0, 1000)) {
    const r = await query(
      `INSERT INTO integration_issue (system, entity, entity_id, problem, detail)
       SELECT $1, $2, $3, $4, $5::jsonb
        WHERE NOT EXISTS (SELECT 1 FROM integration_issue WHERE system = $1 AND entity_id = $3 AND problem = $4 AND resolved_at IS NULL)
       RETURNING id`,
      [i.system, i.entity, i.entityId, i.problem, JSON.stringify(i.detail ?? {})]);
    n += r.length;
  }
  return n;
}

/** Writes customer.changed to the outbox in the caller's transaction. */
export async function emitCustomerChanged(c: PoolClient, customerId: string | number, reason: string, origin: ChangeOrigin, extra: Record<string, unknown> = {}) {
  await c.query(
    `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
     SELECT 'customer', customer_ref::text, 'customer.changed',
            jsonb_build_object('customer_ref', customer_ref::text, 'reason', $2::text, 'origin', $3::text) || $4::jsonb
       FROM customer WHERE id = $1`,
    [customerId, reason, origin, JSON.stringify(extra)]);
}

/**
 * Records a consent change that came from outside (a Salesforce agent, a
 * Klaviyo unsubscribe, a Twilio STOP). PostgreSQL takes it first, then the
 * sync tells every other system. No change, no event.
 */
export async function applyConsentChange(
  c: PoolClient, customerId: string, channel: "email" | "sms", granted: boolean,
  source: "salesforce" | "klaviyo_unsubscribe" | "twilio_stop", origin: ChangeOrigin,
): Promise<boolean> {
  const cur = await c.query<{ granted: boolean }>(
    `SELECT granted FROM current_consent WHERE customer_id = $1 AND channel = $2`, [customerId, channel]);
  if ((cur.rows[0]?.granted ?? false) === granted) return false;
  await c.query(`INSERT INTO consent (customer_id, channel, granted, source) VALUES ($1, $2, $3, $4)`,
    [customerId, channel, granted, source]);
  await emitCustomerChanged(c, customerId, "consent", origin, { channel, granted });
  return true;
}

export async function customerIdByExternal(c: PoolClient, system: ExternalSystem, externalId: string): Promise<string | null> {
  const r = await c.query<{ customer_id: string }>(
    `SELECT customer_id FROM external_ref WHERE system = $1 AND external_id = $2`, [system, externalId]);
  return r.rows[0]?.customer_id ?? null;
}

// ---------- welcome offer ----------

export type SignupSnapshot = {
  signupRef: string;
  channel: "email" | "sms";
  email: string | null;
  phone: string | null;
  source: string;
  code: string | null;
  codeExpiresAt: string | null;
  codeRedeemed: boolean;
  customerRef: string | null;
  smsConsent: boolean;
};

export async function signupSnapshot(signupRef: string): Promise<SignupSnapshot | null> {
  const r = await query<{
    signup_ref: string; channel: "email" | "sms"; email: string | null; phone_e164: string | null; source: string;
    code: string | null; expires_at: Date | null; redeemed_at: Date | null; customer_ref: string | null; sms_ok: boolean | null;
  }>(
    `SELECT s.signup_ref::text, s.channel, s.email::text, s.phone_e164, s.source, d.code, d.expires_at, d.redeemed_at,
            cu.customer_ref::text, cs.granted AS sms_ok
       FROM signup s
       LEFT JOIN discount_code d ON d.id = s.discount_code_id
       LEFT JOIN customer cu ON cu.id = s.customer_id
       LEFT JOIN customer pc ON s.channel = 'sms' AND pc.phone_e164 = s.phone_e164 AND pc.deleted_at IS NULL
       LEFT JOIN current_consent cs ON cs.customer_id = coalesce(cu.id, pc.id) AND cs.channel = 'sms'
      WHERE s.signup_ref::text = $1
      LIMIT 1`, [signupRef]);
  const s = r[0];
  if (!s) return null;
  return {
    signupRef: s.signup_ref, channel: s.channel, email: s.email, phone: s.phone_e164, source: s.source, code: s.code,
    codeExpiresAt: s.expires_at?.toISOString() ?? null, codeRedeemed: s.redeemed_at !== null, customerRef: s.customer_ref,
    // A verified SMS sign-up is consent to the offer texts, unless a STOP
    // has since been recorded against a customer with that number.
    smsConsent: s.channel === "sms" && s.sms_ok !== false,
  };
}

/**
 * Hourly: queues the day-5 reminder for SMS sign-ups whose code is still
 * unused. Only between 09:00 and 20:00 UK time, so nobody is texted at
 * night. The reminder is marked in the same transaction as the outbox row,
 * so it is queued exactly once; the send itself retries from the stream.
 */
export async function queueWelcomeReminders(opts: { limit?: number; quietHours?: boolean } = {}): Promise<number> {
  const { limit = 100, quietHours = true } = opts;
  return tx(async (c) => {
    const hour = await c.query<{ h: number }>(`SELECT extract(hour FROM now() AT TIME ZONE 'Europe/London')::int AS h`);
    if (quietHours && (hour.rows[0].h < 9 || hour.rows[0].h >= 20)) return 0;
    const due = await c.query<{ id: string; signup_ref: string }>(
      `SELECT s.id, s.signup_ref::text FROM signup s JOIN discount_code d ON d.id = s.discount_code_id
        WHERE s.channel = 'sms' AND s.status = 'confirmed' AND s.reminder_sent_at IS NULL
          AND s.confirmed_at < now() - interval '5 days' AND s.confirmed_at > now() - interval '25 days'
          AND d.redeemed_at IS NULL AND d.expires_at > now()
        ORDER BY s.confirmed_at LIMIT $1 FOR UPDATE OF s SKIP LOCKED`, [limit]);
    for (const s of due.rows) {
      await c.query(`UPDATE signup SET reminder_sent_at = now() WHERE id = $1`, [s.id]);
      await c.query(
        `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('signup', $1, 'welcome.reminder_due', jsonb_build_object('signup_ref', $1::text))`, [s.signup_ref]);
    }
    return due.rows.length;
  });
}

export type IntegrationRunInput = {
  kind: "reconcile" | "backfill"; system: ExternalSystem | null; trigger: "schedule" | "admin"; requestedBy: string | null;
  startedAt: string; ok: boolean; result: unknown;
};

/** The outcome of a reconcile or backfill run, for the admin console. */
export async function recordIntegrationRun(r: IntegrationRunInput): Promise<void> {
  await query(
    `INSERT INTO integration_run (kind, system, trigger, requested_by, started_at, ok, result) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [r.kind, r.system, r.trigger, r.requestedBy, r.startedAt, r.ok, JSON.stringify(r.result ?? {})],
  );
}
