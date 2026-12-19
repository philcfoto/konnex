-- 0009_analytics: product analytics inside PostgreSQL. product_event holds
-- the same GA4-style events the storefront pushes to its dataLayer (sent
-- server-side, so ad blockers do not skew them). Views in the analytics
-- schema answer product questions in plain SQL; no warehouse needed at
-- demo scale. Next step if it outgrows this: nightly export to S3 + Athena.
SET search_path = konnex, public;

CREATE TABLE product_event (
  id           bigint GENERATED ALWAYS AS IDENTITY,
  occurred_at  timestamptz NOT NULL,
  event_name   text NOT NULL CHECK (event_name IN ('view_item_list', 'select_item', 'view_item', 'add_to_cart', 'remove_from_cart', 'begin_checkout', 'purchase')),
  session_id   uuid NOT NULL,
  customer_id  bigint REFERENCES customer(id) ON DELETE SET NULL,
  product_id   bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  variant_id   bigint REFERENCES variant(id) ON DELETE SET NULL,
  channel      text NOT NULL DEFAULT 'web',
  device       text CHECK (device IN ('mobile', 'tablet', 'desktop')),
  utm_source   text,
  list_name    text,                      -- search results, category, recommendations
  order_id     bigint REFERENCES orders(id) ON DELETE SET NULL,
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);
-- Yearly partitions; dropping an old year is instant, which keeps storage small.
CREATE TABLE product_event_2025 PARTITION OF product_event FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE product_event_2026 PARTITION OF product_event FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE TABLE product_event_2027 PARTITION OF product_event FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');
CREATE INDEX product_event_product_idx ON product_event (product_id, event_name, occurred_at);
CREATE INDEX product_event_session_idx ON product_event (session_id);

CREATE SCHEMA IF NOT EXISTS analytics;
GRANT USAGE ON SCHEMA analytics TO konnex_reporting, konnex_app;

-- Units, revenue, returns and margin proxy per product, all time.
CREATE VIEW analytics.product_sales AS
SELECT p.id AS product_id, p.name AS product, b.name AS brand, c.name AS category,
       count(DISTINCT o.id)                              AS orders,
       coalesce(sum(ol.quantity), 0)::int                AS units_sold,
       coalesce(sum(ol.returned_qty), 0)::int            AS units_returned,
       round(100.0 * coalesce(sum(ol.returned_qty), 0) / nullif(sum(ol.quantity), 0), 1) AS return_rate_pct,
       coalesce(sum(ol.line_total_pence), 0)::bigint     AS gross_revenue_pence
FROM konnex.product p
JOIN konnex.brand b ON b.id = p.brand_id
JOIN konnex.product_category pc ON pc.product_id = p.id AND pc.is_primary
JOIN konnex.category c ON c.id = pc.category_id
LEFT JOIN konnex.variant v ON v.product_id = p.id
LEFT JOIN konnex.order_line ol ON ol.variant_id = v.id
LEFT JOIN konnex.orders o ON o.id = ol.order_id AND o.status <> 'cancelled'
GROUP BY p.id, p.name, b.name, c.name;

-- View -> basket -> purchase funnel per product, by distinct session.
CREATE VIEW analytics.product_funnel AS
SELECT p.id AS product_id, p.name AS product,
       count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'view_item')   AS view_sessions,
       count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'add_to_cart') AS basket_sessions,
       count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'purchase')    AS purchase_sessions,
       round(100.0 * count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'add_to_cart')
             / nullif(count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'view_item'), 0), 1) AS view_to_basket_pct,
       round(100.0 * count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'purchase')
             / nullif(count(DISTINCT e.session_id) FILTER (WHERE e.event_name = 'view_item'), 0), 1) AS view_to_purchase_pct
FROM konnex.product p
LEFT JOIN konnex.product_event e ON e.product_id = p.id
GROUP BY p.id, p.name;

