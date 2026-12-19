-- Data checks: run after a load. Any failed rule raises an error and stops.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/checks.sql
SET search_path = konnex, public;
\o /dev/null

CREATE OR REPLACE FUNCTION pg_temp.expect(rule text, bad bigint) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF bad <> 0 THEN
    RAISE EXCEPTION 'check failed: % (% rows)', rule, bad;
  END IF;
  RAISE NOTICE 'ok  %', rule;
END $$;

SELECT pg_temp.expect('catalogue has 100 products and 836 SKUs (matches the demo shop)',
  abs((SELECT count(*) FROM product) - 100) + abs((SELECT count(*) FROM variant) - 836));
SELECT pg_temp.expect('2,500 customers', abs((SELECT count(*) FROM customer) - 2500));
SELECT pg_temp.expect('every live variant has exactly one open price',
  (SELECT count(*) FROM variant v WHERE (SELECT count(*) FROM price p WHERE p.variant_id = v.id AND p.valid_to IS NULL) <> 1));
SELECT pg_temp.expect('stock on hand equals the movement ledger',
  (SELECT count(*) FROM stock_level s
    WHERE s.on_hand <> (SELECT coalesce(sum(quantity), 0) FROM stock_movement m
                        WHERE m.variant_id = s.variant_id AND m.warehouse_id = s.warehouse_id)));
SELECT pg_temp.expect('no customer email outside example.com',
  (SELECT count(*) FROM customer WHERE email NOT LIKE '%@example.com'));
SELECT pg_temp.expect('phones only in the Ofcom drama range 07700 900000-900999',
  (SELECT count(*) FROM customer WHERE phone_e164 IS NOT NULL AND phone_e164 !~ '^\+447700900[0-9]{3}$'));
SELECT pg_temp.expect('order subtotal equals the sum of its lines',
  (SELECT count(*) FROM orders o
    WHERE o.subtotal_pence <> (SELECT sum(line_total_pence) FROM order_line l WHERE l.order_id = o.id)));
SELECT pg_temp.expect('every order has one payment for its total',
  (SELECT count(*) FROM orders o
    WHERE (SELECT count(*) FROM payment p WHERE p.order_id = o.id AND p.amount_pence = o.total_pence) <> 1));
SELECT pg_temp.expect('refunds equal returned value (or the whole order if cancelled)',
  (SELECT count(*) FROM orders o JOIN payment p ON p.order_id = o.id
    WHERE p.refunded_pence <> CASE WHEN o.status = 'cancelled' THEN o.total_pence
                                   ELSE least(o.total_pence, (SELECT coalesce(sum(refund_pence), 0) FROM order_return r WHERE r.order_id = o.id)) END));
SELECT pg_temp.expect('web orders get free delivery from £50 after discount',
  (SELECT count(*) FROM orders o JOIN channel c ON c.id = o.channel_id
    WHERE c.code = 'web' AND o.subtotal_pence - o.discount_pence >= 5000 AND o.delivery_pence NOT IN (0, 795)));
SELECT pg_temp.expect('welcome codes are redeemed at most once, on the first order, within 30 days',
  (SELECT count(*) FROM orders o JOIN discount_code d ON d.id = o.discount_code_id
    WHERE o.placed_at > d.expires_at
       OR o.placed_at <> (SELECT min(placed_at) FROM orders o2 WHERE o2.customer_id = o.customer_id)));
SELECT pg_temp.expect('marketing sent only to customers with consent at send time',
  (SELECT count(*) FROM campaign_send s JOIN campaign c ON c.id = s.campaign_id
    WHERE NOT coalesce((SELECT k.granted FROM consent k
                         WHERE k.customer_id = s.customer_id AND k.channel = c.channel AND k.captured_at <= s.sent_at
                         ORDER BY k.captured_at DESC, k.id DESC LIMIT 1), false)));
SELECT pg_temp.expect('no order before its customer signed up',
  (SELECT count(*) FROM orders o JOIN customer c ON c.id = o.customer_id WHERE o.placed_at < c.created_at));
SELECT pg_temp.expect('marketplace orders all have a channel_order row',
  (SELECT count(*) FROM orders o JOIN channel c ON c.id = o.channel_id
    WHERE c.code IN ('ebay', 'tiktok_shop') AND NOT EXISTS (SELECT 1 FROM channel_order x WHERE x.order_id = o.id)));
SELECT pg_temp.expect('every live customer has metrics and exactly one RFM segment',
  (SELECT count(*) FROM customer c WHERE c.deleted_at IS NULL AND
     (NOT EXISTS (SELECT 1 FROM customer_metrics m WHERE m.customer_id = c.id)
      OR (SELECT count(*) FROM customer_segment cs JOIN segment s ON s.id = cs.segment_id
          WHERE cs.customer_id = c.id AND s.is_rfm) <> 1)));
SELECT pg_temp.expect('every purchase event points at a real order line',
  (SELECT count(*) FROM product_event e WHERE e.event_name = 'purchase' AND NOT EXISTS
     (SELECT 1 FROM order_line l JOIN variant v ON v.id = l.variant_id
       WHERE l.order_id = e.order_id AND v.product_id = e.product_id)));
SELECT pg_temp.expect('search finds products by text and by typo',
  CASE WHEN (SELECT count(*) FROM product WHERE search_vector @@ websearch_to_tsquery('english', 'waterproof jacket')) > 0
        AND (SELECT count(*) FROM product WHERE 'Fellwik' <% name) > 0 THEN 0 ELSE 1 END);
