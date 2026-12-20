import "server-only";
import type { PoolClient } from "pg";
import { query, tx } from "./db";
import { readBasketTx } from "./basket";
import { checkDiscount } from "./discount";
import { computeTotals } from "./pricing";
import type { Shipping, Totals } from "./types";

export const ORDERS_COOKIE = "kx_orders"; // order numbers this browser placed, so it may view them
export const PENDING_COOKIE = "kx_pending"; // this browser's unpaid attempt, replaced on retry

export class CheckoutError extends Error {
  constructor(message: string, readonly field?: string) {
    super(message);
  }
}

export type CheckoutInput = {
  basketRef: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  line1: string;
  line2: string | null;
  town: string;
  postcode: string;
  shipping: Shipping;
  code: string | null;
  marketingEmail: boolean;
  marketingSms: boolean;
  sessionId: string | null;
  utm: { source?: string; medium?: string; campaign?: string };
};

export type PendingOrder = {
  orderId: number;
  orderNumber: string;
  customerRef: string;
  totals: Totals;
  code: string | null;
};

/** Releases stock held by a pending order and deletes it (it was never paid). */
async function dropPending(c: PoolClient, orderId: string) {
  const lines = await c.query<{ variant_id: string; quantity: number }>(
    `SELECT variant_id, quantity FROM order_line WHERE order_id = $1`, [orderId]);
  for (const l of lines.rows) {
    await c.query(
      `UPDATE stock_level SET reserved = greatest(reserved - $2, 0)
        WHERE (variant_id, warehouse_id) = (SELECT variant_id, warehouse_id FROM stock_level
                                             WHERE variant_id = $1 ORDER BY reserved DESC LIMIT 1)`,
      [l.variant_id, l.quantity]);
  }
  await c.query(`DELETE FROM orders WHERE id = $1 AND status = 'pending_payment'`, [orderId]);
}

async function findOrCreateCustomer(c: PoolClient, i: CheckoutInput): Promise<{ id: string; ref: string; isNew: boolean }> {
  const found = await c.query<{ id: string; customer_ref: string }>(
    `SELECT id, customer_ref FROM customer WHERE email = $1 AND deleted_at IS NULL FOR UPDATE`, [i.email]);
  if (found.rows[0]) {
    if (i.phone) await c.query(`UPDATE customer SET phone_e164 = coalesce(phone_e164, $2) WHERE id = $1`, [found.rows[0].id, i.phone]);
    return { id: found.rows[0].id, ref: found.rows[0].customer_ref, isNew: false };
  }
  // A confirmed sign-up with this email makes the pop-up the acquisition source.
  const signup = await c.query<{ id: string; source: string }>(
    `SELECT id, source FROM signup WHERE email = $1 AND channel = 'email' AND status = 'confirmed'`, [i.email]);
  const source = signup.rows[0] ? (signup.rows[0].source === "welcome_popup" ? "welcome_popup" : "newsletter") : "checkout";
  const r = await c.query<{ id: string; customer_ref: string }>(
    `INSERT INTO customer (email, first_name, last_name, phone_e164, source)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, customer_ref`,
    [i.email, i.firstName, i.lastName, i.phone, source]);
  const id = r.rows[0].id;
  if (signup.rows[0]) {
    await c.query(`UPDATE signup SET customer_id = $1 WHERE id = $2`, [id, signup.rows[0].id]);
    await c.query(
      `INSERT INTO consent (customer_id, channel, granted, source, captured_at)
       SELECT $1, 'email', true, CASE WHEN source = 'welcome_popup' THEN 'welcome_popup' ELSE 'hero_form' END, confirmed_at
         FROM signup WHERE id = $2`, [id, signup.rows[0].id]);
  }
  await c.query(
    `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
     VALUES ('customer', $1, 'customer.created', jsonb_build_object('customer_ref', $1::text, 'source', $2::text))`,
    [r.rows[0].customer_ref, source]);
  return { id, ref: r.rows[0].customer_ref, isNew: true };
}

