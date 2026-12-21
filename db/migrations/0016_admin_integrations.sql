-- 0016_admin_integrations: admin console step 4 (ADR 0011). The
-- integrations screen lists integration_issue, lets ops dismiss an issue
-- once handled, and asks for a reconcile or backfill on demand. Each run,
-- nightly or on demand, records its outcome in integration_run.
SET search_path = konnex, public;

CREATE TABLE integration_run (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('reconcile', 'backfill')),
  system        text CHECK (system IN ('salesforce', 'klaviyo')),
  trigger       text NOT NULL CHECK (trigger IN ('schedule', 'admin')),
  requested_by  text,
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz NOT NULL DEFAULT now(),
  ok            boolean NOT NULL,
  result        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX integration_run_recent_idx ON integration_run(finished_at DESC);

-- Dismiss an issue a person has dealt with (retries resolve their own).
GRANT UPDATE (resolved_at) ON integration_issue TO konnex_admin_app;
