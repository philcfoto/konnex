import { computeTotals } from "@konnex/commerce/pricing";
import type { OrderView, Shipping, Totals } from "@konnex/commerce/types";
import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";
import { ApiError } from "../platform/errors";
import { readBasketTx } from "./basket";
import { checkDiscount } from "./discount";
import { emitCustomerChanged } from "./crm";

/** A checkout problem the shopper can fix; field names the form input. */
const checkoutError = (message: string, field?: string) => new ApiError(409, message, field ? { field } : {});

/** An unpaid attempt this browser made before, identified by number and token. */
export type OrderRef = { orderNumber: string; orderToken: string };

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
  orderToken: string;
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
export async function createPendingOrder(i: CheckoutInput, previous: OrderRef | null): Promise<PendingOrder> {
  return tx(async (c) => {
    // A retry replaces this browser's previous unpaid attempt (only with its token).
    if (previous) {
      const prev = await c.query<{ id: string }>(
        `SELECT id FROM orders WHERE order_number = $1 AND view_token::text = $2 AND status = 'pending_payment' FOR UPDATE`,
        [previous.orderNumber, previous.orderToken]);
      if (prev.rows[0]) await dropPending(c, prev.rows[0].id);
    }

    const lines = await readBasketTx(c, i.basketRef);
    if (!lines.length) throw checkoutError("Your basket is empty.");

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
        if (h.recent) throw checkoutError("That code is being used in another checkout. Try again in a few minutes.", "code");
        await dropPending(c, h.id);
      }
      const d = await checkDiscount(i.code, i.email, c);
      if (!d.ok) throw checkoutError(d.reason, "code");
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
    const o = await c.query<{ id: string; view_token: string }>(
      `INSERT INTO orders (order_number, customer_id, channel_id, status, placed_at, subtotal_pence, discount_pence,
                           delivery_pence, total_pence, vat_pence, discount_code_id, utm_source, utm_medium, utm_campaign, ship_to)
       VALUES ($1, $2, (SELECT id FROM channel WHERE code = 'web'), 'pending_payment', now(), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id, view_token::text`,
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
      if (res.rowCount !== 1) throw checkoutError(`Sorry, ${l.name} (${l.colour}, ${l.size}) has just sold out.`);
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
      if (!granted) continue;
      const had = await c.query(`SELECT 1 FROM current_consent WHERE customer_id = $1 AND channel = $2 AND granted`, [customer.id, channel]);
      if (had.rowCount) continue;
      await c.query(`INSERT INTO consent (customer_id, channel, granted, source) VALUES ($1, $2, true, 'checkout')`,
        [customer.id, channel]);
      // A new customer is synced whole by customer.created; an existing one
      // who opts in here needs Salesforce and Klaviyo told (phase 4).
      if (!customer.isNew) await emitCustomerChanged(c, customer.id, "consent", "konnex", { channel, granted: true });
    }
    return { orderId: Number(orderId), orderNumber, orderToken: o.rows[0].view_token, customerRef: customer.ref, totals, code };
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
    // The event carries everything its consumers need (the confirmation
    // email, CRM and ad conversions), because they run outside the VPC and
    // cannot read the database.
    await c.query(
      `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
       SELECT 'order', o.order_number, 'order.paid', jsonb_build_object(
                'order_number', o.order_number, 'customer_ref', cu.customer_ref::text, 'email', cu.email::text,
                'first_name', cu.first_name, 'total_pence', o.total_pence, 'subtotal_pence', o.subtotal_pence,
                'discount_pence', o.discount_pence, 'delivery_pence', o.delivery_pence, 'vat_pence', o.vat_pence,
                'code', d.code, 'payment_ref', $2::text, 'ship_to', o.ship_to,
                'lines', (SELECT jsonb_agg(jsonb_build_object('sku', ol.sku, 'name', ol.product_name, 'colour', v.colour,
                                   'size', v.size, 'qty', ol.quantity, 'total_pence', ol.line_total_pence) ORDER BY ol.id)
                            FROM order_line ol JOIN variant v ON v.id = ol.variant_id WHERE ol.order_id = o.id))
         FROM orders o JOIN customer cu ON cu.id = o.customer_id LEFT JOIN discount_code d ON d.id = o.discount_code_id
        WHERE o.id = $1`,
      [order.id, args.providerRef]);
    return "paid";
  });
}

type OrderRow = {
  order_number: string; status: string; placed_at: Date; email: string; ship_to: OrderView["shipTo"];
  subtotal_pence: number; discount_pence: number; delivery_pence: number; total_pence: number; vat_pence: number;
  code: string | null; lines: OrderView["lines"];
};

const ORDER_VIEW_SQL = `
  SELECT o.order_number, o.status, o.placed_at, cu.email::text, o.ship_to, o.subtotal_pence, o.discount_pence,
         o.delivery_pence, o.total_pence, o.vat_pence, d.code,
         (SELECT json_agg(json_build_object('sku', ol.sku, 'name', ol.product_name, 'qty', ol.quantity,
                  'unit', ol.unit_price_pence, 'total', ol.line_total_pence, 'colour', v.colour, 'size', v.size,
                  'slug', p.slug, 'hex', v.colour_hex, 'category', c.slug, 'shape', c.shape) ORDER BY ol.id)
            FROM order_line ol JOIN variant v ON v.id = ol.variant_id JOIN product p ON p.id = v.product_id
            JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary JOIN category c ON c.id = pc.category_id
           WHERE ol.order_id = o.id) AS lines
    FROM orders o JOIN customer cu ON cu.id = o.customer_id LEFT JOIN discount_code d ON d.id = o.discount_code_id`;

const toView = (r: OrderRow): OrderView => ({
  orderNumber: r.order_number, status: r.status, placedAt: new Date(r.placed_at).toISOString(), email: r.email, shipTo: r.ship_to,
  subtotal: r.subtotal_pence, discount: r.discount_pence, delivery: r.delivery_pence, total: r.total_pence,
  vat: r.vat_pence, code: r.code, lines: r.lines ?? [],
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One order, for the browser that placed it (it holds the order's token). */
export async function getOrder(ref: OrderRef): Promise<OrderView | null> {
  if (!UUID_RE.test(ref.orderToken)) return null;
  const rows = await query<OrderRow>(`${ORDER_VIEW_SQL} WHERE o.order_number = $1 AND o.view_token = $2::uuid`,
    [ref.orderNumber, ref.orderToken]);
  return rows[0] ? toView(rows[0]) : null;
}

/** What the payment step needs: status and the amount to charge. */
export async function orderForPayment(ref: OrderRef): Promise<{ status: string; total: number } | null> {
  if (!UUID_RE.test(ref.orderToken)) return null;
  const rows = await query<{ status: string; total_pence: number }>(
    `SELECT status, total_pence FROM orders WHERE order_number = $1 AND view_token = $2::uuid`,
    [ref.orderNumber, ref.orderToken]);
  return rows[0] ? { status: rows[0].status, total: rows[0].total_pence } : null;
}

/** A signed-in customer's orders, newest first (pending attempts left out). */
export async function ordersForCustomer(customerId: string, limit = 20): Promise<OrderView[]> {
  const rows = await query<OrderRow>(
    `${ORDER_VIEW_SQL} WHERE o.customer_id = $1 AND o.status <> 'pending_payment' ORDER BY o.placed_at DESC LIMIT $2`,
    [customerId, limit]);
  return rows.map(toView);
}