/**
 * Creates the order as pending_payment and reserves its stock, in one
 * transaction. The order only becomes paid when the payment provider says
 * so (markPaid), never because the browser says so.
 */
export async function createPendingOrder(i: CheckoutInput, previousOrderNumber: string | null): Promise<PendingOrder> {
  return tx(async (c) => {
    // A retry replaces this browser's previous unpaid attempt.
    if (previousOrderNumber) {
      const prev = await c.query<{ id: string }>(
        `SELECT id FROM orders WHERE order_number = $1 AND status = 'pending_payment' FOR UPDATE`, [previousOrderNumber]);
      if (prev.rows[0]) await dropPending(c, prev.rows[0].id);
    }

    const lines = await readBasketTx(c, i.basketRef);
    if (!lines.length) throw new CheckoutError("Your basket is empty.");

    const customer = await findOrCreateCustomer(c, i);
    // Abandoned unpaid attempts by the same customer would make this look
    // like a second order, so they are cleared after 30 minutes.
    const stale = await c.query<{ id: string }>(
      `SELECT id FROM orders WHERE customer_id = $1 AND status = 'pending_payment'
          AND placed_at < now() - interval '30 minutes' FOR UPDATE`, [customer.id]);
    for (const s of stale.rows) await dropPending(c, s.id);

    let percentOff = 0, codeId: number | null = null, code: string | null = null;
    if (i.code) {
      const held = await c.query<{ id: string; recent: boolean }>(
        `SELECT o.id, o.placed_at > now() - interval '30 minutes' AS recent
           FROM orders o JOIN discount_code d ON d.id = o.discount_code_id
          WHERE d.code = $1 AND o.status = 'pending_payment' FOR UPDATE OF o`, [i.code.toUpperCase()]);
      for (const h of held.rows) {
        if (h.recent) throw new CheckoutError("That code is being used in another checkout. Try again in a few minutes.", "code");
        await dropPending(c, h.id);
      }
      const d = await checkDiscount(i.code, i.email, c);
      if (!d.ok) throw new CheckoutError(d.reason, "code");
      percentOff = d.percentOff;
      codeId = d.id;
      code = d.code;
    }

    const totals = computeTotals(lines, percentOff, i.shipping);
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('konnex.order_number'))`);
    const num = await c.query<{ n: string }>(
      `SELECT 'KX-' || (coalesce(max(substring(order_number FROM 4)::int), 100000) + 1) AS n FROM orders`);
    const orderNumber = num.rows[0].n;
    const shipTo = {
      name: `${i.firstName} ${i.lastName}`, line1: i.line1, line2: i.line2, town: i.town, postcode: i.postcode,
      country: "GB", service: i.shipping,
    };
    const o = await c.query<{ id: string }>(
      `INSERT INTO orders (order_number, customer_id, channel_id, status, placed_at, subtotal_pence, discount_pence,
                           delivery_pence, total_pence, vat_pence, discount_code_id, utm_source, utm_medium, utm_campaign, ship_to)
       VALUES ($1, $2, (SELECT id FROM channel WHERE code = 'web'), 'pending_payment', now(), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [orderNumber, customer.id, totals.subtotal, totals.discount, totals.delivery, totals.total, totals.vat, codeId,
       i.utm.source ?? null, i.utm.medium ?? null, i.utm.campaign ?? null, JSON.stringify(shipTo)]);
    const orderId = o.rows[0].id;

    for (const l of lines) {
      await c.query(
        `INSERT INTO order_line (order_id, variant_id, sku, product_name, quantity, unit_price_pence, vat_rate_bp, line_total_pence)
         SELECT $1, v.id, v.sku, $3, $4::int, $5::int, cp.vat_rate_bp, $5::int * $4::int
           FROM variant v JOIN current_price cp ON cp.variant_id = v.id WHERE v.sku = $2`,
        [orderId, l.sku, l.name, l.qty, l.price]);
      // Reserve from the warehouse with the most sellable stock.
      const res = await c.query(
        `UPDATE stock_level SET reserved = reserved + $2
          WHERE (variant_id, warehouse_id) = (
                SELECT s.variant_id, s.warehouse_id FROM stock_level s JOIN variant v ON v.id = s.variant_id
                 WHERE v.sku = $1 AND s.on_hand - s.reserved >= $2
                 ORDER BY s.on_hand - s.reserved DESC LIMIT 1 FOR UPDATE OF s)`,
        [l.sku, l.qty]);
      if (res.rowCount !== 1) throw new CheckoutError(`Sorry, ${l.name} (${l.colour}, ${l.size}) has just sold out.`);
    }

    const addr = await c.query(`SELECT 1 FROM address WHERE customer_id = $1 AND postcode = $2 AND line1 = $3`,
      [customer.id, i.postcode, i.line1]);
    if (!addr.rowCount) {
      await c.query(
        `INSERT INTO address (customer_id, line1, line2, town, postcode, is_default)
         VALUES ($1, $2, $3, $4, $5, NOT EXISTS (SELECT 1 FROM address WHERE customer_id = $1 AND is_default))`,
        [customer.id, i.line1, i.line2, i.town, i.postcode]);
    }
    for (const [channel, granted] of [["email", i.marketingEmail], ["sms", i.marketingSms && !!i.phone]] as const) {
      if (granted) {
        await c.query(`INSERT INTO consent (customer_id, channel, granted, source) VALUES ($1, $2, true, 'checkout')`,
          [customer.id, channel]);
      }
    }
    return { orderId: Number(orderId), orderNumber, customerRef: customer.ref, totals, code };
  });
}

