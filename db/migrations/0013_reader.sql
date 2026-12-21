-- 0013_reader: a read-only login for people (ADR 0011).
--
-- konnex_reader is what DataGrip, IntelliJ, VS Code or psql log in as,
-- through the bastion tunnel (scripts/db-connect.sh). It is a member of
-- konnex_reporting (SELECT only, 0001 and 0009) and, on RDS, of rds_iam, so
-- it has no password: it logs in with a 15-minute IAM token. Locally, where
-- rds_iam does not exist, it simply cannot log in.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnex_reader') THEN
    CREATE ROLE konnex_reader LOGIN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rds_iam') THEN
    GRANT rds_iam TO konnex_reader;
  END IF;
END $$;

GRANT konnex_reporting TO konnex_reader;

-- Default privileges cover tables created after 0001; this covers anything
-- that predates them, so every table and view is readable.
GRANT SELECT ON ALL TABLES IN SCHEMA konnex TO konnex_reporting;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO konnex_reporting;

-- Belt and braces: even a mistaken grant cannot turn this login into a
-- writer, and a runaway query cannot hog the micro instance.
ALTER ROLE konnex_reader SET default_transaction_read_only = on;
ALTER ROLE konnex_reader SET statement_timeout = '60s';
ALTER ROLE konnex_reader SET search_path = konnex, analytics, public;
