-- 0010_signup: marketing sign-ups from the storefront (welcome pop-up and
-- hero form) that arrive before the person is a customer. A sign-up holds
-- the welcome code until checkout links it to a customer record; email
-- double opt-in happens in Klaviyo, SMS numbers are proved with Twilio Verify.
SET search_path = konnex, public;

CREATE TABLE signup (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signup_ref        uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  channel           text NOT NULL CHECK (channel IN ('email', 'sms')),
  email             citext,
  phone_e164        text CHECK (phone_e164 ~ '^\+44[0-9]{9,10}$'),
  source            text NOT NULL CHECK (source IN ('welcome_popup', 'hero_form')),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
  provider          text NOT NULL CHECK (provider IN ('klaviyo', 'twilio', 'stub')),
  -- Stub mode only: a hash of the one-time code (Twilio Verify keeps its own).
  otp_hash          text,
  otp_expires_at    timestamptz,
  otp_attempts      int NOT NULL DEFAULT 0 CHECK (otp_attempts >= 0),
  discount_code_id  bigint UNIQUE REFERENCES discount_code(id),
  customer_id       bigint REFERENCES customer(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  confirmed_at      timestamptz,
  CHECK ((channel = 'email' AND email IS NOT NULL) OR (channel = 'sms' AND phone_e164 IS NOT NULL)),
  CHECK (status = 'pending' OR confirmed_at IS NOT NULL)
);
-- One welcome offer per address and per number.
CREATE UNIQUE INDEX signup_email_once ON signup(email) WHERE channel = 'email';
CREATE UNIQUE INDEX signup_phone_once ON signup(phone_e164) WHERE channel = 'sms';
CREATE INDEX signup_customer_idx ON signup(customer_id);