/**
 * Marks an order paid. Idempotent: Stripe can deliver the same webhook more
 * than once, and the return page reconciles too. Converts reserved stock to
 * a sale in the ledger, redeems the discount code, closes the basket and
 * writes order.paid to the outbox in the same transaction.
 */
export async function markPaid(args: {
  orderNumber: string;
  providerRef: string;
  amount: number;
  basketRef?: string | null;
  sessionId?: string | null;
}): Promise<"paid" | "already" | "mismatch" | "missing"> {
  return tx(async (c) => {
    const o = await c.query<{ id: string; status: string; total_pence: number; customer_id: string; discount_code_id: string | null; customer_ref: string }>(
      `SELECT o.id, o.status, o.total_pence, o.customer_id, o.discount_code_id, cu.customer_ref
         FROM orders o JOIN customer cu ON cu.id = o.customer_id WHERE o.order_number = $1 FOR UPDATE OF o`,
      [args.orderNumber]);
    const order = o.rows[0];
    if (!order) return "missing";
    if (order.status !== "pending_payment") return "already";
    if (order.total_pence !== args.amount) return "mismatch";

    await c.query(`UPDATE orders SET status = 'paid', placed_at = now() WHERE id = $1`, [order.id]);
    await c.query(
      `INSERT INTO payment (order_id, provider, provider_ref, status, amount_pence, created_at)
       VALUES ($1, 'stripe', $2, 'succeeded', $3, now())`, [order.id, args.providerRef, args.amount]);
    const lines = await c.query<{ variant_id: string; quantity: number; product_id: string; id: string }>(
      `SELECT ol.id, ol.variant_id, ol.quantity, v.product_id FROM order_line ol JOIN variant v ON v.id = ol.variant_id
        WHERE ol.order_id = $1`, [order.id]);
    for (const l of lines.rows) {
      const w = await c.query<{ warehouse_id: string }>(
        `UPDATE stock_level SET on_hand = on_hand - $2, reserved = reserved - $2
          WHERE (variant_id, warehouse_id) = (SELECT variant_id, warehouse_id FROM stock_level
                                               WHERE variant_id = $1 AND reserved >= $2
                                               ORDER BY reserved DESC LIMIT 1 FOR UPDATE)
          RETURNING warehouse_id`, [l.variant_id, l.quantity]);
      if (!w.rows[0]) throw new Error(`No reservation found for variant ${l.variant_id}`);
      await c.query(
        `INSERT INTO stock_movement (variant_id, warehouse_id, quantity, reason, reference) VALUES ($1, $2, $3, 'sale', $4)`,
        [l.variant_id, w.rows[0].warehouse_id, -l.quantity, args.orderNumber]);
      if (args.sessionId) {
        await c.query(
          `INSERT INTO product_event (occurred_at, event_name, session_id, customer_id, product_id, variant_id, channel, order_id)
           VALUES (now(), 'purchase', $1, $2, $3, $4, 'web', $5)`,
          [args.sessionId, order.customer_id, l.product_id, l.variant_id, order.id]);
      }
    }
    if (order.discount_code_id) {
      await c.query(`UPDATE discount_code SET redeemed_at = now(), customer_id = coalesce(customer_id, $2) WHERE id = $1`,
        [order.discount_code_id, order.customer_id]);
    }
    if (args.basketRef) {
      await c.query(`UPDATE basket SET status = 'converted', customer_id = $2 WHERE basket_ref = $1 AND status = 'open'`,
        [args.basketRef, order.customer_id]);
    }
    await c.query(
      `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('order', $1, 'order.paid', jsonb_build_object('order_number', $1::text, 'customer_ref', $2::text,
               'total_pence', $3::int, 'payment_ref', $4::text))`,
      [args.orderNumber, order.customer_ref, args.amount, args.providerRef]);
    return "paid";
  });
}

