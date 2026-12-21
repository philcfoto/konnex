import { randomBytes } from "node:crypto";
import { query, tx } from "../platform/db";
import { ApiError } from "../platform/errors";
import { relaySoon } from "../platform/outbox";
import { audit, listAudit, type Actor, type AuditRow } from "./admin";
import { emitCustomerChanged } from "./crm";

// Admin console step 3: customers and marketing (ADR 0011), grants in
// 0015_admin_customers.sql and 0017_admin_customer_edit.sql. The console
// shows everything about a customer and changes consent, notes, discount
// codes, the profile (name, email, phone, date of birth) and addresses, and
// can push a customer to Salesforce and Klaviyo again. PostgreSQL owns the
// profile; every change goes out as customer.changed. Cases stay in
// Salesforce (ADR 0006).

export type CustomerRow = {
  ref: string; name: string; email: string; segment: string | null; orders: number; spend: number;
  lastOrderAt: string | null; emailOk: boolean; smsOk: boolean; salesforce: boolean; klaviyo: boolean; since: string;
};

export const CUSTOMER_PAGE_SIZE = 50;

export async function listCustomers(opts: { q?: string; segment?: string; page?: number }) {
  const page = Math.max(1, opts.page ?? 1);
  const where = ["c.deleted_at IS NULL"];
  const params: unknown[] = [];
  const q = opts.q?.trim();
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(c.email::text ILIKE $${params.length} OR (c.first_name || ' ' || c.last_name) ILIKE $${params.length} OR c.customer_ref::text = $${params.length + 1})`);
    params.push(q.toLowerCase());
  }
  if (opts.segment) {
    params.push(opts.segment);
    where.push(`m.rfm_segment = $${params.length}`);
  }
  params.push(CUSTOMER_PAGE_SIZE, (page - 1) * CUSTOMER_PAGE_SIZE);
  const rows = await query<{
    customer_ref: string; name: string; email: string; rfm_segment: string | null; order_count: number | null; total_spend_pence: string | null;
    last_order_at: Date | null; email_ok: boolean | null; sms_ok: boolean | null; sf: boolean; kl: boolean; created_at: Date; full_count: string;
  }>(
    `SELECT c.customer_ref, c.first_name || ' ' || c.last_name AS name, c.email::text AS email, m.rfm_segment, m.order_count, m.total_spend_pence,
            m.last_order_at, ce.granted AS email_ok, cs.granted AS sms_ok,
            EXISTS (SELECT 1 FROM external_ref x WHERE x.customer_id = c.id AND x.system = 'salesforce') AS sf,
            EXISTS (SELECT 1 FROM external_ref x WHERE x.customer_id = c.id AND x.system = 'klaviyo') AS kl,
            c.created_at, count(*) OVER () AS full_count
       FROM customer c
       LEFT JOIN customer_metrics m ON m.customer_id = c.id
       LEFT JOIN current_consent ce ON ce.customer_id = c.id AND ce.channel = 'email'
       LEFT JOIN current_consent cs ON cs.customer_id = c.id AND cs.channel = 'sms'
      WHERE ${where.join(" AND ")}
      ORDER BY m.total_spend_pence DESC NULLS LAST, c.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const segments = await query<{ code: string; name: string }>(`SELECT code, name FROM segment WHERE is_rfm ORDER BY id`);
  return {
    customers: rows.map<CustomerRow>((r) => ({
      ref: r.customer_ref, name: r.name, email: r.email, segment: r.rfm_segment, orders: r.order_count ?? 0, spend: Number(r.total_spend_pence ?? 0),
      lastOrderAt: r.last_order_at?.toISOString() ?? null, emailOk: !!r.email_ok, smsOk: !!r.sms_ok, salesforce: r.sf, klaviyo: r.kl,
      since: r.created_at.toISOString(),
    })),
    total: rows.length ? Number(rows[0].full_count) : 0,
    page,
    pageSize: CUSTOMER_PAGE_SIZE,
    segments,
  };
}

