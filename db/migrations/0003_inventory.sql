-- 0003_inventory: one stock pool per warehouse, every change logged.
SET search_path = konnex, public;

CREATE TABLE warehouse (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code      text NOT NULL UNIQUE,
  name      text NOT NULL,
  postcode  text NOT NULL
);

CREATE TABLE stock_level (
  variant_id    bigint NOT NULL REFERENCES variant(id) ON DELETE CASCADE,
  warehouse_id  bigint NOT NULL REFERENCES warehouse(id),
  on_hand       int NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved      int NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (variant_id, warehouse_id),
  CHECK (reserved <= on_hand)
);
CREATE TRIGGER stock_level_touch BEFORE UPDATE ON stock_level
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Append-only ledger. on_hand always equals the sum of quantity per
-- variant and warehouse; db/checks.sql proves it.
CREATE TABLE stock_movement (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id    bigint NOT NULL REFERENCES variant(id) ON DELETE CASCADE,
  warehouse_id  bigint NOT NULL REFERENCES warehouse(id),
  quantity      int NOT NULL CHECK (quantity <> 0),       -- + in, - out
  reason        text NOT NULL CHECK (reason IN ('receipt', 'sale', 'return', 'adjustment', 'channel_sale')),
  reference     text,                                      -- order number, PO, etc.
  occurred_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movement_variant_idx ON stock_movement(variant_id, occurred_at);

-- Sellable stock = on hand minus reserved.
CREATE VIEW available_stock AS
  SELECT variant_id, sum(on_hand - reserved)::int AS available
  FROM stock_level GROUP BY variant_id;
