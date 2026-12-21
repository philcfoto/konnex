#!/usr/bin/env bash
# Open a tunnel from this computer to the Konnex PostgreSQL database in AWS,
# for DataGrip, IntelliJ, VS Code or psql (ADR 0011, docs/database-access.md).
#
#   scripts/db-connect.sh [demo|dev]          open the tunnel (Ctrl+C closes it)
#   scripts/db-connect.sh [demo|dev] token    copy a fresh login token, nothing else
#
# Then connect to localhost:5433, database konnex, user konnex_reader,
# SSL mode "require". The password is an IAM token: this script writes a new
# one to ~/.pgpass every 10 minutes and copies the first one to the clipboard.
#
# Path: laptop -> EC2 Instance Connect Endpoint -> SSH to the bastion ->
# PostgreSQL. The SSH key is pushed for 60 seconds at a time, so no key lives
# on the bastion. The bastion starts here if it is stopped, and stops itself
# after 30 idle minutes. Needs AWS CLI v2 signed in (aws login) and OpenSSH;
# works with the bash that ships with macOS.
set -euo pipefail

STAGE="${1:-demo}"
MODE="${2:-tunnel}"
REGION="${AWS_REGION:-eu-west-2}"
LOCAL_PORT="${KONNEX_DB_PORT:-5433}"
DB_USER=konnex_reader
DB_NAME=konnex
STACK="Konnex-${STAGE}-App"
KEY_DIR="${HOME}/.konnex/ssh"
KEY="${KEY_DIR}/id_ed25519"
PGPASS="${PGPASSFILE:-${HOME}/.pgpass}"

case "$STAGE" in demo | dev) ;; *) echo "Stage must be demo or dev, not '$STAGE'." >&2; exit 2 ;; esac
case "$MODE" in tunnel | token) ;; *) echo "Second argument may only be 'token'." >&2; exit 2 ;; esac
for cmd in aws ssh ssh-keygen; do
  command -v "$cmd" >/dev/null || { echo "Missing '$cmd'. See docs/database-access.md, step 1." >&2; exit 1; }
done
case "$(aws --version 2>&1)" in aws-cli/2*) ;; *) echo "Needs AWS CLI version 2 (brew install awscli)." >&2; exit 1 ;; esac

say() { printf '==> %s\n' "$*"; }

output() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

say "Reading $STACK outputs"
if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "Not signed in to AWS. Run: aws login" >&2
  exit 1
fi
DB_HOST="$(output DbHost)"
INSTANCE="$(output BastionInstanceId)"
if [ -z "$DB_HOST" ] || [ "$DB_HOST" = "None" ] || [ -z "$INSTANCE" ] || [ "$INSTANCE" = "None" ]; then
  echo "$STACK has no DbHost/BastionInstanceId outputs yet. Has the database access change been deployed?" >&2
  exit 1
fi

token() {
  aws rds generate-db-auth-token --region "$REGION" --hostname "$DB_HOST" --port 5432 --username "$DB_USER"
}

# ~/.pgpass line for localhost:<port>:konnex:konnex_reader. The token holds
# ':' characters, which .pgpass needs escaped as '\:'.
write_pgpass() {
  local t escaped prefix tmp
  t="$(token)"
  escaped="$(printf '%s' "$t" | sed -e 's/\\/\\\\/g' -e 's/:/\\:/g')"
  prefix="localhost:${LOCAL_PORT}:${DB_NAME}:${DB_USER}:"
  tmp="$(mktemp "${PGPASS}.XXXXXX")"
  { [ -f "$PGPASS" ] && grep -v -F "$prefix" "$PGPASS" || true; printf '%s%s\n' "$prefix" "$escaped"; } >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$PGPASS"
  printf '%s' "$t"
}

copy() {
  if command -v pbcopy >/dev/null; then printf '%s' "$1" | pbcopy && return 0; fi
  if command -v xclip >/dev/null; then printf '%s' "$1" | xclip -selection clipboard && return 0; fi
  return 1
}

