#!/usr/bin/env bash
# Prints the stacks CI is allowed to touch for a stage, in deploy order.
# Konnex-Foundation is deliberately excluded: it creates the roles CI runs
# as and holds the budget email, so it is only ever deployed by hand.
#   usage: scripts/ci-stacks.sh <dev|demo>
set -euo pipefail
stage="${1:?stage required (dev or demo)}"
cd "$(dirname "$0")/../infra"
all="$(npx cdk list -c version="${GITHUB_SHA:-local}" 2>/dev/null)"
# Certificates go out with dev (the first stage to deploy), once
# hostedZoneId is set in cdk.json.
if [[ "$stage" == "dev" ]]; then
  grep -E '^Konnex-(Edge)?Certificate$' <<<"$all" || true
fi
grep -E "^Konnex-${stage}-App$" <<<"$all"
