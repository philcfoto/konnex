-- 0013_admin: the back-office console (/admin on the storefront, AdminApi
-- Lambda in the VPC).
--
-- The console logs in as its own database user (konnex_admin, created by the
-- migration Lambda with IAM authentication, like konnex_api). That user is a
-- member of konnex_admin_app, which can read everything konnex_reporting can
-- and write only what the console's actions need. Each new action adds its
-- grants in its own migration, so the role never quietly grows wider than
-- the screens that use it.
SET search_path = konnex, public;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnex_admin_app') THEN
    CREATE ROLE konnex_admin_app NOLOGIN;
  END IF;
END $$;

-- Read: every konnex table and analytics view (konnex_reporting already
-- gets SELECT on new konnex tables by default privileges).
GRANT konnex_reporting TO konnex_admin_app;

-- Who changed what. Written in the same transaction as the change itself,
-- so a change can't happen without its audit row. Append only: the console
-- role may insert and read, never update or delete.
CREATE TABLE admin_audit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  actor_sub    text NOT NULL,                 -- Cognito sub of the admin user
  actor_email  text,
  action       text NOT NULL,                 -- order.dispatch, ...
  entity       text NOT NULL,                 -- order, product, customer, ...
  entity_id    text NOT NULL,
  before       jsonb,
  after        jsonb
);
CREATE INDEX admin_audit_at_idx ON admin_audit(at DESC);
CREATE INDEX admin_audit_entity_idx ON admin_audit(entity, entity_id, at DESC);

GRANT INSERT ON admin_audit TO konnex_admin_app;

-- Changes leave through the transactional outbox, like every other write,
-- and the console relays straight after its transaction (relayOutbox).
GRANT INSERT ON event_outbox TO konnex_admin_app;
GRANT UPDATE (relayed_at) ON event_outbox TO konnex_admin_app;

-- Orders: mark a paid order dispatched with a carrier and tracking number.
GRANT UPDATE (status) ON orders TO konnex_admin_app;
GRANT INSERT ON shipment TO konnex_admin_app;

-- Free-text order search by email or name.
CREATE INDEX IF NOT EXISTS customer_email_trgm_idx ON customer USING gin ((email::text) gin_trgm_ops);
