#!/usr/bin/env bash
# Builds, tests and deploys the live (Gate C) stack, then runs the first jobs.
#
#   aws sso login --profile ssb
#   ./scripts/put-secrets.sh --profile ssb      # first, once (see infra/README.md)
#   export CLOUDFLARE_API_TOKEN=...             # only if cloudflare_zone_id is set
#   ./scripts/deploy.sh --profile ssb
#
# Steps: npm ci, npm test, build the widget and the Lambda bundle, terraform plan -out,
# "Apply? [y/N]", terraform apply of that plan, then `aws lambda invoke` of the `migrate` job
# and one `ingest` job per tenant in config/tenants.prod.json, printing each job's result
# (counts and ids only). A job that fails stops the script with its error name.
#
# Without Cloudflare (cloudflare_zone_id = "" in terraform.tfvars) the first deploy follows
# infra/README.md in two runs: run 1 applies only the certificate and SES MAIL FROM and prints
# the DNS records to add; once the certificate is ISSUED, run 2 applies everything.
# Written for macOS's bash 3.2 as well as newer bash.
set -euo pipefail

REGION="eu-north-1"
PROFILE=""

usage() {
  echo "usage: $0 --profile <aws-profile>" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      [ $# -ge 2 ] || usage
      PROFILE="$2"
      shift 2
      ;;
    -h | --help) usage ;;
    *) usage ;;
  esac
done
[ -n "$PROFILE" ] || usage

die() {
  echo "deploy: $*" >&2
  exit 1
}

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF_DIR="$ROOT/infra/terraform"
TENANTS_FILE="$ROOT/config/tenants.prod.json"

for cmd in npm node aws terraform; do
  command -v "$cmd" >/dev/null 2>&1 || die "$cmd is not installed"
done
[ -f "$TF_DIR/terraform.tfvars" ] ||
  die "missing infra/terraform/terraform.tfvars; copy terraform.tfvars.example and adjust it"

AWS=(aws --profile "$PROFILE" --region "$REGION")

WORK="$(mktemp -d)"
cleanup() { rm -rf "$WORK" "$TF_DIR/tf.plan"; }
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

"${AWS[@]}" sts get-caller-identity --query Account --output text >/dev/null ||
  die "AWS login failed; run: aws sso login --profile $PROFILE"

# Every required secret must exist before Terraform runs (names only, nothing decrypted).
MISSING="$("${AWS[@]}" ssm get-parameters \
  --names /ssb/CHATBOT_ANTHROPIC_API_KEY /ssb/VOYAGE_API_KEY /ssb/DATABASE_URL \
  /ssb/VISITOR_HASH_SECRET /ssb/DEMO_OWNER_EMAIL \
  --query 'InvalidParameters' --output text)"
if [ -n "$MISSING" ] && [ "$MISSING" != "None" ]; then
  die "missing SSM parameters: $MISSING; run ./scripts/put-secrets.sh --profile $PROFILE first"
fi

# Cloudflare mode when terraform.tfvars sets a non-empty cloudflare_zone_id.
CLOUDFLARE=0
if grep -Eq '^[[:space:]]*cloudflare_zone_id[[:space:]]*=[[:space:]]*"[^"]+"' "$TF_DIR/terraform.tfvars"; then
  CLOUDFLARE=1
  [ -n "${CLOUDFLARE_API_TOKEN:-}" ] ||
    die "cloudflare_zone_id is set: export CLOUDFLARE_API_TOKEN (Zone DNS Edit, this zone only) first"
fi

echo "== build and test"
cd "$ROOT"
# npm runs dependency install scripts and the test suite: keep the Cloudflare token and the
# AWS profile out of their environment.
(
  unset CLOUDFLARE_API_TOKEN AWS_PROFILE AWS_DEFAULT_PROFILE AWS_REGION AWS_DEFAULT_REGION
  npm ci
  npm test
  npm run build:widget
  npm run build:lambda
)

# From here on, Terraform's AWS provider and the AWS CLI both use this profile and region.
export AWS_PROFILE="$PROFILE"
export AWS_REGION="$REGION"

echo "== terraform"
cd "$TF_DIR"
terraform init -input=false

