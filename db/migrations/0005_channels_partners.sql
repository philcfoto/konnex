-- 0005_channels_partners: sales channels share one stock pool; partners
-- reach the catalogue through the partner API.
SET search_path = konnex, public;

CREATE TABLE channel (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                text NOT NULL UNIQUE CHECK (code IN ('web', 'ebay', 'tiktok_shop', 'meta_catalogue', 'partner_api')),
  name                text NOT NULL,
  takes_orders        boolean NOT NULL,          -- Meta catalogue sends shoppers to web checkout
  commission_bp       int NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),
  is_active           boolean NOT NULL DEFAULT true
);

-- Which products are listed where, and the marketplace's own ID for them.
CREATE TABLE channel_listing (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id    bigint NOT NULL REFERENCES channel(id),
  product_id    bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  external_id   text,                              -- eBay item ID, TikTok product ID
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'paused', 'error')),
  last_synced_at timestamptz,
  UNIQUE (channel_id, product_id)
);

-- Safety buffer held back per channel so marketplaces never oversell.
CREATE TABLE channel_stock_buffer (
  channel_id  bigint PRIMARY KEY REFERENCES channel(id),
  buffer_units int NOT NULL DEFAULT 0 CHECK (buffer_units >= 0)
);

CREATE TABLE partner (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name           text NOT NULL UNIQUE,
  kind           text NOT NULL CHECK (kind IN ('affiliate', 'retailer', 'club')),
  contact_email  citext NOT NULL,
  commission_bp  int NOT NULL CHECK (commission_bp BETWEEN 0 AND 5000),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Only a SHA-256 hash of each key is stored; the key is shown once.
CREATE TABLE partner_api_key (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  bigint NOT NULL REFERENCES partner(id) ON DELETE CASCADE,
  key_prefix  text NOT NULL,                 -- first 8 chars, for support
  key_hash    bytea NOT NULL UNIQUE,
  usage_plan  text NOT NULL DEFAULT 'standard' CHECK (usage_plan IN ('standard', 'premium')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

CREATE TABLE affiliate_link (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  bigint NOT NULL REFERENCES partner(id) ON DELETE CASCADE,
  code        text NOT NULL UNIQUE,
  product_id  bigint REFERENCES product(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
