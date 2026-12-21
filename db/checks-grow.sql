-- Data checks for the 5,000-product range: run after seed/out/grow.sql.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/checks-grow.sql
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

SELECT pg_temp.expect('5,000 products and 44,820 SKUs',
  abs((SELECT count(*) FROM product) - 5000) + abs((SELECT count(*) FROM variant) - 44820));
SELECT pg_temp.expect('the range was added once', abs((SELECT count(*) FROM event_outbox WHERE aggregate_id = 'range') - 1));
SELECT pg_temp.expect('the original 836 SKUs are still there',
  abs((SELECT count(*) FROM variant WHERE product_id <= 100) - 836));
SELECT pg_temp.expect('every variant has exactly one open price',
  (SELECT count(*) FROM variant v WHERE (SELECT count(*) FROM price p WHERE p.variant_id = v.id AND p.valid_to IS NULL) <> 1));
SELECT pg_temp.expect('stock on hand equals the movement ledger',
  (SELECT count(*) FROM stock_level s
     LEFT JOIN (SELECT variant_id, warehouse_id, sum(quantity) AS n FROM stock_movement GROUP BY 1, 2) m USING (variant_id, warehouse_id)
    WHERE s.on_hand <> coalesce(m.n, 0)));
SELECT pg_temp.expect('every product sits in one category at the end of a branch',
  (SELECT count(*) FROM product p
    WHERE (SELECT count(*) FROM product_category pc WHERE pc.product_id = p.id AND pc.is_primary
            AND NOT EXISTS (SELECT 1 FROM category k WHERE k.parent_id = pc.category_id)) <> 1));
SELECT pg_temp.expect('every category has products somewhere below it',
  (WITH RECURSIVE up AS (
     SELECT DISTINCT category_id AS id FROM product_category
     UNION SELECT c.parent_id FROM category c JOIN up ON up.id = c.id WHERE c.parent_id IS NOT NULL)
   SELECT count(*) FROM category WHERE id NOT IN (SELECT id FROM up)));
SELECT pg_temp.expect('every colour belongs to a colour family', (SELECT count(*) FROM variant WHERE colour_family IS NULL));
