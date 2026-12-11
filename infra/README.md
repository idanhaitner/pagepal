# infra

Terraform for the live deployment: one Lambda behind an API Gateway HTTP API,
EventBridge Scheduler jobs, CloudWatch logs, least-privilege IAM, the custom domains
`chatbot-api.idanhaitner.dev` and `chatbot-demo.idanhaitner.dev` with one ACM certificate, the SES sending
domain, and (optionally) the DNS records in Cloudflare. Region `eu-north-1`.

The same Terraform also deploys one **dedicated copy per client** (hosting model B): see
[Client deployments](#client-deployments).

Terraform holds **no secret values**. Secrets live in SSM SecureString parameters under
`/ssb/`, written by `scripts/put-secrets.sh`; the Lambda reads them at cold start.

## What it creates (Task 40)

| File | Resources |
| --- | --- |
| `lambda.tf` | Function `ssb` (`nodejs24.x`, arm64, 512 MB, timeout 300 s, reserved concurrency from `reserved_concurrency` (default none: a new account's limit of 10 leaves no room; set 5 once the quota is raised), handler `index.handler`), log group `/aws/lambda/ssb` (14 days), async invoke config (no automatic retries), API Gateway invoke permission |
| `iam.tf` | Role `ssb-lambda` (own log streams, `ssm:GetParametersByPath` on `/ssb` and `/ssb/*`, `kms:Decrypt` on the `aws/ssm` key via SSM only, `ses:SendEmail` on the domain identity from `ses_from` only); role `ssb-scheduler` (`lambda:InvokeFunction` on `ssb` only) |
| `api.tf` | HTTP API `ssb`, `$default` route to the Lambda, `$default` stage with throttling rate 10 / burst 20, access log group `/aws/apigateway/ssb` (14 days; no IP, user agent or query string) |
| `schedules.tf` | `ssb-purge` daily 03:00 UTC, `ssb-digest` Mondays 07:00 UTC, `ssb-resync` Sundays 04:00 UTC, each sending `{"job":"<name>"}` |
| `domains.tf` (Task 41) | ACM certificate for `chatbot-api.<domain>` + SAN `chatbot-demo.<domain>` (DNS validation, regional), `aws_acm_certificate_validation` (only with Cloudflare), two regional API Gateway domain names (`TLS_1_2` policy) mapped to the `$default` stage |
| `ses.tf` (Task 41) | SES v2 domain identity for `<domain>` with Easy DKIM (2048-bit), custom MAIL FROM `mail.<domain>` (falls back to amazonses.com if its MX is missing). `iam.tf` scopes `ses:SendEmail` to this identity's ARN |
| `dns.tf` (Task 41) | All DNS records as data (`dns_records` output); written to Cloudflare only when `cloudflare_zone_id` is set, every record `proxied = false` |
| `outputs.tf` | `api_endpoint`, `function_name`, `log_group`, `dns_records`, `dns_records_bootstrap`, `certificate_status` |
| `tests/dns.tftest.hcl` | `terraform test` with mocked providers: Cloudflare off/on, every record `proxied = false`, bootstrap records known after the targeted step 1, `ses_from` on the domain |

Expected cost at demo traffic: well under $3/month (Lambda, HTTP API and Scheduler stay in or
near the free tier; logs are small and kept 14 days; no NAT, VPC, X-Ray or KMS CMK). Task 41
adds no fixed cost: public ACM certificates and API Gateway custom domains are free, SES is
$0.10 per 1,000 emails, and Cloudflare DNS is on the free plan.

## Order of operations

In short: `./scripts/put-secrets.sh --profile ssb`, then `./scripts/deploy.sh --profile ssb`
(build, tests, `terraform plan`/`apply` with a confirmation, the two-step DNS path below when
there is no Cloudflare, then the `migrate` and `ingest` jobs). The manual equivalent:

1. `scripts/put-secrets.sh` first: the `aws/ssm` KMS key that Terraform looks up only exists
   after the first SecureString parameter is written.
2. `npm run build:lambda` (writes `dist-lambda/lambda.zip`, which `lambda.tf` reads).
3. `cd infra/terraform && cp terraform.tfvars.example terraform.tfvars` (gitignored), adjust.
4. `terraform init`, then `terraform plan -out tf.plan`, review, `terraform apply tf.plan`.
   Commit `.terraform.lock.hcl` after the first init; to make it valid on CI too, run
   `terraform providers lock -platform=darwin_arm64 -platform=linux_amd64` (covers both the
   `hashicorp/aws` and `cloudflare/cloudflare` providers).

## DNS

The output `dns_records` lists every record (`name`, `type`, `value`), names as FQDNs:

| Record | Type | Value |
| --- | --- | --- |
| ACM validation, one per host (`_<hash>.chatbot-api.<domain>`, `_<hash>.chatbot-demo.<domain>`) | CNAME | `_<hash>.acm-validations.aws` |
| `chatbot-api.<domain>`, `chatbot-demo.<domain>` | CNAME | the API Gateway domain target (`d-xxxx.execute-api.eu-north-1.amazonaws.com`) |
| `<token>._domainkey.<domain>` (3) | CNAME | `<token>.dkim.amazonses.com` |
| `_dmarc.<domain>` | TXT | `v=DMARC1; p=quarantine` |
| `mail.<domain>` | TXT | `v=spf1 include:amazonses.com ~all` |
| `mail.<domain>` | MX | `10 feedback-smtp.eu-north-1.amazonses.com` (custom MAIL FROM needs it) |

**Before the first apply**, check the zone for records that already exist on the root domain:
an existing `_dmarc` TXT (a second one makes receivers ignore DMARC entirely, so edit the
existing one instead of adding another), an SPF TXT (only one `v=spf1` per name; the SES SPF
record goes on `mail.<domain>`, so the root's own SPF is untouched) and MX records (root MX
are not changed; the SES MX goes on `mail.<domain>`). With Cloudflare, an existing record
with the same name and type makes the apply fail or duplicate it: delete or import it first.

Every record is **DNS only, never proxied**. A proxied (orange-cloud) `chat` record would put
Cloudflare in front of API Gateway, so `requestContext.http.sourceIp` would be a Cloudflare edge
IP and all visitors would share a few rate-limit buckets; it would also break ACM validation.

**With Cloudflare** (`cloudflare_zone_id` set in `terraform.tfvars`): create an API token with
only *Zone - DNS - Edit* on the `idanhaitner.dev` zone and `export CLOUDFLARE_API_TOKEN=...`
in the shell before `plan`/`apply` (never in a file in this repo). One `apply` creates the
records, waits for the certificate (`aws_acm_certificate_validation`), then creates the
domains and their CNAMEs. A first-time apply may take a few minutes while ACM validates.

**Without Cloudflare** (`cloudflare_zone_id = ""`, the default): no token is needed; the
Cloudflare provider configures without one, and `validate`/`plan` work. The custom domains
need an `ISSUED` certificate, so apply in two steps:

1. `terraform apply -target=aws_acm_certificate.api -target=aws_sesv2_email_identity_mail_from_attributes.domain`
   then `terraform output dns_records_bootstrap` and add those records (ACM validation, DKIM,
   DMARC, SPF and MX) at the DNS host. `dns_records` is not complete yet at this point: the
   `chat`/`demo` targets only exist after step 2.
2. When `terraform apply -refresh-only` followed by `terraform output certificate_status` says
   `ISSUED`, run the full `terraform apply`, then add the `chat` and `demo` CNAMEs from
   `terraform output dns_records`.

State is local (`terraform.tfstate`, gitignored). Single operator; move to an S3 backend with
`use_lockfile` if anyone else ever deploys.

SES note: while the account is in the SES sandbox, SES also checks `ses:SendEmail` against the
verified *recipient* identity. If sends fail with AccessDenied on a recipient identity, either
leave the sandbox (production access) or add that identity's ARN to the `SendMailFromDomain`
statement in `iam.tf` locally.

## Client deployments

Every paying client gets their own copy of the stack (hosting model B): their own Lambda, API,
certificate, URL, database, secrets and Terraform state, and AI on **their own Anthropic
account**. Nothing is shared with the demo or another client except the AWS account, its SES
identity and the Cloudflare zone.

| | Demo | Client `acme` |
| --- | --- | --- |
| Terraform workspace (own state) | `default` | `acme` (`terraform.tfstate.d/acme/`) |
| Settings | `infra/terraform/terraform.tfvars`, `config/tenants.prod.json` | `clients/acme/terraform.tfvars`, `clients/acme/tenants.json` (gitignored; templates in `clients/example/`) |
| Resource names | `ssb`, `ssb-lambda`, ... | `ssb-acme`, `ssb-acme-lambda`, ... |
| Secrets (SSM) | `/ssb/` | `/ssb-acme/` (the role can read only its own path) |
| URL (script tag `src`) | `https://chatbot-api.idanhaitner.dev` (+ `chatbot-demo`) | `https://acme.<product domain>` by default, or the client's own `api_host` |
| AI cap | `anthropic_monthly_budget_usd` (default 4) | the cap agreed with the client |
| Cost tag | `Client = demo` | `Client = acme` |

**Cost per client.** Every resource carries a `Client` tag (`demo` for the demo). Once per AWS
account, activate `Client` under Billing > Cost allocation tags; it shows up in Cost Explorer
within about 24 hours, for costs from then on only.

**URL.** Each client copy has its own address. By default it is `<id>.<domain>`, where `domain`
in the client's tfvars is a **neutral product domain**, never `idanhaitner.dev` (which stays the
demo's). With that domain's `cloudflare_zone_id` set, Terraform writes the copy's two records
(ACM validation and the host CNAME) and the client does nothing. Client ids `mail` and `www`
are refused (those names on the domain are taken). For the client's own domain (`chat.client-site.com`), set
`api_host` and `cloudflare_zone_id = ""` in their tfvars; `deploy.sh` then prints the two
records for the client to add, in two runs like "Without Cloudflare" above.

**Email.** Handoff and digest emails come from `ses_from` on the product domain, through its SES
identity. That identity belongs to no deployment: `infra/mail-domain/` creates it once per
domain (with `prevent_destroy`), and every client copy reuses it (`create_ses_identity = false`),
so removing a client never breaks the others' email.

**Once per product domain** (after buying it and adding it to Cloudflare, free plan):

1. A Cloudflare API token with *Zone - DNS - Edit* on that zone only;
   `export CLOUDFLARE_API_TOKEN=...` (or one token covering both zones).
2. `cd infra/mail-domain && cp terraform.tfvars.example terraform.tfvars`, set `domain` and
   `cloudflare_zone_id`, then `AWS_PROFILE=ssb terraform init && AWS_PROFILE=ssb terraform apply`.
   SES verifies the domain within minutes of the DKIM records appearing.
3. Put the same `domain`, `ses_from` and `cloudflare_zone_id` in each client's tfvars
   (`clients/example/terraform.tfvars.example` shows them).

**Steps for a new client `acme`:**

1. A new Neon database for `acme` (pooled connection string), and the client's Anthropic API
   key from their own account, with its spend limit set to the agreed cap.
2. `cp -r clients/example clients/acme`, rename the two `.example` files, fill in
   `tenants.json` (their site, allowed origins, sources), and the cap and product domain in
   `terraform.tfvars`.
3. `./scripts/put-secrets.sh --profile ssb --client acme`
4. `./scripts/deploy.sh --profile ssb --client acme` (selects or creates workspace `acme`, builds
   the bundle with `clients/acme/tenants.json`, plans, asks, applies, runs `migrate` and
   `ingest`, prints the URL).
5. Send the client their script tag with the printed URL.

Run Terraform by hand only with `terraform workspace select acme` and
`-var-file=../../clients/acme/terraform.tfvars -var=client=acme`. A precondition refuses a plan
whose `client` does not match the workspace, so a client's settings can never be planned
against the demo's state or another client's.

**Hosted in the client's own AWS (on request):** the same steps with an AWS profile for their
account, and in their tfvars `create_ses_identity = true` plus `domain`/`ses_from` on a domain
whose DNS they control (the SES records then come in the same `dns_records` output).

**Removing a client:** `terraform workspace select acme`, then
`terraform destroy -var-file=../../clients/acme/terraform.tfvars -var=client=acme`, then delete
`/ssb-acme/*` in SSM, their Neon database and the workspace.

## CI

The `infra` job in `.github/workflows/ci.yml` runs `terraform fmt -check -recursive`,
`terraform init -backend=false`, `terraform validate`, `terraform test` (plus `tests/client/` in workspace `acme`) and a Trivy config
scan (HIGH/CRITICAL fails the build). It needs no AWS or Cloudflare credentials and never
plans or applies against a real account: `terraform test` mocks both providers (and points
`lambda_zip` at an existing file, so no bundle is needed).
`validate` passes without `dist-lambda/lambda.zip` because variables are unknown during
validation, so the file is never read.

## AWS permissions Terraform needs

Use this to replace AdministratorAccess on the `ssb` profile with a narrow deploy policy.
Region `eu-north-1`, account `<acct>`.

| Service | Actions | Resource |
| --- | --- | --- |
| STS | `sts:GetCallerIdentity` | `*` |
| KMS | `kms:DescribeKey` | `arn:aws:kms:eu-north-1:<acct>:key/*` (the `aws/ssm` key) |
| IAM | `iam:CreateRole`, `iam:GetRole`, `iam:DeleteRole`, `iam:UpdateRole`, `iam:UpdateAssumeRolePolicy`, `iam:TagRole`, `iam:UntagRole`, `iam:ListRolePolicies`, `iam:ListAttachedRolePolicies`, `iam:ListInstanceProfilesForRole`, `iam:PutRolePolicy`, `iam:GetRolePolicy`, `iam:DeleteRolePolicy` | `arn:aws:iam::<acct>:role/ssb-*` |
| IAM | `iam:PassRole` (condition `iam:PassedToService` = `lambda.amazonaws.com` or `scheduler.amazonaws.com`) | `arn:aws:iam::<acct>:role/ssb-*` |
| Lambda | `lambda:CreateFunction`, `lambda:GetFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionCode`, `lambda:UpdateFunctionConfiguration`, `lambda:DeleteFunction`, `lambda:ListVersionsByFunction`, `lambda:GetFunctionCodeSigningConfig`, `lambda:GetRuntimeManagementConfig`, `lambda:PutFunctionConcurrency`, `lambda:DeleteFunctionConcurrency`, `lambda:GetFunctionConcurrency`, `lambda:PutFunctionEventInvokeConfig`, `lambda:UpdateFunctionEventInvokeConfig`, `lambda:GetFunctionEventInvokeConfig`, `lambda:DeleteFunctionEventInvokeConfig`, `lambda:AddPermission`, `lambda:RemovePermission`, `lambda:GetPolicy`, `lambda:TagResource`, `lambda:UntagResource`, `lambda:ListTags` | `arn:aws:lambda:eu-north-1:<acct>:function:ssb`, `arn:aws:lambda:eu-north-1:<acct>:function:ssb-*` (client copies) |
| CloudWatch Logs | `logs:CreateLogGroup`, `logs:DeleteLogGroup`, `logs:PutRetentionPolicy`, `logs:DeleteRetentionPolicy`, `logs:ListTagsForResource`, `logs:TagResource`, `logs:UntagResource` | `arn:aws:logs:eu-north-1:<acct>:log-group:/aws/lambda/ssb*`, `arn:aws:logs:eu-north-1:<acct>:log-group:/aws/apigateway/ssb*` |
| CloudWatch Logs | `logs:DescribeLogGroups` | `*` |
| CloudWatch Logs (API access-log delivery) | `logs:CreateLogDelivery`, `logs:GetLogDelivery`, `logs:UpdateLogDelivery`, `logs:DeleteLogDelivery`, `logs:ListLogDeliveries`, `logs:PutResourcePolicy`, `logs:DescribeResourcePolicies` | `*` |
| API Gateway | `apigateway:GET`, `apigateway:POST`, `apigateway:PATCH`, `apigateway:PUT`, `apigateway:DELETE` | `arn:aws:apigateway:eu-north-1::/apis`, `arn:aws:apigateway:eu-north-1::/apis/*`, `arn:aws:apigateway:eu-north-1::/tags/*` |
| API Gateway (custom domains) | `apigateway:GET`, `apigateway:POST`, `apigateway:PATCH`, `apigateway:DELETE` | `arn:aws:apigateway:eu-north-1::/domainnames`, `arn:aws:apigateway:eu-north-1::/domainnames/*` |
| ACM | `acm:RequestCertificate` | `*` |
| ACM | `acm:DescribeCertificate`, `acm:DeleteCertificate`, `acm:ListTagsForCertificate`, `acm:AddTagsToCertificate`, `acm:RemoveTagsFromCertificate` | `arn:aws:acm:eu-north-1:<acct>:certificate/*` |
| SES | `ses:CreateEmailIdentity`, `ses:GetEmailIdentity`, `ses:DeleteEmailIdentity`, `ses:PutEmailIdentityDkimSigningAttributes`, `ses:PutEmailIdentityMailFromAttributes`, `ses:TagResource`, `ses:UntagResource`, `ses:ListTagsForResource` | `arn:aws:ses:eu-north-1:<acct>:identity/idanhaitner.dev` |
| EventBridge Scheduler | `scheduler:CreateSchedule`, `scheduler:GetSchedule`, `scheduler:UpdateSchedule`, `scheduler:DeleteSchedule` | `arn:aws:scheduler:eu-north-1:<acct>:schedule/default/ssb-*` |

Outside Terraform, the deploy and job scripts also need `lambda:InvokeFunction` on the function
and the `ssm:PutParameter`/`ssm:GetParameter` calls of `put-secrets.sh` (Task 42) on `/ssb/*`
and `/ssb-*/*`.
