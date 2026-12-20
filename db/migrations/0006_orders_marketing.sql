-- 0006_orders_marketing: baskets, orders, payments, campaigns and the outbox.
SET search_path = konnex, public;

CREATE TABLE campaign (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('email', 'sms')),
  kind        text NOT NULL CHECK (kind IN ('newsletter', 'promotion', 'welcome_flow', 'abandoned_basket', 'win_back')),
  segment_id  bigint REFERENCES segment(id),
  sent_at     timestamptz
);

-- One row per message sent, for attribution. provider_message_id is the
-- Klaviyo or Twilio ID.
CREATE TABLE campaign_send (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id          bigint NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  customer_id          bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  provider_message_id  text,
  sent_at              timestamptz NOT NULL,
  opened_at            timestamptz,
  clicked_at           timestamptz,
  UNIQUE (campaign_id, customer_id),
  CHECK (opened_at IS NULL OR opened_at >= sent_at),
  CHECK (clicked_at IS NULL OR opened_at IS NOT NULL)
);
CREATE INDEX campaign_send_customer_idx ON campaign_send(customer_id);

-- Welcome codes (KONNEX10-XXXX) and campaign vouchers. Single use.
CREATE TABLE discount_code (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code          text NOT NULL UNIQUE,
  kind          text NOT NULL CHECK (kind IN ('welcome', 'win_back', 'promotion')),
  percent_off   int NOT NULL CHECK (percent_off BETWEEN 1 AND 50),
  customer_id   bigint REFERENCES customer(id) ON DELETE CASCADE,
  first_order_only boolean NOT NULL DEFAULT false,
  issued_at     timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  redeemed_at   timestamptz,
  CHECK (expires_at > issued_at),
  CHECK (redeemed_at IS NULL OR redeemed_at >= issued_at)
);
CREATE INDEX discount_code_customer_idx ON discount_code(customer_id);

