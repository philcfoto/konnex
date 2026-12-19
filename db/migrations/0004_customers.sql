-- 0004_customers: customers, addresses, consent history and CRM fields.
SET search_path = konnex, public;

CREATE TABLE customer (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Stable public ID shared with every other system (Salesforce External ID,
  -- Klaviyo external_id, Stripe metadata). Never reused.
  customer_ref  uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  cognito_sub   uuid UNIQUE,                 -- null until they create a login
  email         citext NOT NULL,
  first_name    text NOT NULL,
  last_name     text NOT NULL,
  phone_e164    text CHECK (phone_e164 ~ '^\+44[0-9]{9,10}$'),
  date_of_birth date,
  source        text NOT NULL CHECK (source IN ('checkout', 'account', 'newsletter', 'welcome_popup', 'ebay', 'tiktok_shop', 'partner', 'import')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz                  -- soft delete for GDPR erasure
);
-- Email is unique among live customers only, so an erased customer can sign up again.
CREATE UNIQUE INDEX customer_email_live ON customer(email) WHERE deleted_at IS NULL;
CREATE INDEX customer_name_trgm_idx ON customer USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
CREATE TRIGGER customer_touch BEFORE UPDATE ON customer
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE address (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  line1        text NOT NULL,
  line2        text,
  town         text NOT NULL,
  county       text,
  postcode     text NOT NULL CHECK (postcode ~ '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$'),
  country      char(2) NOT NULL DEFAULT 'GB',
  is_default   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX address_customer_idx ON address(customer_id);
CREATE UNIQUE INDEX address_one_default ON address(customer_id) WHERE is_default;

-- Consent is a history, never overwritten: the latest row per customer and
-- channel wins. That gives an audit trail for PECR and UK GDPR.
CREATE TABLE consent (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  channel      text NOT NULL CHECK (channel IN ('email', 'sms')),
  granted      boolean NOT NULL,
  source       text NOT NULL CHECK (source IN ('checkout', 'account', 'welcome_popup', 'hero_form', 'klaviyo_unsubscribe', 'twilio_stop', 'salesforce', 'admin', 'import')),
  captured_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_customer_idx ON consent(customer_id, channel, captured_at DESC);

CREATE VIEW current_consent AS
  SELECT DISTINCT ON (customer_id, channel) customer_id, channel, granted, source, captured_at
  FROM consent
  ORDER BY customer_id, channel, captured_at DESC, id DESC;

CREATE TABLE segment (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code         text NOT NULL UNIQUE,
  name         text NOT NULL,
  description  text NOT NULL,
  is_rfm       boolean NOT NULL DEFAULT false    -- maintained by refresh_customer_metrics()
);

CREATE TABLE customer_segment (
  customer_id  bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  segment_id   bigint NOT NULL REFERENCES segment(id) ON DELETE CASCADE,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, segment_id)
);
CREATE INDEX customer_segment_seg_idx ON customer_segment(segment_id);

CREATE TABLE crm_note (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  author       text NOT NULL,
  body         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_note_customer_idx ON crm_note(customer_id);

-- Derived, rebuilt by refresh_customer_metrics(). Synced to Salesforce and
-- Klaviyo as summary fields.
CREATE TABLE customer_metrics (
  customer_id            bigint PRIMARY KEY REFERENCES customer(id) ON DELETE CASCADE,
  order_count            int NOT NULL,
  total_spend_pence      bigint NOT NULL,
  avg_order_pence        int,
  first_order_at         timestamptz,
  last_order_at          timestamptz,
  recency_days           int,
  r_score                smallint CHECK (r_score BETWEEN 1 AND 5),
  f_score                smallint CHECK (f_score BETWEEN 1 AND 5),
  m_score                smallint CHECK (m_score BETWEEN 1 AND 5),
  rfm_segment            text NOT NULL,
  preferred_category_id  bigint REFERENCES category(id),
  refreshed_at           timestamptz NOT NULL
);
CREATE INDEX customer_metrics_segment_idx ON customer_metrics(rfm_segment);
