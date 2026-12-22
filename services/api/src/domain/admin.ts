import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";
import { ApiError } from "../platform/errors";
import type { Claims } from "../platform/http";
import { relaySoon } from "../platform/outbox";

// The back-office console's reads and writes (ADR 0011). Runs only in the
// AdminApi function, logged in as konnex_console (0013_admin.sql), which can
// read everything and write only what these functions need. Every write
// records an admin_audit row and its outbox event in the same transaction.

export const ORDER_STATUSES = ["pending_payment", "paid", "dispatched", "delivered", "cancelled", "returned", "part_returned"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Who is acting, from the verified token. */
export type Actor = { sub: string; email: string | null };
export const actorOf = (c: Claims): Actor => ({ sub: c.sub, email: c.email ?? null });

export async function audit(c: PoolClient, actor: Actor, action: string, entity: string, entityId: string, before: unknown, after: unknown) {
  await c.query(
    `INSERT INTO admin_audit (actor_sub, actor_email, action, entity, entity_id, before, after) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor.sub, actor.email, action, entity, entityId, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)],
  );
}

// ---------- Dashboard ----------

export type Dashboard = {
  window: { days: number; from: string; to: string };
  kpis: { revenue: number; orders: number; aov: number; customersNew: number; signups: number; revenuePrev: number; ordersPrev: number };
  byStatus: { status: string; orders: number }[];
  byDay: { day: string; revenue: number; orders: number }[];
  byChannel: { channel: string; revenue: number; orders: number }[];
  topProducts: { product: string; units: number; revenue: number }[];
  lowStock: { sku: string; product: string; option: string; available: number; daysOfCover: number | null }[];
  toDispatch: number;
  integration: { openIssues: number; outboxPending: number; outboxOldestMinutes: number | null };
};

/** Headline numbers for the last `days` days (today included), against the days before. */
export async function getDashboard(days = 30): Promise<Dashboard> {
  const live = `o.status NOT IN ('cancelled', 'pending_payment')`;
  // Whole days, so the KPIs add up to the daily chart.
  const since = `date_trunc('day', now()) - make_interval(days => $1 - 1)`;
  const [k] = await query<{
    revenue: string; orders: string; revenue_prev: string; orders_prev: string; customers_new: string; signups: string; from: Date; to: Date;
  }>(
    `WITH w AS (SELECT ${since} AS start, ${since} - make_interval(days => $1) AS prev)
     SELECT coalesce(sum(o.total_pence) FILTER (WHERE o.placed_at >= w.start), 0) AS revenue,
            count(*) FILTER (WHERE o.placed_at >= w.start) AS orders,
            coalesce(sum(o.total_pence) FILTER (WHERE o.placed_at < w.start), 0) AS revenue_prev,
            count(*) FILTER (WHERE o.placed_at < w.start) AS orders_prev,
            (SELECT count(*) FROM customer c WHERE c.created_at >= w.start AND c.deleted_at IS NULL) AS customers_new,
            (SELECT count(*) FROM signup s WHERE s.created_at >= w.start) AS signups,
            w.start AS from, now() AS to
       FROM w LEFT JOIN orders o ON o.placed_at >= w.prev AND ${live}
      GROUP BY w.start, w.prev`,
    [days],
  );
  const orders = Number(k.orders);
  const revenue = Number(k.revenue);

  const [byStatus, byDay, byChannel, topProducts, lowStock, [ops]] = await Promise.all([
    query<{ status: string; orders: string }>(
      `SELECT status, count(*) AS orders FROM orders WHERE placed_at >= ${since} GROUP BY status ORDER BY 2 DESC`,
      [days],
    ),
    query<{ day: Date; revenue: string; orders: string }>(
      `SELECT d.day, coalesce(sum(o.total_pence), 0) AS revenue, count(o.id) AS orders
         FROM generate_series(${since}, date_trunc('day', now()), interval '1 day') AS d(day)
         LEFT JOIN orders o ON date_trunc('day', o.placed_at) = d.day AND ${live}
        GROUP BY d.day ORDER BY d.day`,
      [days],
    ),
    query<{ channel: string; revenue: string; orders: string }>(
      `SELECT ch.name AS channel, sum(o.total_pence) AS revenue, count(*) AS orders
         FROM orders o JOIN channel ch ON ch.id = o.channel_id
        WHERE o.placed_at >= ${since} AND ${live}
        GROUP BY ch.name ORDER BY 2 DESC`,
      [days],
    ),
    query<{ product: string; units: string; revenue: string }>(
      `SELECT ol.product_name AS product, sum(ol.quantity) AS units, sum(ol.line_total_pence) AS revenue
         FROM order_line ol JOIN orders o ON o.id = ol.order_id
        WHERE o.placed_at >= ${since} AND ${live}
        GROUP BY ol.product_name ORDER BY 3 DESC LIMIT 8`,
      [days],
    ),
    query<{ sku: string; product: string; colour: string | null; size: string | null; available: number; days_of_cover: string | null }>(
      `SELECT sku, product, colour, size, available, days_of_cover
         FROM analytics.stock_cover
        WHERE units_90d > 0 AND (available <= 3 OR days_of_cover < 21)
        ORDER BY days_of_cover NULLS FIRST, available LIMIT 10`,
    ),
    query<{ to_dispatch: string; open_issues: string; outbox_pending: string; outbox_oldest_minutes: string | null }>(
      `SELECT (SELECT count(*) FROM orders WHERE status = 'paid') AS to_dispatch,
              (SELECT count(*) FROM integration_issue WHERE resolved_at IS NULL) AS open_issues,
              (SELECT count(*) FROM event_outbox WHERE relayed_at IS NULL) AS outbox_pending,
              (SELECT round(extract(epoch FROM now() - min(created_at)) / 60) FROM event_outbox WHERE relayed_at IS NULL) AS outbox_oldest_minutes`,
    ),
  ]);

  return {
    window: { days, from: k.from.toISOString(), to: k.to.toISOString() },
    kpis: {
      revenue,
      orders,
      aov: orders ? Math.round(revenue / orders) : 0,
      customersNew: Number(k.customers_new),
      signups: Number(k.signups),
      revenuePrev: Number(k.revenue_prev),
      ordersPrev: Number(k.orders_prev),
    },
    byStatus: byStatus.map((r) => ({ status: r.status, orders: Number(r.orders) })),
    byDay: byDay.map((r) => ({ day: r.day.toISOString().slice(0, 10), revenue: Number(r.revenue), orders: Number(r.orders) })),
    byChannel: byChannel.map((r) => ({ channel: r.channel, revenue: Number(r.revenue), orders: Number(r.orders) })),
    topProducts: topProducts.map((r) => ({ product: r.product, units: Number(r.units), revenue: Number(r.revenue) })),
    lowStock: lowStock.map((r) => ({
      sku: r.sku,
      product: r.product,
      option: [r.colour, r.size].filter(Boolean).join(" / "),
      available: r.available,
      daysOfCover: r.days_of_cover == null ? null : Number(r.days_of_cover),
    })),
    toDispatch: Number(ops.to_dispatch),
    integration: {
      openIssues: Number(ops.open_issues),
      outboxPending: Number(ops.outbox_pending),
      outboxOldestMinutes: ops.outbox_oldest_minutes == null ? null : Number(ops.outbox_oldest_minutes),
    },
  };
}

// ---------- Orders ----------

export type OrderRow = {
  orderNumber: string; placedAt: string; status: string; customer: string; email: string; channel: string; items: number; total: number;
};

export const PAGE_SIZE = 50;

/**
 * Orders newest first. q matches an order number (KX-1001 or just 1001),
 * an email or a customer name.
 */
export async function listOrders(opts: { q?: string; status?: OrderStatus; page?: number }): Promise<{ orders: OrderRow[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, opts.page ?? 1);
  const where: string[] = [];
  const params: unknown[] = [];
  const q = opts.q?.trim();
  if (q) {
    const digits = q.replace(/^KX-?/i, "");
    if (/^\d+$/.test(digits)) {
      params.push(`KX-${digits}%`);
      where.push(`o.order_number LIKE $${params.length}`);
    } else {
      params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      where.push(`(c.email::text ILIKE $${params.length} OR (c.first_name || ' ' || c.last_name) ILIKE $${params.length})`);
    }
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`o.status = $${params.length}`);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  params.push(PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const rows = await query<{
    order_number: string; placed_at: Date; status: string; customer: string; email: string; channel: string; items: string; total_pence: number; full_count: string;
  }>(
    `SELECT o.order_number, o.placed_at, o.status, c.first_name || ' ' || c.last_name AS customer, c.email::text AS email,
            ch.name AS channel, (SELECT sum(quantity) FROM order_line ol WHERE ol.order_id = o.id) AS items, o.total_pence,
            count(*) OVER () AS full_count
       FROM orders o JOIN customer c ON c.id = o.customer_id JOIN channel ch ON ch.id = o.channel_id
       ${filter}
      ORDER BY o.placed_at DESC, o.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    orders: rows.map((r) => ({
      orderNumber: r.order_number,
      placedAt: r.placed_at.toISOString(),
      status: r.status,
      customer: r.customer,
      email: r.email,
      channel: r.channel,
      items: Number(r.items ?? 0),
      total: r.total_pence,
    })),
    total: rows.length ? Number(rows[0].full_count) : 0,
    page,
    pageSize: PAGE_SIZE,
  };
}

export type OrderDetail = {
  orderNumber: string; status: string; placedAt: string; channel: string;
  totals: { subtotal: number; discount: number; delivery: number; total: number; vat: number };
  discountCode: string | null; utm: { source: string | null; medium: string | null; campaign: string | null };
  shipTo: Record<string, unknown>;
  customer: { ref: string; name: string; email: string; phone: string | null; since: string; orders: number };
  lines: { sku: string; name: string; qty: number; unitPrice: number; lineTotal: number; returned: number }[];
  payments: { provider: string; ref: string; status: string; amount: number; refunded: number; at: string }[];
  shipments: { carrier: string; service: string; trackingRef: string; dispatchedAt: string; deliveredAt: string | null }[];
  returns: { sku: string; qty: number; reason: string; refund: number; receivedAt: string }[];
  events: { type: string; at: string; relayedAt: string | null }[];
  audit: AuditRow[];
  canDispatch: boolean;
};

export async function getOrderDetail(orderNumber: string): Promise<OrderDetail | null> {
  const [o] = await query<{
    id: string; order_number: string; status: string; placed_at: Date; channel: string; subtotal_pence: number; discount_pence: number;
    delivery_pence: number; total_pence: number; vat_pence: number; code: string | null; utm_source: string | null; utm_medium: string | null;
    utm_campaign: string | null; ship_to: Record<string, unknown>; customer_ref: string; customer: string; email: string; phone_e164: string | null;
    customer_since: Date; customer_orders: string;
  }>(
    `SELECT o.id, o.order_number, o.status, o.placed_at, ch.name AS channel, o.subtotal_pence, o.discount_pence, o.delivery_pence,
            o.total_pence, o.vat_pence, dc.code, o.utm_source, o.utm_medium, o.utm_campaign, o.ship_to,
            c.customer_ref, c.first_name || ' ' || c.last_name AS customer, c.email::text AS email, c.phone_e164,
            c.created_at AS customer_since, (SELECT count(*) FROM orders x WHERE x.customer_id = c.id) AS customer_orders
       FROM orders o JOIN customer c ON c.id = o.customer_id JOIN channel ch ON ch.id = o.channel_id
       LEFT JOIN discount_code dc ON dc.id = o.discount_code_id
      WHERE o.order_number = $1`,
    [orderNumber],
  );
  if (!o) return null;
  const [lines, payments, shipments, returns, events, auditRows] = await Promise.all([
    query<{ sku: string; product_name: string; quantity: number; unit_price_pence: number; line_total_pence: number; returned_qty: number }>(
      `SELECT sku, product_name, quantity, unit_price_pence, line_total_pence, returned_qty FROM order_line WHERE order_id = $1 ORDER BY id`,
      [o.id],
    ),
    query<{ provider: string; provider_ref: string; status: string; amount_pence: number; refunded_pence: number; created_at: Date }>(
      `SELECT provider, provider_ref, status, amount_pence, refunded_pence, created_at FROM payment WHERE order_id = $1 ORDER BY created_at`,
      [o.id],
    ),
    query<{ carrier: string; service: string; tracking_ref: string; dispatched_at: Date; delivered_at: Date | null }>(
      `SELECT carrier, service, tracking_ref, dispatched_at, delivered_at FROM shipment WHERE order_id = $1 ORDER BY dispatched_at`,
      [o.id],
    ),
    query<{ sku: string; quantity: number; reason: string; refund_pence: number; received_at: Date }>(
      `SELECT ol.sku, r.quantity, r.reason, r.refund_pence, r.received_at
         FROM order_return r JOIN order_line ol ON ol.id = r.order_line_id WHERE r.order_id = $1 ORDER BY r.received_at`,
      [o.id],
    ),
    query<{ event_type: string; created_at: Date; relayed_at: Date | null }>(
      `SELECT event_type, created_at, relayed_at FROM event_outbox WHERE aggregate_type = 'order' AND aggregate_id = $1 ORDER BY id`,
      [o.order_number],
    ),
    listAudit({ entity: "order", entityId: o.order_number, limit: 20 }),
  ]);
  return {
    orderNumber: o.order_number,
    status: o.status,
    placedAt: o.placed_at.toISOString(),
    channel: o.channel,
    totals: { subtotal: o.subtotal_pence, discount: o.discount_pence, delivery: o.delivery_pence, total: o.total_pence, vat: o.vat_pence },
    discountCode: o.code,
    utm: { source: o.utm_source, medium: o.utm_medium, campaign: o.utm_campaign },
    shipTo: o.ship_to,
    customer: {
      ref: o.customer_ref, name: o.customer, email: o.email, phone: o.phone_e164,
      since: o.customer_since.toISOString(), orders: Number(o.customer_orders),
    },
    lines: lines.map((l) => ({ sku: l.sku, name: l.product_name, qty: l.quantity, unitPrice: l.unit_price_pence, lineTotal: l.line_total_pence, returned: l.returned_qty })),
    payments: payments.map((p) => ({
      provider: p.provider, ref: p.provider_ref, status: p.status, amount: p.amount_pence, refunded: p.refunded_pence, at: p.created_at.toISOString(),
    })),
    shipments: shipments.map((s) => ({
      carrier: s.carrier, service: s.service, trackingRef: s.tracking_ref, dispatchedAt: s.dispatched_at.toISOString(), deliveredAt: s.delivered_at?.toISOString() ?? null,
    })),
    returns: returns.map((r) => ({ sku: r.sku, qty: r.quantity, reason: r.reason, refund: r.refund_pence, receivedAt: r.received_at.toISOString() })),
    events: events.map((e) => ({ type: e.event_type, at: e.created_at.toISOString(), relayedAt: e.relayed_at?.toISOString() ?? null })),
    audit: auditRows,
    canDispatch: o.status === "paid",
  };
}

export const CARRIERS = ["Royal Mail", "DPD", "Evri", "DHL"] as const;
export type DispatchInput = { carrier: (typeof CARRIERS)[number]; service: "standard" | "next_day" | "click_collect"; trackingRef: string };

/**
 * Marks a paid order dispatched: a shipment row, the status change, an
 * order.dispatched outbox event and the audit row, in one transaction.
 */
export async function dispatchOrder(actor: Actor, orderNumber: string, input: DispatchInput): Promise<OrderDetail> {
  await tx(async (c) => {
    const [o] = (
      await c.query<{ id: string; status: string; customer_ref: string }>(
        `SELECT o.id, o.status, cu.customer_ref FROM orders o JOIN customer cu ON cu.id = o.customer_id WHERE o.order_number = $1 FOR UPDATE OF o`,
        [orderNumber],
      )
    ).rows;
    if (!o) throw new ApiError(404, "Order not found");
    if (o.status !== "paid") throw new ApiError(409, `Only paid orders can be dispatched; this one is ${o.status.replace(/_/g, " ")}`);
    const shipment = { carrier: input.carrier, service: input.service, trackingRef: input.trackingRef };
    await c.query(
      `INSERT INTO shipment (order_id, carrier, service, tracking_ref, dispatched_at) VALUES ($1, $2, $3, $4, now())`,
      [o.id, input.carrier, input.service, input.trackingRef],
    );
    await c.query(`UPDATE orders SET status = 'dispatched' WHERE id = $1`, [o.id]);
    await c.query(
      `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload) VALUES ('order', $1, 'order.dispatched', $2)`,
      [orderNumber, JSON.stringify({ order_number: orderNumber, customer_ref: o.customer_ref, carrier: input.carrier, service: input.service, tracking_ref: input.trackingRef })],
    );
    await audit(c, actor, "order.dispatch", "order", orderNumber, { status: o.status }, { status: "dispatched", shipment });
  });
  await relaySoon();
  return (await getOrderDetail(orderNumber))!;
}

// ---------- Audit ----------

export type AuditRow = { at: string; actor: string; action: string; entity: string; entityId: string; before: unknown; after: unknown };

export async function listAudit(opts: { entity?: string; entityId?: string; limit?: number } = {}): Promise<AuditRow[]> {
  const rows = await query<{ at: Date; actor_sub: string; actor_email: string | null; action: string; entity: string; entity_id: string; before: unknown; after: unknown }>(
    `SELECT at, actor_sub, actor_email, action, entity, entity_id, before, after FROM admin_audit
      WHERE ($1::text IS NULL OR entity = $1) AND ($2::text IS NULL OR entity_id = $2)
      ORDER BY at DESC, id DESC LIMIT $3`,
    [opts.entity ?? null, opts.entityId ?? null, Math.min(opts.limit ?? 100, 200)],
  );
  return rows.map((r) => ({
    at: r.at.toISOString(), actor: r.actor_email ?? r.actor_sub, action: r.action, entity: r.entity, entityId: r.entity_id, before: r.before, after: r.after,
  }));
}
