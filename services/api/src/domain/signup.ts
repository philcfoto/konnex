import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";
import { emitCustomerChanged } from "./crm";

// The database half of the welcome offer. Klaviyo and Twilio calls happen in
// the edge function (outside the VPC), which calls these commands before or
// after them; in stub mode these do everything the provider would.

export type SignupSource = "welcome_popup" | "hero_form";

export type SignupResult =
  | { status: "pending_email"; ref: string; provider: "klaviyo" | "stub" }
  | { status: "pending_sms"; ref: string; provider: "twilio" | "stub"; demoOtp?: string }
  | { status: "active"; code: string | null; provider: string; note?: string; phone?: string }
  | { status: "error"; message: string };

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // same alphabet as the seed

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

async function existingCode(c: PoolClient | null, signupId: string): Promise<string | null> {
  const sql = `SELECT d.code FROM signup s JOIN discount_code d ON d.id = s.discount_code_id WHERE s.id = $1`;
  const rows = c ? (await c.query<{ code: string }>(sql, [signupId])).rows : await query<{ code: string }>(sql, [signupId]);
  return rows[0]?.code ?? null;
}

/**
 * Issues the single-use 10% welcome code for a confirmed sign-up, unless the
 * address already belongs to a customer with orders (first order only).
 */
async function issueCode(c: PoolClient, signupId: string, email: string | null): Promise<{ code: string | null; note?: string }> {
  const have = await existingCode(c, signupId);
  if (have) return { code: have };
  if (email) {
    const prior = await c.query(
      `SELECT 1 FROM orders o JOIN customer cu ON cu.id = o.customer_id
        WHERE cu.email = $1 AND cu.deleted_at IS NULL AND o.status <> 'pending_payment' LIMIT 1`, [email]);
    if (prior.rowCount) return { code: null, note: "Welcome back. You're subscribed; the 10% code is for first orders only." };
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    let suffix = "";
    for (let i = 0; i < 4; i++) suffix += CODE_CHARS[randomInt(CODE_CHARS.length)];
    const code = `KONNEX10-${suffix}`;
    const r = await c.query<{ id: string }>(
      `INSERT INTO discount_code (code, kind, percent_off, first_order_only, issued_at, expires_at)
       VALUES ($1, 'welcome', 10, true, now(), now() + interval '30 days')
       ON CONFLICT (code) DO NOTHING RETURNING id`, [code]);
    if (r.rows[0]) {
      await c.query(`UPDATE signup SET discount_code_id = $2 WHERE id = $1`, [signupId, r.rows[0].id]);
      return { code };
    }
  }
  throw new Error("Could not issue a unique code");
}

export async function startEmailSignup(email: string, source: SignupSource, provider: "klaviyo" | "stub"): Promise<SignupResult> {
  const row = await query<{ id: string; signup_ref: string; status: string }>(
    `INSERT INTO signup (channel, email, source, provider) VALUES ('email', $1, $2, $3)
     ON CONFLICT (email) WHERE channel = 'email' DO UPDATE SET email = EXCLUDED.email
     RETURNING id, signup_ref, status`, [email, source, provider]);
  const s = row[0];
  if (s.status === "confirmed") {
    return { status: "active", code: await existingCode(null, s.id), provider, note: "You're already subscribed." };
  }
  return { status: "pending_email", ref: s.signup_ref, provider };
}

/**
 * Double opt-in confirmed. In stub mode the demo inbox calls this; with
 * Klaviyo, its webhook does (authenticated with KLAVIYO_WEBHOOK_SECRET).
 */
export async function confirmEmail(ref: string, provider: "klaviyo" | "stub"): Promise<SignupResult> {
  return tx(async (c) => {
    const r = await c.query<{ id: string; email: string; status: string }>(
      `SELECT id, email::text, status FROM signup WHERE signup_ref = $1 AND channel = 'email' FOR UPDATE`, [ref]);
    const s = r.rows[0];
    if (!s) return { status: "error", message: "Sign-up not found." };
    if (s.status !== "confirmed") {
      await c.query(`UPDATE signup SET status = 'confirmed', confirmed_at = now() WHERE id = $1`, [s.id]);
      // An existing customer gets the consent on their record straight away,
      // and Salesforce hears about it (Klaviyo already has it: its own form).
      const known = await c.query<{ id: string }>(
        `INSERT INTO consent (customer_id, channel, granted, source)
         SELECT cu.id, 'email', true, CASE WHEN sg.source = 'welcome_popup' THEN 'welcome_popup' ELSE 'hero_form' END
           FROM customer cu JOIN signup sg ON sg.id = $2 WHERE cu.email = $1 AND cu.deleted_at IS NULL
         RETURNING customer_id AS id`, [s.email, s.id]);
      if (known.rows[0]) await emitCustomerChanged(c, known.rows[0].id, "consent", provider === "klaviyo" ? "klaviyo" : "konnex", { channel: "email", granted: true });
      await c.query(
        `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('consent', $1, 'signup.confirmed', jsonb_build_object('channel', 'email', 'signup_ref', $1::text))`, [ref]);
    }
    const issued = await issueCode(c, s.id, s.email);
    return { status: "active", code: issued.code, provider, note: issued.note };
  });
}

