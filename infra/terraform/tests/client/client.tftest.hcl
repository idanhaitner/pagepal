# A dedicated client copy (hosting model B). Runs in the client's workspace:
#   TF_WORKSPACE=acme terraform test -test-directory=tests/client
# Offline: every provider is mocked.

mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:eu-north-1:123456789012:key/test" }
  }
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn    = "arn:aws:acm:eu-north-1:123456789012:certificate/test"
      status = "PENDING_VALIDATION"
      domain_validation_options = [
        { domain_name = "acme.idanhaitner.dev", resource_record_name = "_c.acme.idanhaitner.dev.", resource_record_type = "CNAME", resource_record_value = "_c.acm-validations.aws." },
        { domain_name = "chat.acme-bikes.example", resource_record_name = "_d.chat.acme-bikes.example.", resource_record_type = "CNAME", resource_record_value = "_d.acm-validations.aws." },
      ]
    }
  }
}

mock_provider "cloudflare" {}

variables {
  lambda_zip          = "versions.tf"
  client              = "acme"
  create_ses_identity = false
  cloudflare_zone_id  = "" # overrides a local terraform.tfvars
}

run "client_on_own_subdomain_of_the_zone" {
  command = plan

  variables {
    cloudflare_zone_id           = "zone123"
    anthropic_monthly_budget_usd = 15
  }

  assert {
    condition     = aws_lambda_function.app.function_name == "ssb-acme" && aws_iam_role.lambda.name == "ssb-acme-lambda"
    error_message = "Every resource of a client copy must be named ssb-<client>."
  }
  assert {
    condition     = output.public_base_url == "https://acme.idanhaitner.dev" && output.ssm_prefix == "/ssb-acme/"
    error_message = "Default client URL is https://<client>.<domain>, secrets under /ssb-<client>/."
  }
  assert {
    condition     = aws_lambda_function.app.environment[0].variables.SSM_PREFIX == "/ssb-acme/" && aws_lambda_function.app.environment[0].variables.ANTHROPIC_MONTHLY_BUDGET_USD == "15"
    error_message = "Lambda must read its own SSM path and the agreed AI cap."
  }
  assert {
    condition     = !contains(keys(aws_lambda_function.app.environment[0].variables), "DEMO_BASE_URL") && length(aws_apigatewayv2_domain_name.host) == 1
    error_message = "A client copy has no demo host."
  }
  assert {
    condition     = length(aws_sesv2_email_identity.domain) == 0 && length(cloudflare_dns_record.acm_validation) == 1 && length(cloudflare_dns_record.app) == 1
    error_message = "Reusing the account's SES identity: only the ACM record and the host CNAME are written."
  }
}

run "client_on_its_own_domain_gets_records_by_hand" {
  command = plan

  variables {
    api_host = "chat.acme-bikes.example"
  }

  assert {
    condition     = output.public_base_url == "https://chat.acme-bikes.example" && length(cloudflare_dns_record.app) == 0
    error_message = "A host on the client's domain is served there and written to no Cloudflare zone."
  }
  assert {
    condition     = length(output.dns_records) == 2
    error_message = "The client adds two records: ACM validation and the host CNAME."
  }
}

run "client_domain_with_cloudflare_zone_is_refused" {
  command = plan

  variables {
    api_host           = "chat.acme-bikes.example"
    cloudflare_zone_id = "zone123"
  }

  expect_failures = [aws_lambda_function.app]
}

run "client_id_on_a_taken_name_is_refused" {
  command = plan

  variables {
    client = "mail"
  }

  expect_failures = [var.client]
}
