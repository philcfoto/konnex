#!/usr/bin/env bash
# Adds the wider range (4,900 products, 5,000 in all) to one stage's database.
#
#   scripts/aws-grow.sh dev
#   scripts/aws-grow.sh demo https://konnex.co.uk
#
# Unlike aws-seed.sh this only adds: orders, customers, admin edits, prices
# and stock already there stay as they are, and running it again adds nothing.
# It loads in one transaction, so a failure leaves the database as it was.
#
# Load a stage only once its storefront reads the catalogue page by page (it
# has a /brands page). The older storefront asks for the whole catalogue at
# once, which at 5,000 products is more than a Lambda function may return.
#
# Needs AWS credentials for the account (CloudShell works) and Python 3.12.
set -euo pipefail

stage="${1:?usage: scripts/aws-grow.sh <dev|demo> [storefront URL]}"
site="${2:-}"
stack="Konnex-${stage}-App"
region="${AWS_REGION:-eu-west-2}"
root="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$stage" = demo ] && [ -z "$site" ]; then
  echo "Give the storefront URL too, so this can check it is ready: scripts/aws-grow.sh demo https://konnex.co.uk" >&2
  exit 1
fi
if [ -n "$site" ] && ! curl -sfL "$site/brands" -o /dev/null; then
  echo "$site/brands does not open yet, so the storefront there can't show 5,000 products. Deploy it first. Nothing was changed." >&2
  exit 1
fi

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

bucket="$(output SeedBucket)"
trigger="$(output MigrateTriggerFunction)"

echo "Generating the range (deterministic, about 4 MB of SQL)..."
python3 "$root/seed/grow.py"
gzip -kf "$root/seed/out/grow.sql"

echo "Uploading to s3://$bucket/seed/grow.sql.gz ..."
aws s3 cp --region "$region" "$root/seed/out/grow.sql.gz" "s3://$bucket/seed/grow.sql.gz"

echo "Loading it inside the VPC..."
result="$(mktemp)"
status="$(aws lambda invoke --region "$region" --function-name "$trigger" \
  --cli-binary-format raw-in-base64-out --cli-read-timeout 900 \
  --payload '{"action":"grow"}' --query FunctionError --output text "$result")"
cat "$result"; echo
if [ "$status" != None ]; then
  echo "The load failed and was rolled back." >&2
  exit 1
fi
echo "Loaded. Now redeploy the storefront in Amplify: listings and search update within"
echo "about five minutes, but category, brand and product pages keep the menu from the"
echo "last build, so new categories and brands say \"Page not found\" until it is rebuilt."
