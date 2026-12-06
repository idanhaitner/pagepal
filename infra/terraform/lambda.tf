locals {
  name            = "ssb"
  lambda_zip_path = "${path.module}/${var.lambda_zip}"
  # Non-secret config only. Secrets are read from SSM (/ssb/*) at cold start.
  lambda_env = {
    PUBLIC_BASE_URL           = "https://chatbot-api.${var.domain}"
    DEMO_BASE_URL             = "https://chatbot-demo.${var.domain}"
    TENANTS_FILE              = "config/tenants.prod.json"
    SES_FROM                  = var.ses_from
    VOYAGE_MODEL              = "voyage-3.5-lite"
    EMBED_DIM                 = "1024"
    VOYAGE_MONTHLY_BUDGET_USD = "5"
    SSM_PREFIX                = "/ssb/"
  }
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "app" {
  function_name = local.name
  description   = "Secure support bot: HTTP API, widget, demo sites and scheduled jobs"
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
