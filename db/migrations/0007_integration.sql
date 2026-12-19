-- 0007_integration: ID mapping to other systems of record, and drift found
-- by the nightly reconcile job.
SET search_path = konnex, public;

CREATE TABLE external_ref (
  customer_id   bigint NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  system        text NOT NULL CHECK (system IN ('salesforce', 'klaviyo', 'stripe', 'ebay', 'tiktok_shop')),
  external_id   text NOT NULL,
  synced_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, system),
  UNIQUE (system, external_id)
);

CREATE TABLE integration_issue (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  system        text NOT NULL,
  entity        text NOT NULL,
  entity_id     text NOT NULL,
  problem       text NOT NULL CHECK (problem IN ('missing_remote', 'missing_local', 'field_mismatch', 'sync_failed')),
  detail        jsonb,
  found_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at   timestamptz
);
CREATE INDEX integration_issue_open_idx ON integration_issue(system, found_at) WHERE resolved_at IS NULL;