export async function startSmsSignup(phone: string, source: SignupSource, provider: "twilio" | "stub"): Promise<SignupResult> {
  const otp = provider === "stub" ? String(randomInt(100000, 1000000)) : null;
  const row = await query<{ id: string; signup_ref: string; status: string }>(
    `INSERT INTO signup (channel, phone_e164, source, provider, otp_hash, otp_expires_at)
     VALUES ('sms', $1, $2, $3, $4, now() + interval '10 minutes')
     ON CONFLICT (phone_e164) WHERE channel = 'sms'
       DO UPDATE SET otp_hash = EXCLUDED.otp_hash, otp_expires_at = EXCLUDED.otp_expires_at, otp_attempts = 0,
                     provider = EXCLUDED.provider
       WHERE signup.status = 'pending'
     RETURNING id, signup_ref, status`, [phone, source, provider, otp ? hash(otp) : null]);
  if (!row[0]) {
    const s = await query<{ id: string }>(`SELECT id FROM signup WHERE phone_e164 = $1 AND channel = 'sms'`, [phone]);
    return { status: "active", code: await existingCode(null, s[0].id), provider, note: "That number is already signed up." };
  }
  // Stub mode shows the code on a demo phone, as Twilio would text it.
  return { status: "pending_sms", ref: row[0].signup_ref, provider, ...(otp ? { demoOtp: otp } : {}) };
}

/** What the edge function needs before asking Twilio Verify to check a code. */
export async function smsSignupInfo(ref: string): Promise<{ phone: string; provider: string; status: string; attempts: number } | null> {
  const r = await query<{ phone_e164: string; provider: string; status: string; otp_attempts: number }>(
    `SELECT phone_e164, provider, status, otp_attempts FROM signup WHERE signup_ref = $1 AND channel = 'sms'`, [ref]);
  return r[0] ? { phone: r[0].phone_e164, provider: r[0].provider, status: r[0].status, attempts: r[0].otp_attempts } : null;
}

/**
 * Checks the code (stub: against the stored hash; Twilio: the edge function
 * passes Twilio Verify's verdict) and issues the welcome code once proved.
 * The welcome SMS is sent by the edge function after this commits.
 */
export async function verifySms(ref: string, otp: string, providerVerdict: boolean | null): Promise<SignupResult> {
  return tx(async (c): Promise<SignupResult> => {
    const r = await c.query<{ id: string; phone_e164: string; status: string; provider: string; otp_hash: string | null; expired: boolean; otp_attempts: number }>(
      `SELECT id, phone_e164, status, provider, otp_hash, otp_expires_at < now() AS expired, otp_attempts
         FROM signup WHERE signup_ref = $1 AND channel = 'sms' FOR UPDATE`, [ref]);
    const s = r.rows[0];
    if (!s) return { status: "error", message: "Sign-up not found." };
    if (s.status !== "confirmed") {
      if (s.otp_attempts >= 5) return { status: "error", message: "Too many attempts. Request a new code." };
      let ok: boolean;
      if (s.provider === "twilio") {
        ok = providerVerdict === true;
      } else {
        const a = Buffer.from(hash(otp)), b = Buffer.from(s.otp_hash ?? "");
        ok = !s.expired && a.length === b.length && timingSafeEqual(a, b);
      }
      if (!ok) {
        await c.query(`UPDATE signup SET otp_attempts = otp_attempts + 1 WHERE id = $1`, [s.id]);
        return { status: "error", message: s.expired ? "That code has expired. Request a new one." : "That code doesn't match." };
      }
      await c.query(
        `UPDATE signup SET status = 'confirmed', confirmed_at = now(), otp_hash = NULL WHERE id = $1`, [s.id]);
      await c.query(
        `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('consent', $1, 'signup.confirmed', jsonb_build_object('channel', 'sms', 'signup_ref', $1::text))`, [ref]);
    }
    const issued = await issueCode(c, s.id, null);
    return { status: "active", code: issued.code, provider: s.provider, phone: s.phone_e164 };
  });
}
