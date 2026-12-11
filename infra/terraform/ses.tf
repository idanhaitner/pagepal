locals {
  mail_from_domain = "mail.${var.domain}"
  # Reused identity: same ARN as the one the creating deployment made in this account.
  ses_identity_arn = var.create_ses_identity ? aws_sesv2_email_identity.domain[0].arn : "arn:${local.partition}:ses:${var.region}:${local.account_id}:identity/${var.domain}"
}

# Count was added for client deployments; keeps the demo's existing identity in place.
moved {
  from = aws_sesv2_email_identity.domain
  to   = aws_sesv2_email_identity.domain[0]
}

moved {
  from = aws_sesv2_email_identity_mail_from_attributes.domain
  to   = aws_sesv2_email_identity_mail_from_attributes.domain[0]
}

# Domain identity with Easy DKIM (three CNAMEs, AWS-managed 2048-bit keys).
resource "aws_sesv2_email_identity" "domain" {
  count = var.create_ses_identity ? 1 : 0

  email_identity = var.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# Custom MAIL FROM so SPF aligns with the domain (DMARC). If its MX record is missing,
# SES falls back to amazonses.com instead of rejecting sends.
resource "aws_sesv2_email_identity_mail_from_attributes" "domain" {
  count = var.create_ses_identity ? 1 : 0

  email_identity         = aws_sesv2_email_identity.domain[0].email_identity
  mail_from_domain       = local.mail_from_domain
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}