CREATE TABLE basket (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  basket_ref   uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  customer_id  bigint REFERENCES customer(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'converted', 'abandoned')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX basket_customer_idx ON basket(customer_id);
CREATE TRIGGER basket_touch BEFORE UPDATE ON basket
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE basket_line (
  basket_id   bigint NOT NULL REFERENCES basket(id) ON DELETE CASCADE,
  variant_id  bigint NOT NULL REFERENCES variant(id),
  quantity    int NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (basket_id, variant_id)
);

-- "order" is a reserved word, so the table is orders.
CREATE TABLE orders (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_number      text NOT NULL UNIQUE,              -- KX-100001
  customer_id       bigint NOT NULL REFERENCES customer(id),
  channel_id        bigint NOT NULL REFERENCES channel(id),
  status            text NOT NULL CHECK (status IN ('pending_payment', 'paid', 'dispatched', 'delivered', 'cancelled', 'returned', 'part_returned')),
  placed_at         timestamptz NOT NULL,
  subtotal_pence    int NOT NULL CHECK (subtotal_pence >= 0),
  discount_pence    int NOT NULL DEFAULT 0 CHECK (discount_pence >= 0),
  delivery_pence    int NOT NULL DEFAULT 0 CHECK (delivery_pence >= 0),
  total_pence       int NOT NULL CHECK (total_pence >= 0),
  vat_pence         int NOT NULL CHECK (vat_pence >= 0),
  discount_code_id  bigint UNIQUE REFERENCES discount_code(id),   -- one order per code
  campaign_send_id  bigint REFERENCES campaign_send(id) ON DELETE SET NULL,
  partner_id        bigint REFERENCES partner(id),
  utm_source        text,
  utm_medium        text,
  utm_campaign      text,
  ship_to           jsonb NOT NULL,                   -- address snapshot at time of order
  CHECK (total_pence = subtotal_pence - discount_pence + delivery_pence)
);
CREATE INDEX orders_customer_idx ON orders(customer_id, placed_at DESC);
CREATE INDEX orders_placed_idx ON orders(placed_at);
CREATE INDEX orders_channel_idx ON orders(channel_id);

-- Lines copy name and price at the time of sale.
CREATE TABLE order_line (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id          bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id        bigint NOT NULL REFERENCES variant(id),
  sku               text NOT NULL,
  product_name      text NOT NULL,
  quantity          int NOT NULL CHECK (quantity > 0),
  unit_price_pence  int NOT NULL CHECK (unit_price_pence > 0),
  vat_rate_bp       int NOT NULL,
  line_total_pence  int NOT NULL,
  returned_qty      int NOT NULL DEFAULT 0,
  CHECK (line_total_pence = unit_price_pence * quantity),
  CHECK (returned_qty BETWEEN 0 AND quantity)
);
CREATE INDEX order_line_order_idx ON order_line(order_id);
CREATE INDEX order_line_variant_idx ON order_line(variant_id);

-- Stripe PaymentIntent ID only. Never card data.
CREATE TABLE payment (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id           bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider           text NOT NULL CHECK (provider IN ('stripe', 'ebay', 'tiktok_shop')),
  provider_ref       text NOT NULL UNIQUE,
  status             text NOT NULL CHECK (status IN ('requires_action', 'succeeded', 'failed', 'refunded', 'part_refunded')),
  amount_pence       int NOT NULL CHECK (amount_pence >= 0),
  refunded_pence     int NOT NULL DEFAULT 0 CHECK (refunded_pence >= 0),
  created_at         timestamptz NOT NULL,
  CHECK (refunded_pence <= amount_pence)
);
CREATE INDEX payment_order_idx ON payment(order_id);

CREATE TABLE shipment (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  carrier       text NOT NULL,
  service       text NOT NULL CHECK (service IN ('standard', 'next_day', 'click_collect')),
  tracking_ref  text NOT NULL,
  dispatched_at timestamptz NOT NULL,
  delivered_at  timestamptz,
  CHECK (delivered_at IS NULL OR delivered_at >= dispatched_at)
);
CREATE INDEX shipment_order_idx ON shipment(order_id);

CREATE TABLE order_return (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_line_id bigint NOT NULL REFERENCES order_line(id) ON DELETE CASCADE,
  quantity      int NOT NULL CHECK (quantity > 0),
  reason        text NOT NULL CHECK (reason IN ('too_small', 'too_big', 'not_as_described', 'faulty', 'changed_mind')),
  refund_pence  int NOT NULL CHECK (refund_pence >= 0),
  received_at   timestamptz NOT NULL
);
CREATE INDEX order_return_order_idx ON order_return(order_id);

-- Marketplace orders keep their own ID beside ours.
CREATE TABLE channel_order (
  order_id      bigint PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  channel_id    bigint NOT NULL REFERENCES channel(id),
  external_id   text NOT NULL,
  imported_at   timestamptz NOT NULL,
  fee_pence     int NOT NULL DEFAULT 0 CHECK (fee_pence >= 0),
  UNIQUE (channel_id, external_id)
);

CREATE TABLE commission (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id    bigint NOT NULL REFERENCES partner(id),
  order_id      bigint NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  amount_pence  int NOT NULL CHECK (amount_pence >= 0),
  status        text NOT NULL CHECK (status IN ('pending', 'approved', 'paid', 'void')),
  created_at    timestamptz NOT NULL
);

-- Written in the same transaction as the change it describes; a relay
-- copies new rows to the DynamoDB event table for integration functions.
CREATE TABLE event_outbox (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id        uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  aggregate_type  text NOT NULL,             -- customer, order, consent, stock
  aggregate_id    text NOT NULL,
  event_type      text NOT NULL,             -- order.placed, customer.updated, ...
  payload         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  relayed_at      timestamptz
);
CREATE INDEX event_outbox_pending_idx ON event_outbox(created_at) WHERE relayed_at IS NULL;
