-- 0012_crm_sync: what phase 4 (Klaviyo, Twilio, Salesforce) needs.
--
-- PostgreSQL stays the hub and owns customer_ref. Salesforce and Klaviyo
-- keep copies keyed on it; external_ref (0007) maps their own record ids
-- back, so a change made in Salesforce (which only knows its Contact id)
-- can find the customer here.
SET search_path = konnex, public;

-- Cases are owned by Salesforce. A copy lands here from Change Data
-- Capture so the website and the ops console can show a case count
-- without calling Salesforce.
CREATE TABLE crm_case (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  salesforce_id  text NOT NULL UNIQUE CHECK (salesforce_id ~ '^500[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$'),
  customer_id    bigint REFERENCES customer(id) ON DELETE CASCADE,
  case_number    text,
  subject        text,
  status         text,
  is_closed      boolean NOT NULL DEFAULT false,
  opened_at      timestamptz,
  closed_at      timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_case_customer_idx ON crm_case(customer_id) WHERE NOT is_closed;

-- The welcome SMS reminder (day 5, code unused) goes once per sign-up.
ALTER TABLE signup ADD COLUMN reminder_sent_at timestamptz;
CREATE INDEX signup_reminder_due_idx ON signup(confirmed_at)
  WHERE channel = 'sms' AND status = 'confirmed' AND reminder_sent_at IS NULL;

-- Reconcile and the sync worker resolve issues they have fixed.
CREATE INDEX integration_issue_entity_idx ON integration_issue(system, entity_id) WHERE resolved_at IS NULL;
