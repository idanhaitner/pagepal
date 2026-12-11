#!/usr/bin/env bash
# Writes the live deployment's secrets to AWS SSM Parameter Store as SecureString parameters
# under /ssb/ (region eu-north-1). Run it from your own terminal, before the first
# `terraform apply` (the aws/ssm KMS key Terraform looks up exists only after the first
# SecureString is written). See infra/README.md.
#
#   aws login --profile ssb
#   ./scripts/put-secrets.sh --profile ssb                 # the demo: /ssb/
#   ./scripts/put-secrets.sh --profile ssb --client acme   # a client copy: /ssb-acme/
#
# Prompts never echo what you type, values never appear on a command line, in output or in a
# log: each value goes through a private temporary file (mode 600, deleted on exit) passed to
# the AWS CLI as `--value file://...`. On a re-run, an empty answer keeps the stored value.
# The Cloudflare API token is NOT stored here: it stays in your shell (CLOUDFLARE_API_TOKEN).
# Written for macOS's bash 3.2 as well as newer bash.
set -euo pipefail

REGION="eu-north-1"
PREFIX="/ssb"
PROFILE=""
CLIENT=""

usage() {
  echo "usage: $0 --profile <aws-profile> [--client <id>]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      [ $# -ge 2 ] || usage
      PROFILE="$2"
      shift 2
      ;;
    --client)
      [ $# -ge 2 ] || usage
      CLIENT="$2"
      shift 2
      ;;
    -h | --help) usage ;;
    *) usage ;;
  esac
done
[ -n "$PROFILE" ] || usage

die() {
  echo "put-secrets: $*" >&2
  exit 1
}

# Same rule as the Terraform variable `client`: it names resources and the SSM path.
if [ -n "$CLIENT" ]; then
  [[ "$CLIENT" =~ ^[a-z][a-z0-9]{1,19}$ ]] || die "client must be 2-20 lowercase letters and digits, starting with a letter"
  PREFIX="/ssb-$CLIENT"
fi

for cmd in aws openssl; do
  command -v "$cmd" >/dev/null 2>&1 || die "$cmd is not installed"
done

AWS=(aws --profile "$PROFILE" --region "$REGION")

umask 077
TMP_FILE="$(mktemp)"
chmod 600 "$TMP_FILE"
cleanup() { rm -f "$TMP_FILE"; }
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

"${AWS[@]}" sts get-caller-identity --query Account --output text >/dev/null ||
  die "AWS login failed; run: aws login --profile $PROFILE"

# Names only (no --with-decryption): which parameters already exist.
EXISTING=" $("${AWS[@]}" ssm get-parameters \
  --names "$PREFIX/CHATBOT_ANTHROPIC_API_KEY" "$PREFIX/VOYAGE_API_KEY" "$PREFIX/DATABASE_URL" \
  "$PREFIX/VISITOR_HASH_SECRET" "$PREFIX/DEMO_OWNER_EMAIL" "$PREFIX/SLACK_WEBHOOK_PAGESTACK" \
  --query 'Parameters[].Name' --output text | tr '\t\n' '  ') "

