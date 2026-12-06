# infra

Terraform for the live (Gate C) deployment: one Lambda behind an API Gateway HTTP API,
EventBridge Scheduler jobs, CloudWatch logs, and least-privilege IAM. Region `eu-north-1`.

Terraform holds **no secret values**. Secrets live in SSM SecureString parameters under
`/ssb/`, written by `scripts/put-secrets.sh`; the Lambda reads them at cold start.

## What it creates (Task 40)

| File | Resources |
| --- | --- |
| `lambda.tf` | Function `ssb` (`nodejs24.x`, arm64, 512 MB, timeout 300 s, reserved concurrency 5, handler `index.handler`), log group `/aws/lambda/ssb` (14 days), async invoke config (no automatic retries), API Gateway invoke permission |
| `iam.tf` | Role `ssb-lambda` (own log streams, `ssm:GetParametersByPath` on `/ssb` and `/ssb/*`, `kms:Decrypt` on the `aws/ssm` key via SSM only, `ses:SendEmail` on the domain identity from `ses_from` only); role `ssb-scheduler` (`lambda:InvokeFunction` on `ssb` only) |
| `api.tf` | HTTP API `ssb`, `$default` route to the Lambda, `$default` stage with throttling rate 10 / burst 20, access log group `/aws/apigateway/ssb` (14 days; no IP, user agent or query string) |
| `schedules.tf` | `ssb-purge` daily 03:00 UTC, `ssb-digest` Mondays 07:00 UTC, `ssb-resync` Sundays 04:00 UTC, each sending `{"job":"<name>"}` |
| `outputs.tf` | `api_endpoint`, `function_name`, `log_group` |

Expected cost at demo traffic: well under $3/month (Lambda, HTTP API and Scheduler stay in or
near the free tier; logs are small and kept 14 days; no NAT, VPC, X-Ray or KMS CMK).

## Order of operations (Idan, on the Mac)

1. `scripts/put-secrets.sh` first: the `aws/ssm` KMS key that Terraform looks up only exists
   after the first SecureString parameter is written.
2. `npm run build:lambda` (writes `dist-lambda/lambda.zip`, which `lambda.tf` reads).
3. `cd infra/terraform && cp terraform.tfvars.example terraform.tfvars` (gitignored), adjust.
4. `terraform init`, then `terraform plan -out tf.plan`, review, `terraform apply tf.plan`.
   Commit `.terraform.lock.hcl` after the first init; to make it valid on CI too, run
   `terraform providers lock -platform=darwin_arm64 -platform=linux_amd64`.

State is local (`terraform.tfstate`, gitignored). Single operator; move to an S3 backend with
`use_lockfile` if anyone else ever deploys.

SES note: while the account is in the SES sandbox, SES also checks `ses:SendEmail` against the
verified *recipient* identity. If sends fail with AccessDenied on a recipient identity, either
leave the sandbox (production access) or add that identity's ARN to the `SendMailFromDomain`
statement in `iam.tf` locally.

## CI

The `infra` job in `.github/workflows/ci.yml` runs `terraform fmt -check -recursive`,
`terraform init -backend=false`, `terraform validate` and a Trivy config scan
(HIGH/CRITICAL fails the build). It needs no AWS credentials and never plans or applies.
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
| Lambda | `lambda:CreateFunction`, `lambda:GetFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionCode`, `lambda:UpdateFunctionConfiguration`, `lambda:DeleteFunction`, `lambda:ListVersionsByFunction`, `lambda:GetFunctionCodeSigningConfig`, `lambda:GetRuntimeManagementConfig`, `lambda:PutFunctionConcurrency`, `lambda:DeleteFunctionConcurrency`, `lambda:GetFunctionConcurrency`, `lambda:PutFunctionEventInvokeConfig`, `lambda:UpdateFunctionEventInvokeConfig`, `lambda:GetFunctionEventInvokeConfig`, `lambda:DeleteFunctionEventInvokeConfig`, `lambda:AddPermission`, `lambda:RemovePermission`, `lambda:GetPolicy`, `lambda:TagResource`, `lambda:UntagResource`, `lambda:ListTags` | `arn:aws:lambda:eu-north-1:<acct>:function:ssb` |
| CloudWatch Logs | `logs:CreateLogGroup`, `logs:DeleteLogGroup`, `logs:PutRetentionPolicy`, `logs:DeleteRetentionPolicy`, `logs:ListTagsForResource`, `logs:TagResource`, `logs:UntagResource` | `arn:aws:logs:eu-north-1:<acct>:log-group:/aws/lambda/ssb*`, `arn:aws:logs:eu-north-1:<acct>:log-group:/aws/apigateway/ssb*` |
| CloudWatch Logs | `logs:DescribeLogGroups` | `*` |
| CloudWatch Logs (API access-log delivery) | `logs:CreateLogDelivery`, `logs:GetLogDelivery`, `logs:UpdateLogDelivery`, `logs:DeleteLogDelivery`, `logs:ListLogDeliveries`, `logs:PutResourcePolicy`, `logs:DescribeResourcePolicies` | `*` |
| API Gateway | `apigateway:GET`, `apigateway:POST`, `apigateway:PATCH`, `apigateway:PUT`, `apigateway:DELETE` | `arn:aws:apigateway:eu-north-1::/apis`, `arn:aws:apigateway:eu-north-1::/apis/*`, `arn:aws:apigateway:eu-north-1::/tags/*` |
| EventBridge Scheduler | `scheduler:CreateSchedule`, `scheduler:GetSchedule`, `scheduler:UpdateSchedule`, `scheduler:DeleteSchedule` | `arn:aws:scheduler:eu-north-1:<acct>:schedule/default/ssb-*` |

Outside Terraform, the deploy and job scripts also need `lambda:InvokeFunction` on the function
and the `ssm:PutParameter`/`ssm:GetParameter` calls of `put-secrets.sh` (Task 42).