# Plans (with any extra args, e.g. -target=...), shows the plan, asks, applies that plan file.
# Any answer but yes ends the script without changes.
plan_and_apply() {
  terraform plan -input=false -out tf.plan "$@"
  local answer=""
  read -r -p "Apply? [y/N] " answer || true
  case "$answer" in
    y | Y | yes | YES) ;;
    *)
      echo "Not applied."
      exit 0
      ;;
  esac
  terraform apply -input=false tf.plan
  rm -f tf.plan
}

# $1 = dns_records_bootstrap (step 1: records known before the custom domains exist; falls back
# to dns_records on a state without that output) or dns_records (everything).
print_dns_records() {
  { terraform output -json "$1" 2>/dev/null || terraform output -json dns_records; } |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const r of JSON.parse(s))console.log([r.type,r.name,r.value].join("\t"))})'
}

if [ "$CLOUDFLARE" = 0 ]; then
  CERT_STATUS=""
  STATE_LIST=" $(terraform state list 2>/dev/null | tr '\n' ' ' || true) "
  if [[ "$STATE_LIST" == *" aws_acm_certificate.api "* ]]; then
    terraform apply -refresh-only -auto-approve -input=false -target=aws_acm_certificate.api >/dev/null
    CERT_STATUS="$(terraform output -raw certificate_status 2>/dev/null || true)"
  fi
  case "$CERT_STATUS" in
    "" | ISSUED | PENDING_VALIDATION) ;;
    *)
      die "certificate status is $CERT_STATUS: check the ACM validation records in the console (infra/README.md, DNS), fix or recreate the certificate, then re-run"
      ;;
  esac
  if [ "$CERT_STATUS" != "ISSUED" ]; then
    if [ -z "$CERT_STATUS" ]; then
      echo "No Cloudflare: step 1 of 2 (infra/README.md, DNS): certificate and SES MAIL FROM only."
      plan_and_apply -target=aws_acm_certificate.api \
        -target=aws_sesv2_email_identity_mail_from_attributes.domain
    else
      echo "Certificate status: $CERT_STATUS (not ISSUED yet)."
    fi
    echo
    echo "Add these records at your DNS host (DNS only, never proxied):"
    print_dns_records dns_records_bootstrap
    echo
    echo "When the certificate is ISSUED (ACM validates within minutes of the records appearing),"
    echo "re-run: ./scripts/deploy.sh --profile $PROFILE"
    exit 0
  fi
  echo "Certificate ISSUED: step 2 of 2, full apply."
fi

plan_and_apply
FUNCTION_NAME="$(terraform output -raw function_name)"
if [ "$CLOUDFLARE" = 0 ]; then
  echo
  echo "Make sure these records exist at your DNS host, including the chat and demo CNAMEs:"
  print_dns_records dns_records
fi

echo "== jobs"
# Prints only the job's result JSON (counts and ids). The invoke response metadata is kept in
# a variable; on FunctionError only the error name (errorType) is printed, then the script stops.
run_job() {
  local label="$1" payload="$2"
  local out="$WORK/$label.json"
  local function_error
  # One attempt and a read timeout above the function's 300 s, so a slow job is never invoked twice.
  function_error="$(AWS_MAX_ATTEMPTS=1 "${AWS[@]}" lambda invoke \
    --function-name "$FUNCTION_NAME" \
    --cli-binary-format raw-in-base64-out \
    --cli-read-timeout 330 \
    --payload "$payload" \
    --query 'FunctionError' --output text \
    "$out")"
  if [ -n "$function_error" ] && [ "$function_error" != "None" ]; then
    local name
    name="$(node -e 'try{const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const n=String(e.errorType||"");console.log(/^[A-Za-z.]{1,60}$/.test(n)?n:"Error")}catch{console.log("Error")}' "$out")"
    die "job $label failed: $name"
  fi
  echo "$label:"
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify(r,null,2));if(typeof r.failed==="number"&&r.failed>0)process.exit(3)' "$out" ||
    die "job $label reported failures"
}

TENANTS="$(node -e 'for(const t of JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))){if(!/^[a-z0-9-]{1,80}$/.test(t.id))process.exit(1);console.log(t.id)}' "$TENANTS_FILE")" ||
  die "config/tenants.prod.json has an invalid tenant id"

run_job migrate '{"job":"migrate"}'
for tenant in $TENANTS; do
  run_job "ingest-$tenant" "{\"job\":\"ingest\",\"tenantId\":\"$tenant\"}"
done

echo
echo "Deployed."
echo "Next: npm run live-check"
