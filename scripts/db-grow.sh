#!/usr/bin/env bash
# Adds the wider range (5,000 products in all) to a local database that
# already holds the base seed, then checks it. Safe to run twice.
#
#   DATABASE_URL=postgres://user@host:5432/konnex scripts/db-grow.sh
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL, e.g. postgres://postgres@localhost:5432/konnex}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X)

echo "==> Generating the range"
"${PYTHON:-python3}" "$ROOT/seed/grow.py" --out "$ROOT/seed/out"
echo "==> Loading it"
"${PSQL[@]}" -f "$ROOT/seed/out/grow.sql" >/dev/null
echo "==> Checking it"
"${PSQL[@]}" -f "$ROOT/db/checks-grow.sql" 2>&1 | sed -E 's/^psql:[^ ]+ NOTICE:  /    /'