export type CustomerDetail = {
  ref: string; firstName: string; lastName: string; email: string; phone: string | null; dateOfBirth: string | null; source: string;
  since: string; hasLogin: boolean;
  metrics: { orders: number; spend: number; aov: number | null; firstOrderAt: string | null; lastOrderAt: string | null; segment: string | null; r: number | null; f: number | null; m: number | null } | null;
  segments: string[];
  addresses: { id: number; line1: string; line2: string | null; town: string; county: string | null; postcode: string; lines: string; isDefault: boolean }[];
  consent: { channel: string; granted: boolean; source: string; at: string }[];
  current: { email: boolean; sms: boolean };
  orders: { orderNumber: string; placedAt: string; status: string; total: number; channel: string }[];
  notes: { author: string; body: string; at: string }[];
  cases: { caseNumber: string | null; subject: string | null; status: string | null; isClosed: boolean; openedAt: string | null }[];
  externalRefs: { system: string; externalId: string; syncedAt: string }[];
  codes: { code: string; kind: string; percentOff: number; expiresAt: string; redeemedAt: string | null }[];
  campaigns: { campaign: string; sentAt: string; opened: boolean; clicked: boolean }[];
  issues: { system: string; problem: string; foundAt: string; resolved: boolean }[];
  audit: AuditRow[];
};

async function customerId(ref: string): Promise<string | null> {
  const [c] = await query<{ id: string }>(`SELECT id FROM customer WHERE customer_ref = $1 AND deleted_at IS NULL`, [ref]);
  return c?.id ?? null;
}

