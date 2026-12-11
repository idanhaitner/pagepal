locals {
  # "ssb" for the demo, "ssb-<client>" for a client copy: every resource name and the SSM path.
  name            = var.client == "" ? "ssb" : "ssb-${var.client}"
  lambda_zip_path = "${path.module}/${var.lambda_zip}"
  # Non-secret config only. Secrets are read from SSM (/<name>/*) at cold start.
  lambda_env = merge({
    PUBLIC_BASE_URL              = "https://${local.hosts.chat}"
    TENANTS_FILE                 = "config/tenants.prod.json"
    SES_FROM                     = var.ses_from
    VOYAGE_MODEL                 = "voyage-3.5-lite"
    EMBED_DIM                    = "1024"
    VOYAGE_MONTHLY_BUDGET_USD    = "5"
    ANTHROPIC_MONTHLY_BUDGET_USD = tostring(var.anthropic_monthly_budget_usd)
    SSM_PREFIX                   = "/${local.name}/"
  }, contains(keys(local.hosts), "demo") ? { DEMO_BASE_URL = "https://${local.hosts.demo}" } : {})
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "app" {
  function_name = local.name
  description   = "PagePal: HTTP API, widget, demo sites and scheduled jobs"
  role          = aws_iam_role.lambda.arn

  filename         = local.lambda_zip_path
  source_code_hash = filebase64sha256(local.lambda_zip_path)
  handler          = "index.handler"
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]

  memory_size = 512
  # Jobs (ingest, resync, digest) need the long timeout; HTTP is still cut at API Gateway's 30 s.
  timeout                        = 300
  reserved_concurrent_executions = var.reserved_concurrency

  environment {
    variables = local.lambda_env
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.lambda.name
  }

  # X-Ray tracing stays off: it adds cost and the app logs error names and counts only.

  depends_on = [
    aws_cloudwatch_log_group.lambda,
    aws_iam_role_policy.lambda,
  ]

  lifecycle {
    # One state per deployment: the demo in the default workspace, each client in its own.
    # Stops a client's tfvars from being planned against the demo's state, and the reverse.
    precondition {
      condition     = terraform.workspace == (var.client == "" ? "default" : var.client)
      error_message = "Workspace and client do not match: the demo (client = \"\") uses the default workspace, a client uses the workspace named after it. Use scripts/deploy.sh --client <id>."
    }
    precondition {
      condition     = var.cloudflare_zone_id == "" || alltrue([for h in values(local.hosts) : endswith(h, ".${var.domain}")])
      error_message = "cloudflare_zone_id is set but api_host is outside var.domain: set cloudflare_zone_id = \"\" and have the client add the records from the dns_records output."
    }
  }
}

# Scheduler invokes asynchronously. No automatic Lambda retry, so a failed
# digest never sends twice; purge and resync simply run again next period.
resource "aws_lambda_function_event_invoke_config" "app" {
  function_name                = aws_lambda_function.app.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 3600
}

resource "aws_lambda_permission" "api" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.app.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