if [ "$MODE" = token ]; then
  t="$(write_pgpass)"
  if copy "$t"; then say "Fresh token copied to the clipboard (valid 15 minutes to log in)"; else printf '%s\n' "$t"; fi
  exit 0
fi

state() {
  aws ec2 describe-instances --region "$REGION" --instance-ids "$INSTANCE" \
    --query 'Reservations[0].Instances[0].State.Name' --output text
}
started_now=no
current="$(state)"
if [ "$current" = stopping ]; then
  say "Bastion is stopping; waiting, then starting it again"
  aws ec2 wait instance-stopped --region "$REGION" --instance-ids "$INSTANCE"
  current=stopped
fi
case "$current" in
  running) say "Bastion $INSTANCE is running" ;;
  stopped)
    say "Starting bastion $INSTANCE (about a minute)"
    aws ec2 start-instances --region "$REGION" --instance-ids "$INSTANCE" >/dev/null
    aws ec2 wait instance-running --region "$REGION" --instance-ids "$INSTANCE"
    started_now=yes
    ;;
  pending)
    aws ec2 wait instance-running --region "$REGION" --instance-ids "$INSTANCE"
    started_now=yes
    ;;
  *) echo "Bastion $INSTANCE is $current; redeploy the $STAGE stack to replace it." >&2; exit 1 ;;
esac

mkdir -p "$KEY_DIR"
chmod 700 "$KEY_DIR"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C "konnex-db-tunnel" -f "$KEY"

first="$(write_pgpass)"
if copy "$first"; then say "Login token copied to the clipboard and written to $PGPASS"; else say "Login token written to $PGPASS"; fi

# Keep ~/.pgpass fresh: tokens last 15 minutes for new logins, and IDEs open
# new connections now and then. Connections already open are not affected.
(
  while sleep 600; do write_pgpass >/dev/null 2>&1 || true; done
) &
refresher=$!
trap 'kill "$refresher" 2>/dev/null || true; echo; say "Tunnel closed"' EXIT

open_tunnel() {
  aws ec2-instance-connect send-ssh-public-key --region "$REGION" --instance-id "$INSTANCE" \
    --instance-os-user ec2-user --ssh-public-key "file://${KEY}.pub" >/dev/null
  # Known hosts are keyed by instance ID: a replaced bastion gets a new ID,
  # so its new host key never clashes with the old one.
  ssh -N -i "$KEY" -o IdentitiesOnly=yes \
    -o ProxyCommand="aws ec2-instance-connect open-tunnel --region $REGION --instance-id %h" \
    -o HostKeyAlias="$INSTANCE" -o UserKnownHostsFile="${KEY_DIR}/known_hosts" -o StrictHostKeyChecking=accept-new \
    -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -o ConnectTimeout=20 \
    -L "127.0.0.1:${LOCAL_PORT}:${DB_HOST}:5432" "ec2-user@${INSTANCE}"
}

say "Tunnel open: localhost:${LOCAL_PORT} -> ${DB_HOST}:5432 (Ctrl+C to close)"
say "Connect as ${DB_USER} to database ${DB_NAME}, SSL mode require"
attempt=1
while true; do
  started=$(date +%s)
  if open_tunnel; then break; fi
  # A just-started bastion needs a moment before sshd answers; a tunnel that
  # ran for a while and dropped is worth reopening too.
  if [ $(($(date +%s) - started)) -gt 120 ]; then attempt=1; fi
  if [ "$attempt" -ge 6 ]; then
    echo "Could not open the tunnel. See Troubleshooting in docs/database-access.md." >&2
    exit 1
  fi
  if [ "$started_now" = yes ]; then say "Bastion still booting; retrying in 10 seconds"; else say "Tunnel dropped; retrying in 10 seconds"; fi
  attempt=$((attempt + 1))
  sleep 10
done
