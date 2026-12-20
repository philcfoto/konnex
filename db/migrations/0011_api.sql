-- 0011_api: what the phase 3 API needs on top of the phase 2 storefront.
--
-- Order numbers are sequential, so knowing one must not be enough to read an
-- order or pay for it now that the API is public. Each order gets a random
-- view_token, returned once at checkout and kept in the shopper's cookie;
-- signed-in customers read their orders through Cognito instead.
SET search_path = konnex, public;

ALTER TABLE orders ADD COLUMN view_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX orders_view_token_idx ON orders(view_token);

-- The relay reads unrelayed rows oldest first; event_outbox_pending_idx
-- (0006) already covers it. The API's database login is created by the
-- migration Lambda in AWS (IAM authentication, role konnex_api), not here,
-- because rds_iam exists only on RDS.