export type OrderView = {
  orderNumber: string;
  status: string;
  placedAt: string;
  email: string;
  shipTo: { name: string; line1: string; line2: string | null; town: string; postcode: string; service: Shipping };
  subtotal: number; discount: number; delivery: number; total: number; vat: number;
  code: string | null;
  lines: { sku: string; name: string; qty: number; unit: number; total: number; colour: string; size: string; slug: string; hex: string; category: string }[];
};

export async function getOrder(orderNumber: string): Promise<OrderView | null> {
  const rows = await query<{
    order_number: string; status: string; placed_at: Date; email: string; ship_to: OrderView["shipTo"];
    subtotal_pence: number; discount_pence: number; delivery_pence: number; total_pence: number; vat_pence: number;
    code: string | null; lines: OrderView["lines"];
  }>(
    `SELECT o.order_number, o.status, o.placed_at, cu.email::text, o.ship_to, o.subtotal_pence, o.discount_pence,
            o.delivery_pence, o.total_pence, o.vat_pence, d.code,
            (SELECT json_agg(json_build_object('sku', ol.sku, 'name', ol.product_name, 'qty', ol.quantity,
                     'unit', ol.unit_price_pence, 'total', ol.line_total_pence, 'colour', v.colour, 'size', v.size,
                     'slug', p.slug, 'hex', v.colour_hex, 'category', c.slug) ORDER BY ol.id)
               FROM order_line ol JOIN variant v ON v.id = ol.variant_id JOIN product p ON p.id = v.product_id
               JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary JOIN category c ON c.id = pc.category_id
              WHERE ol.order_id = o.id) AS lines
       FROM orders o JOIN customer cu ON cu.id = o.customer_id LEFT JOIN discount_code d ON d.id = o.discount_code_id
      WHERE o.order_number = $1`, [orderNumber]);
  const r = rows[0];
  if (!r) return null;
  return {
    orderNumber: r.order_number, status: r.status, placedAt: r.placed_at.toISOString(), email: r.email, shipTo: r.ship_to,
    subtotal: r.subtotal_pence, discount: r.discount_pence, delivery: r.delivery_pence, total: r.total_pence,
    vat: r.vat_pence, code: r.code, lines: r.lines ?? [],
  };
}
