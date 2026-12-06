# Gate C: setup steps for Idan

Everything here is done by Idan by hand (accounts, payment, keys). The unattended build never touches AWS,
creates accounts or buys anything (CLAUDE.md). Claude writes the Terraform and the deploy script; Idan runs
`terraform apply` from his Mac (or Claude runs it in a live session with Idan's explicit go-ahead).

Expected running cost: about $1-3/month plus the domain (~$10-12/year). AI spend stays capped (Anthropic
workspace limit, Voyage budget, the app's own daily cap per business).

**Never paste a key, password or connection string into a chat, an issue, a commit or the cloud routine's
environment.** Secrets go only into AWS SSM Parameter Store (step 6) from your own terminal.

Order: you can do steps 1-5 now, in parallel with the B2 build. Step 6 waits for the Gate C plan (Claude
writes `docs/plans/gate-c.md` for your approval after the B2 review).

---

## 1. AWS account (~20 min)

1. Sign up at <https://aws.amazon.com> (needs a card). If offered, pick the **Free** plan.
2. Root user: turn on **MFA** (IAM console > Security credentials > Assign MFA device). After this step, do not
   use the root user again except for billing.
3. Billing safety nets (Billing and Cost Management):
   - **Budgets > Create budget > Cost budget**, $5/month, email alerts at 50% and 100% (actual) and 100%
     (forecasted). The first two budgets are free.
   - **Billing preferences**: turn on "Receive Free Tier usage alerts".
4. Region (decided 2026-12-04): **AWS eu-north-1 (Stockholm)**, with the Neon database in **Frankfurt**
   (Neon has no Stockholm region). Every AWS service we use exists in eu-north-1.
5. Day-to-day login without long-lived keys (IAM Identity Center):
   - Console > **IAM Identity Center** > Enable (in your chosen region).
   - **Users** > Add user (e.g. `idan`), with your email. Accept the invite email, set a password, and turn on MFA.
   - **Permission sets** > Create > predefined **AdministratorAccess** (fine for a single-person account used
     only from your Mac; Claude's plan will list the narrower permissions Terraform actually needs).
   - **AWS accounts** > select your account > Assign users > `idan` + that permission set.
   - Copy the **AWS access portal URL** (looks like `https://d-xxxxxxxxxx.awsapps.com/start`).

## 2. Tools on your Mac (~5 min)

```sh
brew install awscli
brew tap hashicorp/tap && brew install hashicorp/tap/terraform
aws configure sso          # start URL = the portal URL; region = your region; profile name: ssb
aws sts get-caller-identity --profile ssb   # should print your account id
```
Later logins: `aws login --profile ssb` (short-lived credentials, nothing stored for long).

## 3. Neon database (~10 min)

1. Sign up at <https://neon.tech> (GitHub login is fine). Stay on the **Free** plan.
2. **Create project**: name `secure-support-bot`, latest Postgres, region **AWS Europe Central 1 (Frankfurt)**.
3. In the **SQL Editor** run: `CREATE EXTENSION IF NOT EXISTS vector;` (the app needs pgvector).
4. **Connect** > copy the **pooled** connection string (host contains `-pooler`, ends with `sslmode=require`).
   Keep it in your password manager; it goes into SSM in step 6, nowhere else.

## 4. Domain (~10 min, ~$10-12/year)

1. Done: **idanhaitner.dev** (Cloudflare). Planned hosts: `chatbot-api.idanhaitner.dev` (API), `chatbot-demo.idanhaitner.dev`
   (demo sites). Recommended now: enable DNSSEC, keep the transfer lock and auto-renew on.
2. Leave DNS at Cloudflare (free). Do not add records yet. The Gate C plan will give you the exact records:
   certificate validation, `chat.` for the API, `demo.` for the demo sites, and the SES DKIM/SPF/DMARC records.
3. Optional, saves you typing records: **My Profile > API Tokens > Create token** > template "Edit zone DNS",
   limited to this one zone. Keep it local (step 6); Terraform can then create the records itself.

## 5. AI keys for the live demo (~5 min)

1. **Anthropic Console**: create a second workspace `ssb-demo` with a **$5/month** spend limit and an API key
   in it. Public traffic then can never eat the build workspace's budget, and you can revoke it alone.
2. **Voyage AI**: create a second API key named `ssb-prod` (the $5/month account budget still applies).

## 6. Put the secrets into AWS (after the Gate C plan is approved, ~5 min)

`scripts/put-secrets.sh` prompts for each value without echoing it and stores it as an SSM `SecureString`
under `/ssb/` in eu-north-1. Values never go on a command line or into a log: each one passes through a
private temporary file (mode 600, deleted on exit). Run it **before the first `terraform apply`** (the
`aws/ssm` KMS key Terraform looks up only exists after the first SecureString is written).
```sh
aws login --profile ssb
./scripts/put-secrets.sh --profile ssb
```
It asks for, in order:
- the Anthropic API key from the `ssb-demo` workspace (`/ssb/CHATBOT_ANTHROPIC_API_KEY`)
- the Voyage `ssb-prod` key (`/ssb/VOYAGE_API_KEY`)
- the Neon **pooled** connection string (`/ssb/DATABASE_URL`; the script checks it contains `-pooler` and
  `sslmode=require`)
- the demo owner email for handoffs and digests (`/ssb/DEMO_OWNER_EMAIL`)
- optional: a Slack incoming webhook for the `pagestack` demo (`/ssb/SLACK_WEBHOOK_PAGESTACK`, must start with
  `https://hooks.slack.com/services/`); leave it empty to skip

`VISITOR_HASH_SECRET` is generated by the script (`openssl rand -hex 32`) only when `/ssb/VISITOR_HASH_SECRET`
does not exist yet; you never see it, and re-runs keep it. On a re-run, an empty answer keeps the stored value,
so you can rotate one key alone.

**The Cloudflare token is not stored in SSM.** It stays local: `export CLOUDFLARE_API_TOKEN=...` in the shell
where you run `./scripts/deploy.sh --profile ssb` (and only if you set `cloudflare_zone_id` in
`infra/terraform/terraform.tfvars`). The deploy order is in `infra/README.md`.

## 7. SES email (after the domain records are in, ~5 min + AWS wait)

1. Terraform creates the SES domain identity; you (or Terraform, with the Cloudflare token) add the DKIM
   records it prints.
2. SES console > **Account dashboard > Request production access** (use case: "transactional emails to a
   business owner and visitors who ask for a reply; low volume"). AWS answers in about a day. Until then SES
   only sends to addresses you verify, which is enough for your own testing.

## 8. Tell Claude (non-secret values only)

In a chat or by editing STATE.md, give:
- the AWS CLI profile name (`ssb`) (region and domain are already recorded)
- whether you created the Cloudflare token (yes/no)

Then set `status: RUNNING` and `gate: C` in STATE.md. Claude writes the Terraform, the deploy script and the
live-site checks without touching AWS, and stops with the exact `terraform apply` command for you to run.
