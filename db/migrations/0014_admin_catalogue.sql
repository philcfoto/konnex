-- 0014_admin_catalogue: admin console step 2, catalogue and stock editing.
-- Grants for konnex_admin_app (0013_admin.sql), column by column, for the
-- actions in services/api/src/domain/admin-catalogue.ts and nothing more.
SET search_path = konnex, public;

-- Edit a product's copy, publish or archive it, flag it as new. Slug, brand,
-- rating and reviews stay as they are (the slug is the storefront URL).
GRANT UPDATE (name, tagline, description, status, is_new) ON product TO konnex_admin_app;

-- Change a variant's price: close the open price row and insert the next one,
-- so price history is kept (price_one_open allows one open row per variant).
GRANT UPDATE (valid_to) ON price TO konnex_admin_app;
GRANT INSERT ON price TO konnex_admin_app;

-- Adjust stock: every change is a stock_movement row, applied to on_hand.
-- Reserved stock belongs to checkout and is never touched here.
GRANT INSERT ON stock_movement TO konnex_admin_app;
GRANT INSERT (variant_id, warehouse_id, on_hand), UPDATE (on_hand) ON stock_level TO konnex_admin_app;

CREATE INDEX IF NOT EXISTS stock_movement_recent_idx ON stock_movement(occurred_at DESC);
