#!/usr/bin/env bash
# Local development: the API server (port 4000, stands in for API Gateway and
# the Lambdas) and the storefront (port 3000) together. Needs the phase 1
# database: DATABASE_URL=... scripts/db-reset.sh first.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
npm run dev -w services/api &
API=$!
trap 'kill $API 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -sf localhost:4000/health >/dev/null && break; sleep 1; done
npm run dev -w apps/web
