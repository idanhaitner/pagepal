locals {
  mail_from_domain = "mail.${var.domain}"
}

# Domain identity with Easy DKIM (three CNAMEs, AWS-managed 2048-bit keys).
resource "aws_sesv2_email_identity" "domain" {
  email_identity = var.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# Custom MAIL FROM so SPF aligns with the domain (DMARC). If its MX record is missing,
# SES falls back to amazonses.com instead of rejecting sends.
resource "aws_sesv2_email_identity_mail_from_attributes" "domain" {
  email_identity         = aws_sesv2_email_identity.domain.email_identity
  mail_from_domain       = local.mail_from_domain
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}
