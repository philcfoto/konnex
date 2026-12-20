-- 0008_crm_functions: RFM scoring and segments, computed in SQL so the
-- admin console, Klaviyo lists and Salesforce fields all read one answer.
SET search_path = konnex, public;

INSERT INTO segment (code, name, description, is_rfm) VALUES
  ('champions',       'Champions',       'Bought recently and often; top spenders',                 true),
  ('loyal',           'Loyal',           'Buy often, though not in the last month or so',          true),
  ('promising',       'Promising',       'Bought recently but not often yet',                      true),
  ('new',             'New',             'First order in the last 90 days',                        true),
  ('needs_attention', 'Needs attention', 'Average recency and frequency; drifting',                true),
  ('at_risk',         'At risk',         'Used to buy often but nothing for 6 months or more',     true),
  ('lapsed',          'Lapsed',          'No order for over a year',                               true),
  ('prospect',        'Prospect',        'Signed up but never ordered',                            true);

-- Scores (1 to 5, 5 = best):
--   R by days since last order: <=30, <=90, <=180, <=365, older
--   F by order count: 1, 2, 3, 4-5, 6+
--   M by quintile of lifetime spend among buyers
-- Fixed thresholds for R and F keep the scores explainable in a demo.
CREATE OR REPLACE FUNCTION refresh_customer_metrics(as_of timestamptz DEFAULT now())
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  n int;
BEGIN
  DELETE FROM customer_metrics;

  WITH buys AS (
    SELECT o.customer_id,
           count(*)                         AS order_count,
           sum(o.total_pence - coalesce(r.refund, 0)) AS spend,
           min(o.placed_at)                 AS first_at,
           max(o.placed_at)                 AS last_at
    FROM orders o
    LEFT JOIN (SELECT order_id, sum(refund_pence) AS refund FROM order_return GROUP BY order_id) r
           ON r.order_id = o.id
    WHERE o.status <> 'cancelled' AND o.placed_at <= as_of
    GROUP BY o.customer_id
  ),
  scored AS (
    SELECT b.*,
           (extract(epoch FROM as_of - b.last_at) / 86400)::int AS recency,
           ntile(5) OVER (ORDER BY b.spend, b.customer_id)      AS m
    FROM buys b
  ),
  fav AS (
    SELECT DISTINCT ON (o.customer_id) o.customer_id, pc.category_id
    FROM orders o
    JOIN order_line ol ON ol.order_id = o.id
    JOIN variant v ON v.id = ol.variant_id
    JOIN product_category pc ON pc.product_id = v.product_id AND pc.is_primary
    WHERE o.status <> 'cancelled' AND o.placed_at <= as_of
    GROUP BY o.customer_id, pc.category_id
    ORDER BY o.customer_id, sum(ol.quantity) DESC, pc.category_id
  )
  INSERT INTO customer_metrics
    (customer_id, order_count, total_spend_pence, avg_order_pence, first_order_at, last_order_at,
     recency_days, r_score, f_score, m_score, rfm_segment, preferred_category_id, refreshed_at)
  SELECT c.id,
         coalesce(s.order_count, 0),
         coalesce(s.spend, 0),
         CASE WHEN s.order_count > 0 THEN (s.spend / s.order_count)::int END,
         s.first_at, s.last_at, s.recency,
         CASE WHEN s.customer_id IS NULL THEN NULL
              WHEN s.recency <= 30 THEN 5 WHEN s.recency <= 90 THEN 4
              WHEN s.recency <= 180 THEN 3 WHEN s.recency <= 365 THEN 2 ELSE 1 END,
         CASE WHEN s.customer_id IS NULL THEN NULL
              WHEN s.order_count >= 6 THEN 5 WHEN s.order_count >= 4 THEN 4
              ELSE s.order_count END,
         s.m,
         'prospect', f.category_id, as_of
  FROM customer c
  LEFT JOIN scored s ON s.customer_id = c.id
  LEFT JOIN fav f ON f.customer_id = c.id
  WHERE c.deleted_at IS NULL AND c.created_at <= as_of;

  -- Segment rules, first match wins.
  UPDATE customer_metrics SET rfm_segment = CASE
      WHEN order_count = 0                               THEN 'prospect'
      WHEN recency_days > 365                            THEN 'lapsed'
      WHEN order_count = 1 AND first_order_at > as_of - interval '90 days' THEN 'new'
      WHEN r_score >= 4 AND f_score >= 4                 THEN 'champions'
      WHEN r_score <= 2 AND f_score >= 3                 THEN 'at_risk'
      WHEN f_score >= 4                                  THEN 'loyal'
      WHEN r_score >= 4                                  THEN 'promising'
      ELSE 'needs_attention' END;

  DELETE FROM customer_segment cs USING segment s
   WHERE cs.segment_id = s.id AND s.is_rfm;
  INSERT INTO customer_segment (customer_id, segment_id, added_at)
  SELECT m.customer_id, s.id, as_of
  FROM customer_metrics m JOIN segment s ON s.code = m.rfm_segment;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
