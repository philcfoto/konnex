#!/usr/bin/env bash
# Loads the phase 1 demo dataset into the RDS database of one stage.
#
#   scripts/aws-seed.sh dev        # or demo
#
# Needs AWS credentials for the account (CloudShell works) and Python 3.12.
# The database is private, so nothing connects to it from here: the seed
# goes to the stage's seed bucket, and the migration function inside the VPC
# loads it through the S3 gateway endpoint. The seed truncates and reloads
# every data table in one transaction, so it also resets a stage's demo data.
set -euo pipefail

stage="${1:?usage: scripts/aws-seed.sh <dev|demo>}"
stack="Konnex-${stage}-App"
region="${AWS_REGION:-eu-west-2}"
root="$(cd "$(dirname "$0")/.." && pwd)"

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

bucket="$(output SeedBucket)"
trigger="$(output MigrateTriggerFunction)"

echo "Generating the seed (deterministic, about 70 MB of SQL)..."
python3 -m pip install -q -r "$root/seed/requirements.txt"
python3 "$root/seed/generate.py"
gzip -kf "$root/seed/out/seed.sql"

echo "Uploading to s3://$bucket/seed/seed.sql.gz ..."
aws s3 cp --region "$region" "$root/seed/out/seed.sql.gz" "s3://$bucket/seed/seed.sql.gz"

echo "Loading it inside the VPC (takes a few minutes)..."
aws lambda invoke --region "$region" --function-name "$trigger" \
  --cli-binary-format raw-in-base64-out --cli-read-timeout 900 \
  --payload '{"action":"seed"}' /tmp/konnex-seed.json >/dev/null
cat /tmp/konnex-seed.json; echo