-- Stock health: units sold in the last 90 days, stock on hand and days of cover.
CREATE VIEW analytics.stock_cover AS
WITH sold AS (
  SELECT ol.variant_id, sum(ol.quantity) AS units_90d
  FROM konnex.order_line ol JOIN konnex.orders o ON o.id = ol.order_id
  WHERE o.status <> 'cancelled' AND o.placed_at > now() - interval '90 days'
  GROUP BY ol.variant_id
)
SELECT v.sku, p.name AS product, v.colour, v.size,
       coalesce(a.available, 0)              AS available,
       coalesce(s.units_90d, 0)::int         AS units_90d,
       CASE WHEN coalesce(s.units_90d, 0) = 0 THEN NULL
            ELSE round(coalesce(a.available, 0) / (s.units_90d / 90.0)) END AS days_of_cover,
       round(100.0 * coalesce(s.units_90d, 0) / nullif(coalesce(s.units_90d, 0) + coalesce(a.available, 0), 0), 1) AS sell_through_90d_pct
FROM konnex.variant v
JOIN konnex.product p ON p.id = v.product_id
LEFT JOIN konnex.available_stock a ON a.variant_id = v.id
LEFT JOIN sold s ON s.variant_id = v.id;

-- Which sizes come back most: feeds size guides and buying.
CREATE VIEW analytics.returns_by_size AS
SELECT c.name AS category, v.size,
       sum(ol.quantity)::int AS units_sold, sum(ol.returned_qty)::int AS units_returned,
       round(100.0 * sum(ol.returned_qty) / nullif(sum(ol.quantity), 0), 1) AS return_rate_pct
FROM konnex.order_line ol
JOIN konnex.variant v ON v.id = ol.variant_id
JOIN konnex.product_category pc ON pc.product_id = v.product_id AND pc.is_primary
JOIN konnex.category c ON c.id = pc.category_id
GROUP BY c.name, v.size;

-- Monthly revenue by channel, net of refunds.
CREATE VIEW analytics.revenue_by_channel_month AS
SELECT date_trunc('month', o.placed_at)::date AS month, ch.code AS channel,
       count(*) AS orders,
       sum(o.total_pence)::bigint AS revenue_pence,
       sum(coalesce(p.refunded_pence, 0))::bigint AS refunds_pence
FROM konnex.orders o
JOIN konnex.channel ch ON ch.id = o.channel_id
LEFT JOIN konnex.payment p ON p.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY 1, 2;

-- Campaign attribution: orders linked to a send, and revenue per send.
CREATE VIEW analytics.campaign_performance AS
SELECT cp.code, cp.name, cp.channel, cp.kind,
       count(DISTINCT cs.id)                                  AS sends,
       count(DISTINCT cs.id) FILTER (WHERE cs.opened_at IS NOT NULL)  AS opens,
       count(DISTINCT cs.id) FILTER (WHERE cs.clicked_at IS NOT NULL) AS clicks,
       count(DISTINCT o.id)                                   AS orders,
       coalesce(sum(o.total_pence), 0)::bigint                AS revenue_pence
FROM konnex.campaign cp
LEFT JOIN konnex.campaign_send cs ON cs.campaign_id = cp.id
LEFT JOIN konnex.orders o ON o.campaign_send_id = cs.id AND o.status <> 'cancelled'
GROUP BY cp.id, cp.code, cp.name, cp.channel, cp.kind;

-- Segment sizes and value, for the admin console and Salesforce dashboards.
CREATE VIEW analytics.segment_summary AS
SELECT m.rfm_segment, count(*) AS customers,
       sum(m.total_spend_pence)::bigint AS lifetime_spend_pence,
       round(avg(m.total_spend_pence))::bigint AS avg_spend_pence,
       round(avg(m.order_count), 2) AS avg_orders
FROM konnex.customer_metrics m
GROUP BY m.rfm_segment;

GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO konnex_reporting;
