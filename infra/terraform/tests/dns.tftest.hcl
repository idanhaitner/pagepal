# Offline checks: every provider is mocked, so no network, credentials or accounts.
# Run with `terraform test` after `terraform init -backend=false`.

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
        { domain_name = "chatbot-api.idanhaitner.dev", resource_record_name = "_a.chatbot-api.idanhaitner.dev.", resource_record_type = "CNAME", resource_record_value = "_a.acm-validations.aws." },
        { domain_name = "chatbot-demo.idanhaitner.dev", resource_record_name = "_b.chatbot-demo.idanhaitner.dev.", resource_record_type = "CNAME", resource_record_value = "_b.acm-validations.aws." },
      ]
    }
  }
  mock_resource "aws_sesv2_email_identity" {
    defaults = {
      arn = "arn:aws:ses:eu-north-1:123456789012:identity/idanhaitner.dev"
      # The block is set in config, so the mock gives only its computed attributes.
      dkim_signing_attributes = {
        tokens = ["tok0", "tok1", "tok2"]
      }
    }
  }
}

mock_provider "cloudflare" {}

variables {
  # Any existing file: lambda.tf hashes it, and the mocked plan never uploads it.
  lambda_zip = "versions.tf"
}

run "cloudflare_off_creates_no_records" {
  command = plan

  assert {
    condition     = length(cloudflare_dns_record.acm_validation) == 0 && length(cloudflare_dns_record.app) == 0
    error_message = "With cloudflare_zone_id empty, no Cloudflare record may be planned."
  }
  assert {
    condition     = length(aws_acm_certificate_validation.api) == 0
    error_message = "Without Cloudflare, Terraform must not wait for certificate validation."
  }
  assert {
    condition     = alltrue([for d in aws_apigatewayv2_domain_name.host : d.domain_name_configuration[0].security_policy == "TLS_1_2"])
    error_message = "Both custom domains must use the TLS 1.2 policy."
  }
}

run "cloudflare_on_creates_every_record_unproxied" {
  command = plan

  variables {
    cloudflare_zone_id = "zone123"
  }

  assert {
    condition     = length(cloudflare_dns_record.acm_validation) == 2 && length(cloudflare_dns_record.app) == 8
    error_message = "Expected 2 ACM validation records and 8 app records."
  }
  assert {
    condition     = length(aws_acm_certificate_validation.api) == 1
    error_message = "With Cloudflare, Terraform must wait for certificate validation."
  }
  # A proxied chat record would make requestContext.http.sourceIp a Cloudflare edge IP
  # and collapse all visitors into a few rate-limit buckets.
  assert {
    condition     = alltrue([for r in merge(cloudflare_dns_record.acm_validation, cloudflare_dns_record.app) : r.proxied == false])
    error_message = "Every Cloudflare record must be DNS only (proxied = false)."
  }
  assert {
    condition     = cloudflare_dns_record.app["dmarc"].content == "\"v=DMARC1; p=quarantine\""
    error_message = "DMARC TXT content must be the quoted policy."
  }
  assert {
    condition     = cloudflare_dns_record.app["mail-from-mx"].priority == 10 && cloudflare_dns_record.app["mail-from-mx"].content == "feedback-smtp.eu-north-1.amazonses.com"
    error_message = "MAIL FROM MX must be priority 10 to the regional SES feedback host."
  }
}

# Step 1 of the no-Cloudflare path: apply only the certificate and SES, then read the
# bootstrap records. They must be complete without any API Gateway domain in state.
run "bootstrap_records_known_after_targeted_apply" {
  command = apply

  plan_options {
    target = [
      aws_acm_certificate.api,
      aws_sesv2_email_identity_mail_from_attributes.domain,
    ]
  }

  assert {
    condition     = length(output.dns_records_bootstrap) == 8
    error_message = "Bootstrap output must hold 2 ACM + 3 DKIM + DMARC + SPF + MX records."
  }
  assert {
    condition     = contains(output.dns_records_bootstrap, { name = "_a.chatbot-api.idanhaitner.dev", type = "CNAME", value = "_a.acm-validations.aws" })
    error_message = "ACM validation record missing or keeps its trailing dot."
  }
  assert {
    condition     = contains(output.dns_records_bootstrap, { name = "tok0._domainkey.idanhaitner.dev", type = "CNAME", value = "tok0.dkim.amazonses.com" })
    error_message = "DKIM record missing."
  }
  assert {
    condition     = contains(output.dns_records_bootstrap, { name = "_dmarc.idanhaitner.dev", type = "TXT", value = "v=DMARC1; p=quarantine" })
    error_message = "DMARC record missing."
  }
}

run "ses_from_must_be_on_domain" {
  command = plan

  variables {
    ses_from = "bot@example.com"
  }

  expect_failures = [var.ses_from]
}

run "dmarc_reports_address_is_added_to_the_record" {
  command = plan

  variables {
    cloudflare_zone_id = "zone123"
    dmarc_rua_email    = "dmarc@idanhaitner.dev"
  }

  assert {
    condition     = cloudflare_dns_record.app["dmarc"].content == "\"v=DMARC1; p=quarantine; rua=mailto:dmarc@idanhaitner.dev\""
    error_message = "DMARC record must carry rua=mailto:<address> when dmarc_rua_email is set."
  }
}

run "dmarc_rua_must_be_one_address" {
  command = plan

  variables {
    dmarc_rua_email = "a@x.com,b@y.com"
  }

  expect_failures = [var.dmarc_rua_email]
}

# A client's tfvars in the default workspace would plan against the demo's state.
run "client_outside_its_workspace_is_refused" {
  command = plan

  variables {
    client   = "acme"
    api_host = "chatbot-api.idanhaitner.dev" # a host the certificate mock knows
  }

  expect_failures = [aws_lambda_function.app]
}
