# Offline: every provider is mocked. Plans only (prevent_destroy forbids a test teardown).

mock_provider "aws" {
  mock_resource "aws_sesv2_email_identity" {
    defaults = {
      arn                     = "arn:aws:ses:eu-north-1:123456789012:identity/product.example"
      dkim_signing_attributes = { tokens = ["tok0", "tok1", "tok2"] }
    }
  }
}

mock_provider "cloudflare" {}

variables {
  domain             = "product.example"
  cloudflare_zone_id = "" # overrides a local terraform.tfvars
}

run "records_by_hand_without_cloudflare" {
  command = plan

  assert {
    condition     = length(cloudflare_dns_record.mail) == 0
    error_message = "No Cloudflare record without a zone ID."
  }
}

run "cloudflare_writes_every_mail_record_unproxied" {
  command = plan

  variables {
    cloudflare_zone_id = "zone123"
  }

  assert {
    condition     = length(cloudflare_dns_record.mail) == 6 && alltrue([for r in cloudflare_dns_record.mail : r.proxied == false])
    error_message = "Expected 3 DKIM + DMARC + SPF + MX, all DNS only."
  }
  assert {
    condition     = cloudflare_dns_record.mail["mail-from-mx"].name == "mail.product.example" && cloudflare_dns_record.mail["mail-from-mx"].priority == 10
    error_message = "MAIL FROM MX must be on mail.<domain>, priority 10."
  }
}
