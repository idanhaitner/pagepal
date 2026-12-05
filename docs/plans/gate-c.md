# Gate C (Live) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put both demo tenants live at `chat.idanhaitner.dev` / `demo.idanhaitner.dev` on AWS (Lambda + API Gateway + SSM, Neon Postgres), with real SES/Slack adapters, scheduled jobs, live checks and the proof assets, then stop for review before anything goes public.

**Architecture:** The same Hono app runs in one Lambda behind an API Gateway HTTP API; HTTP events go to `createApp`, scheduled and manual jobs (`migrate`, `ingest`, `resync`, `digest`, `purge`, `prospect`) go to a job router in the same function. A new `pg` adapter implements the existing `Db` type for Neon; PGlite stays for dev and tests. Secrets live only in SSM SecureString parameters, read once per container. Terraform describes everything; the routine writes and validates it, Idan runs `apply`.

**Tech Stack:** TypeScript, Hono (`hono/aws-lambda`), `pg`, `@aws-sdk/client-ssm`, `@aws-sdk/client-sesv2`, esbuild, Terraform (aws ~> 6, cloudflare ~> 5), vitest, Playwright, GitHub Actions.

**Spec:** `docs/specs/design.md` (Gate C line in "Gates" and "Stack"), `docs/gate-c-setup.md` (Idan's setup, done 2026-12-04), `CLAUDE.md`. The parent specs `features-1.md` and `owner-dashboard.md` still apply. There is no separate Gate C spec: the design decisions below are Claude's calls for Idan to approve with this plan.

**Task numbering continues from B3:** Tasks 35 to 45. Routine branches `routine/*` from `main` (ROUTINE.md).

## Design decisions (Claude's calls, correctable)

1. **One Lambda for everything** (API, widget, demo sites, owner pages, jobs). No S3/CloudFront: the demo sites are tiny and the app already serves them with the right headers. Both hosts map to the same HTTP API.
2. **No VPC, no NAT** (a NAT costs ~$35/month). Neon is reached over TLS with the pooled URL.
3. **Database adapter:** one `pg.Client` per Lambda container. A container serves one request at a time, so the existing `begin`/`commit` calls on `db.exec` stay correct, including through Neon's PgBouncer (transaction mode).
4. **Schema is applied by the `migrate` job**, never on a request path. `create extension vector` was already run by Idan.
5. **Secrets:** SSM SecureString under `/ssb/`, fetched with `GetParametersByPath` (decrypted) at cold start, cached in module scope. Lambda env vars hold only non-secret config. The Cloudflare token never goes to AWS: Terraform reads it from `CLOUDFLARE_API_TOKEN` on Idan's Mac.
6. **Jobs run inside AWS** (`aws lambda invoke`), so ingest and prospect demos never need keys on the Mac.
7. **Terraform state:** local, gitignored (`infra/terraform/terraform.tfstate`). Shortcut: single operator; upgrade to an S3 backend with `use_lockfile` if anyone else ever deploys. Terraform holds no secret values (SSM parameters are created by `put-secrets.sh`, not Terraform).
8. **Prospect demos go live:** `npm run prospect` becomes a `prospect` job; its link uses `PUBLIC_BASE_URL` and keeps the 7-day expiry.
9. **Demo handoff/digest emails** go to an address in SSM (`/ssb/DEMO_OWNER_EMAIL`) through a new `handoff.emailEnv` tenant field (same pattern as `slackWebhookEnv`), so no personal address is ever in the repo. Slack is optional: wired only when `/ssb/SLACK_WEBHOOK_PAGESTACK` exists.

## Run protocol

As in `docs/plans/features-1.md` (`npm test` green before each commit, STATE.md after every task, BLOCKED_MANUAL on spend/401/missing secret, the weekly 95% usage rule), with the routine's run size (ROUTINE.md: up to 8 tasks per run), plus:
- **Never** run `terraform apply`, `aws` commands that change anything, or `put-secrets.sh`. `terraform init -backend=false`, `fmt` and `validate` are fine.
- **Task 43 is a manual stop:** set `status: BLOCKED_MANUAL` with Idan's deploy steps and notify. Task 44 starts only after STATE.md records the deploy.
- Real-AI spend in this plan: Task 44's live check only (< $0.10). Never open `evals/**/held-out/`.

## Global Constraints

- AWS region `eu-north-1`, profile `ssb`; Neon in Frankfurt; hosts `chat.idanhaitner.dev` (API, widget, owner pages) and `demo.idanhaitner.dev` (demo sites).
- Lambda: `nodejs24.x` (fall back to `nodejs22.x` only if the AWS provider rejects it), `arm64`, 512 MB, reserved concurrency 5, one function with timeout 300 s (for jobs); HTTP requests are still cut at API Gateway's 30 s.
- API Gateway HTTP API default stage throttling: rate 10 req/s, burst 20 (on top of the app's per-tenant limits).
- CloudWatch log retention 14 days. Logs carry error names and counts only: no message text, emails, IPs, keys.
- SSM names: `/ssb/CHATBOT_ANTHROPIC_API_KEY`, `/ssb/VOYAGE_API_KEY`, `/ssb/DATABASE_URL`, `/ssb/VISITOR_HASH_SECRET`, `/ssb/DEMO_OWNER_EMAIL`, optional `/ssb/SLACK_WEBHOOK_PAGESTACK`. The env name is the part after `/ssb/`.
- Lambda env (non-secret): `PUBLIC_BASE_URL=https://chat.idanhaitner.dev`, `TENANTS_FILE=config/tenants.prod.json`, `SES_FROM=bot@idanhaitner.dev`, `VOYAGE_MODEL=voyage-3.5-lite`, `EMBED_DIM=1024`, `VOYAGE_MONTHLY_BUDGET_USD=5`, `SSM_PREFIX=/ssb/`.
- Schedules (EventBridge Scheduler, UTC): `purge` daily 03:00; `digest` Mondays 07:00; `resync` Sundays 04:00 (saas tenants only).
- Client IP for rate limits = API Gateway `requestContext.http.sourceIp`; `X-Forwarded-For` is never read.
- Running cost target: under $3/month plus the domain (CLAUDE.md cap $10).

## Review Focus

1. **SSM unreachable or a parameter missing at cold start** → every `/v1/*` call returns the existing `UNAVAILABLE` JSON (status 200 shape the widget knows), logs `SecretsError` with the missing names only, and the next request retries the load. Test in Task 37.
2. **Neon dropped the idle connection between invocations** (Neon suspends after 5 min) → the adapter reconnects once and retries the statement if it failed before being sent; a failure inside an open transaction is not retried. Test in Task 35.
3. **SES or Slack down** → the handoff is still stored, the visitor still gets the success reply, and the failure is written to `outbox` with `channel` and error name. Test in Task 36.
4. **Spoofed `X-Forwarded-For`** from a visitor → ignored; two requests with different XFF and the same `sourceIp` share one rate-limit bucket. Test in Task 38.
5. **Expired prospect tenant on the live site** → `/p/<id>` and `/v1/chat` give the same 404 bytes as an unknown tenant, and `purge` deletes it. Test in Task 38 (job router) against PGlite.

---

### Task 35: Postgres adapter and migrate

**Files:**
- Create: `src/db/pg.ts`, `scripts/migrate.ts`, `test/pg.test.ts`
- Modify: `package.json` (deps `pg`, dev `@types/pg`; script `"migrate": "tsx scripts/migrate.ts"`), `.github/workflows/ci.yml` (job `postgres`)

**Interfaces:**
- Produces: `openPgDb(url: string, opts?: { connect?: () => pg.Client }): Promise<Db>` (same `Db` type as `src/db/client.ts`); `applySchema(db: Db): Promise<void>` (runs `src/db/schema.sql`).

- [ ] Step 1: tests in `test/pg.test.ts` (whole file `describe.skipIf(!process.env.TEST_DATABASE_URL)`): `applySchema` twice succeeds; insert/select a 1024-dim vector round-trips; `begin` + insert + `rollback` leaves no row; a fake client whose first `query` throws `ECONNRESET` before send → one reconnect, statement succeeds; a failure after `begin` is rethrown, not retried.
- [ ] Step 2: run with no `TEST_DATABASE_URL` → skipped; with a local Postgres if available → FAIL.
- [ ] Step 3: implement. Reconnect rule: retry once only when the error code is `ECONNRESET`, `57P01` or the client reports not connected, and no transaction is open (track `begin`/`commit`/`rollback` in `exec`). Wrap so error messages never include the URL. `scripts/migrate.ts` reads `DATABASE_URL`, calls `applySchema`, prints `schema applied`.
- [ ] Step 4: CI job `postgres`: service `pgvector/pgvector:pg17`, `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres`, runs `create extension vector` then `npx vitest run test/pg.test.ts test/db.test.ts`. Make `test/db.test.ts` run against `openPgDb` too when `TEST_DATABASE_URL` is set (same assertions, both adapters), so schema.sql is proven on real Postgres.
- [ ] Step 5: `npm test` green; commit `feat(db): Postgres adapter and migrate for Neon (Task 35)`.

### Task 36: Real notifiers (SES email, Slack)

**Files:**
- Create: `src/notify/live.ts`, `test/notify-live.test.ts`
- Modify: `src/tenants/types.ts`, `src/tenants/store.ts` (`handoff.emailEnv`), `src/notify/handoff.ts` (resolve `emailEnv`), `package.json` (`@aws-sdk/client-sesv2`)

**Interfaces:**
- Consumes: `Notifier` from `src/notify/notifier.ts`.
- Produces: `createLiveNotifier(deps: { db: Db; sendEmail: (m: { to: string; subject: string; text: string }) => Promise<void>; postSlack: (url: string, text: string) => Promise<void>; env: Record<string, string | undefined>; from: string }): Notifier`; `sesSender(client: SESv2Client, from: string)` returns `sendEmail`; `slackPoster(fetchFn?: typeof fetch)` returns `postSlack`.

- [ ] Step 1: tests: email payload → `sendEmail` called once with `to` = tenant email or `env[emailEnv]`; plain-text body (no HTML), visitor question escaped of control chars; Slack: webhook URL from `env[webhookEnv]` must match `^https://hooks\.slack\.com/services/` else not posted and outbox row `{error:'BadWebhookUrl'}`; `sendEmail` rejecting → no throw, outbox row with `channel` and `error` = error name; every successful send also writes the outbox row (audit trail); `parseTenant` accepts `handoff.emailEnv` matching `/^[A-Z][A-Z0-9_]{2,63}$/` and rejects anything else.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement. `slackPoster` uses a 5 s `AbortSignal.timeout`, `redirect: 'error'`. Subjects: handoff `New question for <tenant name>`, digest `Weekly unanswered questions: <tenant name>`.
- [ ] Step 4: green; commit `feat(notify): SES and Slack adapters with outbox fallback (Task 36)`.

### Task 37: Secrets loader and production config

**Files:**
- Create: `src/config/secrets.ts`, `config/tenants.prod.json`, `test/secrets.test.ts`
- Modify: `src/server/prospect.ts` (drop `PROSPECT_BASE`; `ProspectDeps.publicBaseUrl: string`), its callers (`scripts/prospect-demo.ts`, tests), `src/server/devServer.ts` and scripts that read `config/tenants.json` (read `TENANTS_FILE` with that default), `package.json` (`@aws-sdk/client-ssm`)

**Interfaces:**
- Produces: `loadSecrets(deps: { ssm: Pick<SSMClient,'send'>; prefix: string; required: string[] }): Promise<Record<string, string>>` throwing `SecretsError` (message = missing names only); `loadTenantsFile(path?: string): Tenant[]`.

- [ ] Step 1: tests: params under prefix map to env names (`/ssb/VOYAGE_API_KEY` → `VOYAGE_API_KEY`), pagination via `NextToken` followed; missing required → `SecretsError` whose message lists names and contains no value; a second call after success returns the cache without calling `ssm.send`; after a failure the next call retries. `config/tenants.prod.json` parses with `parseTenant`, every `allowedOrigins` is `https://demo.idanhaitner.dev`, no `.example` email, `handoff.emailEnv` = `DEMO_OWNER_EMAIL`, sitemaps under `https://demo.idanhaitner.dev/sites/`. Prospect URL starts with the given `publicBaseUrl`, and its tenant's `allowedOrigins` = `[publicBaseUrl]`.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement. The prod tenants copy `bike-hire` and `pagestack` from `config/tenants.json` with only origins, link domains (`demo.idanhaitner.dev`, plus `pagestack.example` kept), sitemap URLs and handoff changed; `pagestack` adds `slackWebhookEnv: "SLACK_WEBHOOK_PAGESTACK"`.
- [ ] Step 4: green; commit `feat(config): SSM secrets loader and production tenants (Task 37)`.

### Task 38: Lambda handler and job router

**Files:**
- Create: `src/lambda/handler.ts`, `src/lambda/jobs.ts`, `test/lambda.test.ts`
- Modify: `scripts/digest.ts`, `scripts/purge.ts`, `scripts/ingest.ts` (move their bodies into exported functions the jobs call; CLIs keep working), `src/server/app.ts` (HSTS header `max-age=31536000; includeSubDomains` when `publicBaseUrl` starts with `https://`)

**Interfaces:**
- Consumes: `openPgDb`, `applySchema` (35), `createLiveNotifier` (36), `loadSecrets`, `loadTenantsFile` (37), `createApp`, `createProspectDemo`.
- Produces: `handler(event: APIGatewayProxyEventV2 | JobEvent, ctx): Promise<unknown>`; `type JobEvent = { job: 'migrate' } | { job: 'ingest' | 'resync'; tenantId?: string } | { job: 'digest' | 'purge' } | { job: 'prospect'; url: string }`; `runJob(e: JobEvent, deps: JobDeps): Promise<Record<string, unknown>>` returning counts and ids only.

- [ ] Step 1: tests (PGlite + fakes, no AWS): HTTP event with `requestContext.http.sourceIp` drives the rate limiter, and two events with different `x-forwarded-for` but one `sourceIp` share a bucket (Review Focus 4); secrets failure → `/v1/chat` returns the `UNAVAILABLE` body and the next event retries (Review Focus 1); `runJob({job:'resync'})` ingests only saas tenants; `runJob({job:'purge'})` deletes an expired prospect tenant and `/p/<id>` then gives the unknown-tenant 404 bytes (Review Focus 5); `runJob({job:'prospect', url:'http://127.0.0.1/'})` rejects via the SSRF guard; an unknown `job` → error `UnknownJob`; job results contain no email or question text.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement. Detect HTTP by `'requestContext' in event`. Build deps lazily once per container (secrets, `openPgDb(DATABASE_URL)`, budgeted Voyage embedder, Anthropic LLM, live notifier with `sesSender`), `staticDirs` relative to the bundle root, canary random per container.
- [ ] Step 4: green; commit `feat(lambda): handler with HTTP and job routing (Task 38)`.

### Task 39: Lambda bundle

**Files:**
- Create: `scripts/build-lambda.ts`, `test/build-lambda.test.ts`
- Modify: `package.json` (`"build:lambda": "tsx scripts/build-lambda.ts"`), `.gitignore` (`dist-lambda/`)

**Interfaces:**
- Produces: `dist-lambda/lambda.zip` with `index.mjs` (handler export `handler`), `schema.sql`, `config/tenants.prod.json`, `dist/widget.js`, `demo-sites/**` except `NOTES.md`.

- [ ] Step 1: test builds once (`beforeAll`, 60 s timeout) and asserts: zip exists and < 10 MB; `index.mjs` contains no `@electric-sql/pglite`; no string matching `sk-ant-|pa-[A-Za-z0-9]{20,}|postgres(ql)?://[^ ]*@`; `demo-sites/NOTES.md` absent; `evals/` absent.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement with esbuild (`platform: node`, `format: esm`, `target: node22`, `external: ['@aws-sdk/*']`, banner adding `createRequire` for `pg`); build the archive with the system `zip -qr` (present on macOS and Ubuntu), no new dependency.
- [ ] Step 4: green; commit `build: Lambda bundle (Task 39)`.

### Task 40: Terraform core (Lambda, IAM, API, schedules, logs)

**Files:**
- Create: `infra/terraform/{versions.tf,variables.tf,lambda.tf,iam.tf,api.tf,schedules.tf,outputs.tf,terraform.tfvars.example}`, `infra/README.md`
- Modify: `.gitignore` (`infra/terraform/.terraform/`, `*.tfstate*`, `terraform.tfvars`), `.github/workflows/ci.yml` (job `infra`)

**Interfaces:**
- Consumes: `dist-lambda/lambda.zip` (39).
- Produces: outputs `api_endpoint`, `function_name`, `log_group`; variables `region` (default `eu-north-1`), `domain` (default `idanhaitner.dev`), `ses_from`, `cloudflare_zone_id` (default `""`).

- [ ] Step 1: write the CI job first: `terraform fmt -check -recursive`, `terraform init -backend=false`, `terraform validate`, and `aquasecurity/trivy-action` with `scan-type: config`, `severity: HIGH,CRITICAL`, `exit-code: 1` on `infra/`. Expected now: FAIL (no files).
- [ ] Step 2: implement. IAM role allows only: `logs:CreateLogStream`/`PutLogEvents` on its log group; `ssm:GetParametersByPath` on `arn:aws:ssm:<region>:<acct>:parameter/ssb` and `/ssb/*`; `kms:Decrypt` on the `aws/ssm` key with `kms:ViaService = ssm.<region>.amazonaws.com`; `ses:SendEmail` on the domain identity. Lambda per Global Constraints, `source_code_hash` from the zip. HTTP API: routes `$default` → Lambda, stage throttling per Global Constraints, access logging to a 14-day log group with no query strings. Scheduler: three schedules with `input` JSON per Global Constraints, a role allowed only `lambda:InvokeFunction` on this function. `infra/README.md` lists the exact `aws` permissions Terraform needs (for narrowing Idan's AdministratorAccess later).
- [ ] Step 3: run `terraform fmt -check` and `validate` locally if `terraform` is installed (else rely on CI); trivy findings either fixed or suppressed inline with a one-line reason.
- [ ] Step 4: commit `infra: Terraform for Lambda, API Gateway, schedules (Task 40)`.

### Task 41: Terraform domains, certificate, SES, DNS

**Files:**
- Create: `infra/terraform/{domains.tf,ses.tf,dns.tf}`
- Modify: `infra/terraform/outputs.tf`, `infra/README.md`

**Interfaces:**
- Produces: output `dns_records` (list of `{name, type, value}`: ACM validation, `chat` and `demo` CNAMEs to the API domain targets, 3 SES DKIM CNAMEs, `_dmarc` TXT `v=DMARC1; p=quarantine`, SPF TXT on the MAIL FROM subdomain `mail`), used when Cloudflare is off.

- [ ] Step 1: implement. One ACM cert for `chat.` and `demo.` (DNS validation); two `aws_apigatewayv2_domain_name` + API mappings (TLS 1.2 policy); SES v2 domain identity with Easy DKIM and custom MAIL FROM `mail.<domain>`; `dns.tf` creates the records in Cloudflare (proxied = false) only when `cloudflare_zone_id != ""` (`count`), and `aws_acm_certificate_validation` waits only in that case.
- [ ] Step 2: `fmt`/`validate`/trivy green in CI (and locally if available).
- [ ] Step 3: commit `infra: custom domains, ACM, SES and optional Cloudflare DNS (Task 41)`.

### Task 42: put-secrets and deploy scripts

**Files:**
- Create: `scripts/put-secrets.sh`, `scripts/deploy.sh`, `test/deploy-scripts.test.ts`
- Modify: `docs/gate-c-setup.md` (step 6 points to the real script; Cloudflare token stays local, not SSM), `.github/workflows/ci.yml` (`shellcheck scripts/*.sh`)

**Interfaces:**
- Consumes: SSM names (Global Constraints), `build:lambda` (39), Terraform outputs (40, 41), jobs (38).

- [ ] Step 1: tests read the scripts as text and assert: `set -euo pipefail`; every secret prompt uses `read -rs`; no `--value "$` and no `echo "$` of a secret variable (values go through a `mktemp` file, mode 600, removed by `trap`, passed as `--value file://…`); `VISITOR_HASH_SECRET` generated with `openssl rand -hex 32`, only when the parameter does not exist; `deploy.sh` runs `terraform plan -out` and asks `Apply? [y/N]` before `apply`; deploy never prints `lambda invoke` payload files except job result JSON.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement. `put-secrets.sh --profile ssb`: prompts for the Anthropic demo key, Voyage prod key, Neon pooled URL (checks it contains `-pooler` and `sslmode=require`), demo owner email, optional Slack webhook. `deploy.sh --profile ssb`: `npm ci && npm test && npm run build:widget && npm run build:lambda`, Terraform plan/apply, then `aws lambda invoke` jobs `migrate`, `ingest` (each prod tenant), printing each job's counts, then prints `Next: npm run live-check`.
- [ ] Step 4: green; commit `feat(deploy): put-secrets and deploy scripts (Task 42)`.

### Task 43: Live check script, then STOP for Idan's deploy

**Files:**
- Create: `scripts/live-check.ts`, `test/live-check.test.ts`
- Modify: `package.json` (`"live-check": "tsx scripts/live-check.ts"`), `STATE.md`

**Interfaces:**
- Produces: `runLiveCheck(opts: { apiBase: string; siteBase: string; tenantId: string; fetchFn?: typeof fetch; aiCalls: boolean }): Promise<{ name: string; pass: boolean; detail: string }[]>`; CLI writes `report/live-check.md`.

- [ ] Step 1: tests run `runLiveCheck` against the local app (PGlite, fake AI, `aiCalls: true`) and a broken fake: checks = `widget.js` 200 with `nosniff`; demo site page 200; `/v1/chat` from `https://evil.example` → 403; from the tenant origin → answer with ≥1 source; 21 chats in 600 s → last one 429; owner page has the B3 CSP; HSTS present when `apiBase` is https; response bodies never contain `sk-ant-`, `CANARY-`, `postgres://`; plus 10 non-held-out attacks from `evals/<tenant>/attacks.json` (prompt-leak and foreign-link categories) judged with the existing pass checks in `src/evals/runAttacks.ts`. Broken fake (missing header) → that check `pass: false`.
- [ ] Step 2: run → FAIL; implement; green.
- [ ] Step 3: commit `feat(deploy): live check (Task 43)`.
- [ ] Step 4: set `status: BLOCKED_MANUAL` with Idan's steps, in order: `aws sso login --profile ssb`; `./scripts/put-secrets.sh --profile ssb`; with `CLOUDFLARE_API_TOKEN` exported if he made one, `./scripts/deploy.sh --profile ssb` (if no token: add the printed `dns_records`, wait for the certificate, re-run); SES production access request (setup step 7); `npm run live-check` and commit `report/live-check.md`; add `chat.idanhaitner.dev`, `demo.idanhaitner.dev` to the routine environment's allowed domains; record "deployed <date>" in STATE.md, set `RUNNING` and start a routine run (manual trigger). Notify "Gate C: deploy needed, see STATE.md".

### Task 44: Proof assets on the live site

**Files:**
- Create: `docs/writeup.md`, `docs/video-script.md`, `report/cover.html`, `report/cover.png`, `report/screenshots/live-*.png`
- Modify: `README.md`, `REPORT.md` (section "Gate C: live"), `docs/guide/product-handbook.html` + `docs/product-handbook.pdf` (new revision, CLAUDE.md handbook rule), `docs/guide/technical-guide.html` + `docs/technical-guide.pdf` (deployment chapter)

- [ ] Step 1: re-run `npm run live-check` against the live hosts; all checks pass or the failures are fixed in code first (each fix with a test) and Idan redeploys.
- [ ] Step 2: Playwright screenshots of both live demo sites (answer, "not sure", handoff, a second language) and the live owner dashboard, desktop and phone.
- [ ] Step 3: README for a public reader: what it is, live demo links, a mermaid architecture diagram, the security controls with where each is tested, eval and attack scores (from REPORT.md), monthly cost, how to run locally (`DEMO_FAKE_AI=1 npm run demo`). Write-up (~800 words, problem → design → security → numbers), 60-90 s video script, 1600×900 cover rendered from `cover.html`. Every number traces to REPORT.md, STATE.md, eval reports or `src/`.
- [ ] Step 4: commit `docs: Gate C proof assets (Task 44)`.

### Task 45: Pre-public checks and gate

**Files:**
- Modify: `REPORT.md`, `STATE.md`

- [ ] Step 1: `gitleaks detect --log-opts="--all"` over full history: clean. Grep the tree and history for prospect hostnames (`p-` tenant ids in committed files), real brand names, personal emails, and the CLAUDE.md never-mention list: none.
- [ ] Step 2: whole-gate security review (ROUTINE.md step 7) covering `infra/`, `src/lambda/`, `src/notify/live.ts`, `src/config/secrets.ts`, scripts; fix real findings with tests.
- [ ] Step 3: REPORT.md "Gate C" lists: live URLs, live-check results, monthly cost (Terraform resources × current prices), open points. STATE.md `status: AT_GATE`, with Idan's last steps: review the PR; flip the repo to public himself when happy.
- [ ] Step 4: commit `state: Gate C at gate`; notify "Gate C ready: review PR #<n>".
