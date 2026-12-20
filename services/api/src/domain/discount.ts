import type { PoolClient } from "pg";
import { query } from "../platform/db";
import { looksLikeWelcomeCode, normaliseCode } from "@konnex/commerce/pricing";

export type DiscountCheck =
  | { ok: true; id: number; code: string; percentOff: number }
  | { ok: false; reason: string };

type Row = {
  id: string; code: string; percent_off: number; first_order_only: boolean; expired: boolean;
  redeemed_at: Date | null; held_by_order: boolean;
};

const SQL = `
  SELECT d.id, d.code, d.percent_off, d.first_order_only, d.expires_at <= now() AS expired, d.redeemed_at,
         EXISTS (SELECT 1 FROM orders o WHERE o.discount_code_id = d.id AND o.status <> 'pending_payment') AS held_by_order
    FROM discount_code d WHERE d.code = $1`;

/**
 * Welcome codes are single use, first order only, valid for 30 days
 * (the same rules db/checks.sql proves on the seed data).
 */
export async function checkDiscount(raw: string, email: string | null, c?: PoolClient): Promise<DiscountCheck> {
  const code = normaliseCode(raw);
  if (!code) return { ok: false, reason: "Enter a code." };
  if (!looksLikeWelcomeCode(code) && !/^[A-Z0-9-]{4,20}$/.test(code)) return { ok: false, reason: "That code isn't valid." };
  const rows = c ? (await c.query<Row>(SQL + " FOR UPDATE OF d", [code])).rows : await query<Row>(SQL, [code]);
  const d = rows[0];
  if (!d) return { ok: false, reason: "That code isn't valid." };
  if (d.redeemed_at || d.held_by_order) return { ok: false, reason: "That code has already been used." };
  if (d.expired) return { ok: false, reason: "That code has expired." };
  if (d.first_order_only && email) {
    const q = `SELECT EXISTS (SELECT 1 FROM orders o JOIN customer cu ON cu.id = o.customer_id
                WHERE cu.email = $1 AND cu.deleted_at IS NULL AND o.status <> 'pending_payment') AS has`;
    const prior = c ? (await c.query<{ has: boolean }>(q, [email])).rows : await query<{ has: boolean }>(q, [email]);
    if (prior[0]?.has) return { ok: false, reason: "Welcome codes work on a first order only." };
  }
  return { ok: true, id: Number(d.id), code: d.code, percentOff: d.percent_off };
}
