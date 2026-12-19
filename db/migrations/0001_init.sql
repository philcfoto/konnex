-- 0001_init: extensions, roles, shared helpers.
-- Conventions: money is integer pence, timestamps are timestamptz (UTC),
-- every table has a bigint identity key, foreign keys everywhere.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;

-- Least-privilege roles. The migration user owns the schema; the API uses
-- konnex_app; the admin console's reports use konnex_reporting (read only).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnex_app') THEN
    CREATE ROLE konnex_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnex_reporting') THEN
    CREATE ROLE konnex_reporting NOLOGIN;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS konnex;
GRANT USAGE ON SCHEMA konnex TO konnex_app, konnex_reporting;
ALTER DEFAULT PRIVILEGES IN SCHEMA konnex GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO konnex_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA konnex GRANT USAGE, SELECT ON SEQUENCES TO konnex_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA konnex GRANT SELECT ON TABLES TO konnex_reporting;

SET search_path = konnex, public;

-- Keeps updated_at honest without relying on application code.
CREATE OR REPLACE FUNCTION konnex.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Tracks which migrations have run. The migration Lambda reads and writes it.
CREATE TABLE IF NOT EXISTS konnex.schema_migration (
  version     text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