export async function getCustomerDetail(ref: string): Promise<CustomerDetail | null> {
  const [c] = await query<{
    id: string; customer_ref: string; first_name: string; last_name: string; email: string; phone_e164: string | null; date_of_birth: Date | null;
    source: string; created_at: Date; cognito_sub: string | null;
  }>(
    `SELECT id, customer_ref, first_name, last_name, email::text AS email, phone_e164, date_of_birth, source, created_at, cognito_sub
       FROM customer WHERE customer_ref = $1 AND deleted_at IS NULL`,
    [ref],
  );
  if (!c) return null;
  const id = c.id;
  const [metrics, segments, addresses, consent, orders, notes, cases, refs, codes, campaigns, issues, auditRows] = await Promise.all([
    query<{ order_count: number; total_spend_pence: string; avg_order_pence: number | null; first_order_at: Date | null; last_order_at: Date | null; rfm_segment: string; r_score: number | null; f_score: number | null; m_score: number | null }>(
      `SELECT order_count, total_spend_pence, avg_order_pence, first_order_at, last_order_at, rfm_segment, r_score, f_score, m_score FROM customer_metrics WHERE customer_id = $1`,
      [id],
    ),
    query<{ name: string }>(`SELECT s.name FROM customer_segment cs JOIN segment s ON s.id = cs.segment_id WHERE cs.customer_id = $1 ORDER BY s.id`, [id]),
    query<{ id: string; line1: string; line2: string | null; town: string; county: string | null; postcode: string; is_default: boolean }>(
      `SELECT id, line1, line2, town, county, postcode, is_default FROM address WHERE customer_id = $1 ORDER BY is_default DESC, id`,
      [id],
    ),
    query<{ channel: string; granted: boolean; source: string; captured_at: Date }>(
      `SELECT channel, granted, source, captured_at FROM consent WHERE customer_id = $1 ORDER BY captured_at DESC, id DESC LIMIT 20`,
      [id],
    ),
    query<{ order_number: string; placed_at: Date; status: string; total_pence: number; channel: string }>(
      `SELECT o.order_number, o.placed_at, o.status, o.total_pence, ch.name AS channel FROM orders o JOIN channel ch ON ch.id = o.channel_id
        WHERE o.customer_id = $1 ORDER BY o.placed_at DESC LIMIT 20`,
      [id],
    ),
    query<{ author: string; body: string; created_at: Date }>(`SELECT author, body, created_at FROM crm_note WHERE customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`, [id]),
    query<{ case_number: string | null; subject: string | null; status: string | null; is_closed: boolean; opened_at: Date | null }>(
      `SELECT case_number, subject, status, is_closed, opened_at FROM crm_case WHERE customer_id = $1 ORDER BY opened_at DESC NULLS LAST LIMIT 10`,
      [id],
    ),
    query<{ system: string; external_id: string; synced_at: Date }>(`SELECT system, external_id, synced_at FROM external_ref WHERE customer_id = $1 ORDER BY system`, [id]),
    query<{ code: string; kind: string; percent_off: number; expires_at: Date; redeemed_at: Date | null }>(
      `SELECT code, kind, percent_off, expires_at, redeemed_at FROM discount_code WHERE customer_id = $1 ORDER BY issued_at DESC LIMIT 10`,
      [id],
    ),
    query<{ name: string; sent_at: Date; opened_at: Date | null; clicked_at: Date | null }>(
      `SELECT ca.name, s.sent_at, s.opened_at, s.clicked_at FROM campaign_send s JOIN campaign ca ON ca.id = s.campaign_id
        WHERE s.customer_id = $1 ORDER BY s.sent_at DESC LIMIT 10`,
      [id],
    ),
    query<{ system: string; problem: string; found_at: Date; resolved_at: Date | null }>(
      `SELECT system, problem, found_at, resolved_at FROM integration_issue WHERE entity = 'customer' AND entity_id = $1 ORDER BY found_at DESC LIMIT 10`,
      [c.customer_ref],
    ),
    listAudit({ entity: "customer", entityId: c.customer_ref, limit: 20 }),
  ]);
  const m = metrics[0];
  const now = (ch: string) => consent.find((x) => x.channel === ch)?.granted ?? false;
  return {
    ref: c.customer_ref, firstName: c.first_name, lastName: c.last_name, email: c.email, phone: c.phone_e164,
    dateOfBirth: c.date_of_birth ? c.date_of_birth.toISOString().slice(0, 10) : null, source: c.source, since: c.created_at.toISOString(),
    hasLogin: !!c.cognito_sub,
    metrics: m
      ? {
          orders: m.order_count, spend: Number(m.total_spend_pence), aov: m.avg_order_pence, firstOrderAt: m.first_order_at?.toISOString() ?? null,
          lastOrderAt: m.last_order_at?.toISOString() ?? null, segment: m.rfm_segment, r: m.r_score, f: m.f_score, m: m.m_score,
        }
      : null,
    segments: segments.map((s) => s.name),
    addresses: addresses.map((a) => ({
      id: Number(a.id), line1: a.line1, line2: a.line2, town: a.town, county: a.county, postcode: a.postcode,
      lines: [a.line1, a.line2, a.town, a.county, a.postcode].filter(Boolean).join(", "), isDefault: a.is_default,
    })),
    consent: consent.map((x) => ({ channel: x.channel, granted: x.granted, source: x.source, at: x.captured_at.toISOString() })),
    current: { email: now("email"), sms: now("sms") },
    orders: orders.map((o) => ({ orderNumber: o.order_number, placedAt: o.placed_at.toISOString(), status: o.status, total: o.total_pence, channel: o.channel })),
    notes: notes.map((n) => ({ author: n.author, body: n.body, at: n.created_at.toISOString() })),
    cases: cases.map((k) => ({ caseNumber: k.case_number, subject: k.subject, status: k.status, isClosed: k.is_closed, openedAt: k.opened_at?.toISOString() ?? null })),
    externalRefs: refs.map((r) => ({ system: r.system, externalId: r.external_id, syncedAt: r.synced_at.toISOString() })),
    codes: codes.map((d) => ({ code: d.code, kind: d.kind, percentOff: d.percent_off, expiresAt: d.expires_at.toISOString(), redeemedAt: d.redeemed_at?.toISOString() ?? null })),
    campaigns: campaigns.map((s) => ({ campaign: s.name, sentAt: s.sent_at.toISOString(), opened: !!s.opened_at, clicked: !!s.clicked_at })),
    issues: issues.map((i) => ({ system: i.system, problem: i.problem, foundAt: i.found_at.toISOString(), resolved: !!i.resolved_at })),
    audit: auditRows,
  };
}

async function requireCustomer(ref: string): Promise<string> {
  const id = await customerId(ref);
  if (!id) throw new ApiError(404, "Customer not found");
  return id;
}

/**
 * Corrects marketing consent (source = admin). The new row goes through the
 * same customer.changed event as any consent change, so Klaviyo and
 * Salesforce follow. Setting it to what it already is changes nothing.
 */
