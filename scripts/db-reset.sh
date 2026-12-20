#!/usr/bin/env bash
# Rebuild the Konnex database from nothing in one command (the phase 1 gate):
# drop the schemas, apply every migration in order, generate the seed data,
# load it, refresh the CRM metrics and run the data checks.
#
#   DATABASE_URL=postgres://user@host:5432/konnex scripts/db-reset.sh
#
# Never point this at a database you want to keep: it drops the konnex and
# analytics schemas first.
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL, e.g. postgres://postgres@localhost:5432/konnex}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X)
PYTHON="${PYTHON:-python3}"

echo "==> Dropping schemas"
PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -c "DROP SCHEMA IF EXISTS analytics CASCADE; DROP SCHEMA IF EXISTS konnex CASCADE;"

echo "==> Applying migrations"
for f in "$ROOT"/db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  v="$(basename "$f" .sql)"
  echo "    $v"
  "${PSQL[@]}" -f "$f"
  "${PSQL[@]}" -c "INSERT INTO konnex.schema_migration (version) VALUES ('$v');"
done

echo "==> Generating seed data"
"$PYTHON" "$ROOT/seed/generate.py" --out "$ROOT/seed/out"

echo "==> Loading seed data"
PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -f "$ROOT/seed/out/seed.sql" >/dev/null

echo "==> Running data checks"
"${PSQL[@]}" -f "$ROOT/db/checks.sql" 2>&1 | sed -E 's/^psql:[^ ]+ NOTICE:  /    /'

echo "==> Done"
