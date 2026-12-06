locals {
  # EventBridge Scheduler cron: minutes hours day-of-month month day-of-week year (UTC).
  schedules = {
    purge  = { cron = "cron(0 3 * * ? *)", description = "Daily 03:00 UTC: delete expired data and prospect tenants" }
    digest = { cron = "cron(0 7 ? * MON *)", description = "Mondays 07:00 UTC: weekly owner digest" }
    resync = { cron = "cron(0 4 ? * SUN *)", description = "Sundays 04:00 UTC: re-ingest saas tenant docs" }
  }
}

resource "aws_scheduler_schedule" "job" {
  for_each = local.schedules

  name                         = "${local.name}-${each.key}"
  description                  = each.value.description
  schedule_expression          = each.value.cron
  schedule_expression_timezone = "UTC"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.app.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ job = each.key })

    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}