export async function setConsent(actor: Actor, ref: string, channel: "email" | "sms", granted: boolean): Promise<CustomerDetail> {
  const id = await requireCustomer(ref);
  await tx(async (c) => {
    const cur = (await c.query<{ granted: boolean }>(`SELECT granted FROM current_consent WHERE customer_id = $1 AND channel = $2`, [id, channel])).rows[0];
    const was = cur?.granted ?? false;
    if (was === granted) return;
    if (channel === "sms" && granted) {
      const [p] = (await c.query<{ phone_e164: string | null }>(`SELECT phone_e164 FROM customer WHERE id = $1`, [id])).rows;
      if (!p.phone_e164) throw new ApiError(409, "This customer has no mobile number, so SMS consent can't be turned on");
    }
    await c.query(`INSERT INTO consent (customer_id, channel, granted, source) VALUES ($1, $2, $3, 'admin')`, [id, channel, granted]);
    await emitCustomerChanged(c, id, "consent", "konnex", { channel, granted });
    await audit(c, actor, "customer.consent", "customer", ref, { channel, granted: was }, { channel, granted });
  });
  await relaySoon();
  return (await getCustomerDetail(ref))!;
}

export async function addNote(actor: Actor, ref: string, body: string): Promise<CustomerDetail> {
  const id = await requireCustomer(ref);
  await tx(async (c) => {
    await c.query(`INSERT INTO crm_note (customer_id, author, body) VALUES ($1, $2, $3)`, [id, actor.email ?? actor.sub, body]);
    await audit(c, actor, "customer.note", "customer", ref, null, { body: body.slice(0, 200) });
  });
  return (await getCustomerDetail(ref))!;
}

/** Pushes the customer to Salesforce and Klaviyo again (the usual customer.changed path). */
export async function resync(actor: Actor, ref: string): Promise<CustomerDetail> {
  const id = await requireCustomer(ref);
  await tx(async (c) => {
    await emitCustomerChanged(c, id, "admin_resync", "konnex");
    await audit(c, actor, "customer.resync", "customer", ref, null, { systems: ["salesforce", "klaviyo"] });
  });
  await relaySoon();
  return (await getCustomerDetail(ref))!;
}