exists() {
  case "$EXISTING" in
    *" $PREFIX/$1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

# Writes the temporary file's contents to /ssb/<name>, then empties the file.
put_from_tmp() {
  "${AWS[@]}" ssm put-parameter --type SecureString --name "$PREFIX/$1" \
    --value "file://$TMP_FILE" --overwrite >/dev/null
  : >"$TMP_FILE"
  echo "stored $PREFIX/$1"
}

# Writes a value held in a shell variable (named by $2) via the temporary file.
# printf is a shell builtin, so the value never shows up in a process listing.
put_var() {
  printf '%s' "${!2}" >"$TMP_FILE"
  put_from_tmp "$1"
}

# Prompts without echo into the variable named $2. Echoes a newline only.
ask() {
  read -rs -p "$1: " "$2" || true
  echo >&2
}

ANTHROPIC_KEY=""
VOYAGE_KEY=""
DB_URL=""
OWNER_EMAIL=""
SLACK_URL=""

keep_hint() { if exists "$1"; then echo " (empty keeps the stored value)"; fi; }

if [ -z "$CLIENT" ]; then
  ask "Anthropic API key, ssb-demo workspace$(keep_hint CHATBOT_ANTHROPIC_API_KEY)" ANTHROPIC_KEY
  ask "Voyage API key, ssb-prod$(keep_hint VOYAGE_API_KEY)" VOYAGE_KEY
  ask "Neon pooled connection string$(keep_hint DATABASE_URL)" DB_URL
  ask "Demo owner email (handoffs and digests)$(keep_hint DEMO_OWNER_EMAIL)" OWNER_EMAIL
  ask "Slack webhook for pagestack (optional, empty skips)" SLACK_URL
else
  # Model B: the client's own Anthropic key (their account, their card) and a database of its own.
  # DEMO_OWNER_EMAIL is the name the app reads for the owner address in every deployment.
  ask "Anthropic API key from $CLIENT's own account$(keep_hint CHATBOT_ANTHROPIC_API_KEY)" ANTHROPIC_KEY
  ask "Voyage API key$(keep_hint VOYAGE_API_KEY)" VOYAGE_KEY
  ask "Neon pooled connection string of $CLIENT's own database$(keep_hint DATABASE_URL)" DB_URL
  ask "$CLIENT's owner email (handoffs and digests)$(keep_hint DEMO_OWNER_EMAIL)" OWNER_EMAIL
fi

# Validate everything before writing anything. Messages never include the values.
need() {
  if [ -z "${!2}" ] && ! exists "$1"; then die "$1 is required"; fi
}
need CHATBOT_ANTHROPIC_API_KEY ANTHROPIC_KEY
need VOYAGE_API_KEY VOYAGE_KEY
need DATABASE_URL DB_URL
need DEMO_OWNER_EMAIL OWNER_EMAIL

no_space() {
  case "${!2}" in
    *[[:space:]]*) die "$1 must not contain spaces or line breaks" ;;
  esac
}
no_space CHATBOT_ANTHROPIC_API_KEY ANTHROPIC_KEY
no_space VOYAGE_API_KEY VOYAGE_KEY
no_space DATABASE_URL DB_URL
no_space DEMO_OWNER_EMAIL OWNER_EMAIL
no_space SLACK_WEBHOOK_PAGESTACK SLACK_URL

if [ -n "$DB_URL" ]; then
  case "$DB_URL" in
    postgres://* | postgresql://*) ;;
    *) die "DATABASE_URL must start with postgres:// or postgresql://" ;;
  esac
  case "$DB_URL" in
    *-pooler*) ;;
    *) die "DATABASE_URL must be Neon's pooled connection string (host contains -pooler)" ;;
  esac
  case "$DB_URL" in
    *sslmode=require*) ;;
    *) die "DATABASE_URL must contain sslmode=require" ;;
  esac
fi

if [ -n "$OWNER_EMAIL" ] && ! [[ "$OWNER_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
  die "DEMO_OWNER_EMAIL does not look like an email address"
fi

if [ -n "$SLACK_URL" ]; then
  case "$SLACK_URL" in
    https://hooks.slack.com/services/?*) ;;
    *) die "SLACK_WEBHOOK_PAGESTACK must start with https://hooks.slack.com/services/" ;;
  esac
fi

# Write.
if [ -n "$ANTHROPIC_KEY" ]; then put_var CHATBOT_ANTHROPIC_API_KEY ANTHROPIC_KEY; fi
if [ -n "$VOYAGE_KEY" ]; then put_var VOYAGE_API_KEY VOYAGE_KEY; fi
if [ -n "$DB_URL" ]; then put_var DATABASE_URL DB_URL; fi
if [ -n "$OWNER_EMAIL" ]; then put_var DEMO_OWNER_EMAIL OWNER_EMAIL; fi
if [ -n "$SLACK_URL" ]; then put_var SLACK_WEBHOOK_PAGESTACK SLACK_URL; fi
ANTHROPIC_KEY="" VOYAGE_KEY="" DB_URL="" OWNER_EMAIL="" SLACK_URL=""

# Generated straight into the temporary file, only once: rotating it would orphan every
# stored visitor hash.
if exists VISITOR_HASH_SECRET; then
  echo "kept $PREFIX/VISITOR_HASH_SECRET (already set)"
else
  openssl rand -hex 32 | tr -d '\n' >"$TMP_FILE"
  put_from_tmp VISITOR_HASH_SECRET
fi

echo "Done. Next: ./scripts/deploy.sh --profile $PROFILE${CLIENT:+ --client $CLIENT}"