// ---------- Discount codes ----------

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomCode = (prefix: string) =>
  `${prefix}-${[...randomBytes(6)].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;

/**
 * Issues one single-use promotion code (every Konnex code is single use:
 * orders.discount_code_id is unique). For a named customer it's a goodwill
 * code; without one, anyone may use it once.
 */
export async function issueCode(
  actor: Actor,
  input: { percentOff: number; days: number; customerRef?: string | null; prefix?: string | null; firstOrderOnly?: boolean },
): Promise<{ code: string; expiresAt: string }> {
  const customer = input.customerRef ? await requireCustomer(input.customerRef) : null;
  const prefix = (input.prefix ?? (customer ? "SORRY" : "KONNEX")).toUpperCase();
  const out = await tx(async (c) => {
    for (let i = 0; i < 5; i++) {
      const code = randomCode(prefix);
      const r = await c.query<{ code: string; expires_at: Date }>(
        `INSERT INTO discount_code (code, kind, percent_off, customer_id, first_order_only, issued_at, expires_at)
         VALUES ($1, 'promotion', $2, $3, $4, now(), now() + make_interval(days => $5))
         ON CONFLICT (code) DO NOTHING RETURNING code, expires_at`,
        [code, input.percentOff, customer, input.firstOrderOnly ?? false, input.days],
      );
      if (r.rows[0]) {
        await audit(c, actor, "discount.issue", input.customerRef ? "customer" : "discount", input.customerRef ?? code, null, {
          code, percentOff: input.percentOff, days: input.days,
        });
        return { code: r.rows[0].code, expiresAt: r.rows[0].expires_at.toISOString() };
      }
    }
    throw new ApiError(409, "Couldn't find a free code; try again");
  });
  return out;
}

/** Ends an unused code now. */
export async function expireCode(actor: Actor, code: string): Promise<void> {
  await tx(async (c) => {
    const [d] = (
      await c.query<{ id: string; expires_at: Date; redeemed_at: Date | null; issued_at: Date; customer_ref: string | null }>(
        `SELECT d.id, d.expires_at, d.redeemed_at, d.issued_at, cu.customer_ref FROM discount_code d LEFT JOIN customer cu ON cu.id = d.customer_id
          WHERE d.code = $1 FOR UPDATE OF d`,
        [code],
      )
    ).rows;
    if (!d) throw new ApiError(404, "Code not found");
    if (d.redeemed_at) throw new ApiError(409, "That code has already been used");
    if (d.expires_at <= new Date()) return;
    // expires_at must be after issued_at (CHECK), so a code issued within the last second is back-dated.
    await c.query(
      `UPDATE discount_code SET issued_at = least(issued_at, now() - interval '1 second'), expires_at = now() WHERE id = $1`, [d.id]);
    await audit(c, actor, "discount.expire", d.customer_ref ? "customer" : "discount", d.customer_ref ?? code, { expiresAt: d.expires_at.toISOString() }, { expiresAt: "now" });
  });
}

// ---------- Marketing overview ----------

export type Marketing = {
  campaigns: { code: string; name: string; channel: string; kind: string; sends: number; opens: number; clicks: number; orders: number; revenue: number }[];
  segments: { segment: string; customers: number; spend: number; avgSpend: number; avgOrders: number }[];
  signups: { channel: string; source: string; total: number; confirmed: number; last30: number }[];
  consent: { channel: string; granted: number; total: number }[];
  codes: { code: string; kind: string; percentOff: number; customer: string | null; issuedAt: string; expiresAt: string; redeemedAt: string | null }[];
  codeSummary: { kind: string; issued: number; redeemed: number; live: number }[];
};

export async function getMarketing(): Promise<Marketing> {
  const [campaigns, segments, signups, consent, codes, codeSummary] = await Promise.all([
    query<{ code: string; name: string; channel: string; kind: string; sends: string; opens: string; clicks: string; orders: string; revenue_pence: string }>(
      `SELECT code, name, channel, kind, sends, opens, clicks, orders, revenue_pence FROM analytics.campaign_performance ORDER BY code DESC LIMIT 30`,
    ),
    query<{ rfm_segment: string; customers: string; lifetime_spend_pence: string; avg_spend_pence: string; avg_orders: string }>(
      `SELECT rfm_segment, customers, lifetime_spend_pence, avg_spend_pence, avg_orders FROM analytics.segment_summary ORDER BY lifetime_spend_pence DESC`,
    ),
    query<{ channel: string; source: string; total: string; confirmed: string; last30: string }>(
      `SELECT channel, source, count(*) AS total, count(*) FILTER (WHERE status = 'confirmed') AS confirmed,
              count(*) FILTER (WHERE created_at > now() - interval '30 days') AS last30
         FROM signup GROUP BY channel, source ORDER BY channel, source`,
    ),
    query<{ channel: string; granted: string; total: string }>(
      `SELECT cc.channel, count(*) FILTER (WHERE cc.granted) AS granted, count(*) AS total
         FROM current_consent cc JOIN customer cu ON cu.id = cc.customer_id AND cu.deleted_at IS NULL GROUP BY cc.channel ORDER BY cc.channel`,
    ),
    query<{ code: string; kind: string; percent_off: number; customer: string | null; issued_at: Date; expires_at: Date; redeemed_at: Date | null }>(
      `SELECT d.code, d.kind, d.percent_off, cu.email::text AS customer, d.issued_at, d.expires_at, d.redeemed_at
         FROM discount_code d LEFT JOIN customer cu ON cu.id = d.customer_id
        WHERE d.kind <> 'welcome' ORDER BY d.issued_at DESC LIMIT 30`,
    ),
    query<{ kind: string; issued: string; redeemed: string; live: string }>(
      `SELECT kind, count(*) AS issued, count(redeemed_at) AS redeemed,
              count(*) FILTER (WHERE redeemed_at IS NULL AND expires_at > now()) AS live
         FROM discount_code GROUP BY kind ORDER BY kind`,
    ),
  ]);
  return {
    campaigns: campaigns.map((r) => ({
      code: r.code, name: r.name, channel: r.channel, kind: r.kind, sends: Number(r.sends), opens: Number(r.opens), clicks: Number(r.clicks),
      orders: Number(r.orders), revenue: Number(r.revenue_pence),
    })),
    segments: segments.map((r) => ({
      segment: r.rfm_segment, customers: Number(r.customers), spend: Number(r.lifetime_spend_pence), avgSpend: Number(r.avg_spend_pence), avgOrders: Number(r.avg_orders),
    })),
    signups: signups.map((r) => ({ channel: r.channel, source: r.source, total: Number(r.total), confirmed: Number(r.confirmed), last30: Number(r.last30) })),
    consent: consent.map((r) => ({ channel: r.channel, granted: Number(r.granted), total: Number(r.total) })),
    codes: codes.map((d) => ({
      code: d.code, kind: d.kind, percentOff: d.percent_off, customer: d.customer, issuedAt: d.issued_at.toISOString(), expiresAt: d.expires_at.toISOString(),
      redeemedAt: d.redeemed_at?.toISOString() ?? null,
    })),
    codeSummary: codeSummary.map((r) => ({ kind: r.kind, issued: Number(r.issued), redeemed: Number(r.redeemed), live: Number(r.live) })),
  };
}

/**
 * A segment's customers who currently allow marketing email, for a CSV
 * export. Recorded in the audit log, since it's personal data leaving the
 * system.
 */
export async function exportSegment(actor: Actor, segment: string): Promise<{ rows: { ref: string; firstName: string; email: string }[] }> {
  const rows = await query<{ customer_ref: string; first_name: string; email: string }>(
    `SELECT c.customer_ref, c.first_name, c.email::text AS email
       FROM customer c JOIN customer_metrics m ON m.customer_id = c.id
       JOIN current_consent ce ON ce.customer_id = c.id AND ce.channel = 'email' AND ce.granted
      WHERE m.rfm_segment = $1 AND c.deleted_at IS NULL ORDER BY c.id`,
    [segment],
  );
  await tx((c) => audit(c, actor, "segment.export", "segment", segment, null, { rows: rows.length, consent: "email" }));
  return { rows: rows.map((r) => ({ ref: r.customer_ref, firstName: r.first_name, email: r.email })) };
}

// ---------- Full customer editing (0017_admin_customer_edit.sql) ----------

type Tx = Parameters<Parameters<typeof tx>[0]>[0];

export type ProfileInput = { firstName: string; lastName: string; email: string; phone: string | null; dateOfBirth: string | null };

/**
 * Corrects a customer's profile. Only changed fields are written and
 * audited; any change goes to Salesforce and Klaviyo. A customer with a
 * login keeps their sign-in email: Cognito holds it and the admin function
 * has no route to Cognito (ADR 0009). Changing it needs a Cognito step
 * outside the VPC, not built yet.
 */
export async function updateProfile(actor: Actor, ref: string, input: ProfileInput): Promise<{ changed: string[] }> {
  const changed = await tx(async (c) => {
    const r = await c.query<{ id: string; first_name: string; last_name: string; email: string; phone_e164: string | null; dob: string | null; cognito_sub: string | null }>(
      `SELECT id, first_name, last_name, email::text AS email, phone_e164, to_char(date_of_birth, 'YYYY-MM-DD') AS dob, cognito_sub
         FROM customer WHERE customer_ref = $1 AND deleted_at IS NULL`,
      [ref],
    );
    const cur = r.rows[0];
    if (!cur) throw new ApiError(404, "Customer not found");
    const before: Record<string, unknown> = { firstName: cur.first_name, lastName: cur.last_name, email: cur.email.toLowerCase(), phone: cur.phone_e164, dateOfBirth: cur.dob };
    const after: Record<string, unknown> = { ...input, email: input.email.toLowerCase() };
    const keys = Object.keys(after).filter((k) => (before[k] ?? null) !== (after[k] ?? null));
    if (!keys.length) return [];
    if (keys.includes("email") && cur.cognito_sub) {
      throw new ApiError(409, "This customer signs in with this email, which Cognito holds, so it can't be changed here yet. Everything else can.");
    }
    if (keys.includes("email")) {
      const dupe = await c.query(`SELECT 1 FROM customer WHERE email = $1 AND deleted_at IS NULL AND id <> $2`, [after.email, cur.id]);
      if (dupe.rowCount) throw new ApiError(409, "Another customer already uses that email");
    }
    const cols: Record<string, string> = { firstName: "first_name", lastName: "last_name", email: "email", phone: "phone_e164", dateOfBirth: "date_of_birth" };
    await c.query(
      `UPDATE customer SET ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(", ")} WHERE id = $1`,
      [cur.id, ...keys.map((k) => after[k] ?? null)],
    );
    // SMS consent needs a number: withdraw it when the phone is removed.
    if (keys.includes("phone") && !input.phone) {
      const sms = await c.query<{ granted: boolean }>(`SELECT granted FROM current_consent WHERE customer_id = $1 AND channel = 'sms'`, [cur.id]);
      if (sms.rows[0]?.granted) await c.query(`INSERT INTO consent (customer_id, channel, granted, source) VALUES ($1, 'sms', false, 'admin')`, [cur.id]);
    }
    await emitCustomerChanged(c, cur.id, "admin_edit", "konnex", { fields: keys });
    await audit(c, actor, "customer.edit", "customer", ref,
      Object.fromEntries(keys.map((k) => [k, before[k] ?? null])), Object.fromEntries(keys.map((k) => [k, after[k] ?? null])));
    return keys;
  });
  if (changed.length) await relaySoon();
  return { changed };
}

export type AddressInput = { line1: string; line2: string | null; town: string; county: string | null; postcode: string; isDefault: boolean };

async function customerIdIn(c: Tx, ref: string): Promise<string> {
  const r = await c.query<{ id: string }>(`SELECT id FROM customer WHERE customer_ref = $1 AND deleted_at IS NULL`, [ref]);
  if (!r.rows[0]) throw new ApiError(404, "Customer not found");
  return r.rows[0].id;
}

/** Adds an address (id null) or corrects one. Orders keep their own copy of the address they shipped to. */
export async function saveAddress(actor: Actor, ref: string, id: number | null, a: AddressInput): Promise<void> {
  await tx(async (c) => {
    const cid = await customerIdIn(c, ref);
    let before: unknown = null;
    if (id != null) {
      const r = await c.query(`SELECT line1, line2, town, county, postcode, is_default FROM address WHERE id = $1 AND customer_id = $2`, [id, cid]);
      if (!r.rowCount) throw new ApiError(404, "Address not found");
      before = r.rows[0];
    }
    const others = await c.query(`SELECT 1 FROM address WHERE customer_id = $1 AND id IS DISTINCT FROM $2`, [cid, id]);
    const isDefault = a.isDefault || others.rowCount === 0;
    if (isDefault) await c.query(`UPDATE address SET is_default = false WHERE customer_id = $1 AND is_default AND id IS DISTINCT FROM $2`, [cid, id]);
    const vals = [a.line1, a.line2, a.town, a.county, a.postcode, isDefault];
    if (id == null) {
      await c.query(`INSERT INTO address (customer_id, line1, line2, town, county, postcode, is_default) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [cid, ...vals]);
    } else {
      await c.query(`UPDATE address SET line1 = $2, line2 = $3, town = $4, county = $5, postcode = $6, is_default = $7 WHERE id = $1`, [id, ...vals]);
    }
    await emitCustomerChanged(c, cid, "admin_edit", "konnex", { fields: ["address"] });
    await audit(c, actor, id == null ? "address.add" : "address.edit", "customer", ref, before, { ...a, isDefault });
  });
  await relaySoon();
}

export async function removeAddress(actor: Actor, ref: string, id: number): Promise<void> {
  await tx(async (c) => {
    const cid = await customerIdIn(c, ref);
    const r = await c.query<{ is_default: boolean }>(
      `DELETE FROM address WHERE id = $1 AND customer_id = $2 RETURNING line1, line2, town, county, postcode, is_default`, [id, cid]);
    if (!r.rowCount) throw new ApiError(404, "Address not found");
    // Keep a default while other addresses remain.
    if (r.rows[0].is_default) {
      await c.query(`UPDATE address SET is_default = true WHERE id = (SELECT min(id) FROM address WHERE customer_id = $1)`, [cid]);
    }
    await emitCustomerChanged(c, cid, "admin_edit", "konnex", { fields: ["address"] });
    await audit(c, actor, "address.remove", "customer", ref, r.rows[0], null);
  });
  await relaySoon();
}
