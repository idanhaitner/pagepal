# The email identity of a product domain, owned by no deployment: every client copy on this
# domain sends through it (create_ses_identity = false in infra/terraform), so removing a
# client never removes it. Same settings as infra/terraform/ses.tf and the mail part of dns.tf.

locals {
  mail_from_domain = "mail.${var.domain}"

  records = merge(
    {
      # Easy DKIM always issues three tokens.
      for i in range(3) : "dkim-${i}" => {
        name  = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[i]}._domainkey.${var.domain}"
        type  = "CNAME"
        value = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[i]}.dkim.amazonses.com"
      }
    },
    {
      dmarc = {
        name  = "_dmarc.${var.domain}"
        type  = "TXT"
        value = var.dmarc_rua_email == "" ? "v=DMARC1; p=quarantine" : "v=DMARC1; p=quarantine; rua=mailto:${var.dmarc_rua_email}"
      }
      mail-from-spf = {
        name  = local.mail_from_domain
        type  = "TXT"
        value = "v=spf1 include:amazonses.com ~all"
      }
      # Custom MAIL FROM also needs this MX (bounces); value is "<priority> <host>".
      mail-from-mx = {
        name  = local.mail_from_domain
        type  = "MX"
        value = "10 feedback-smtp.${var.region}.amazonses.com"
      }
    },
  )
}

resource "aws_sesv2_email_identity" "domain" {
  email_identity = var.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }

  lifecycle {
    # Client copies send through it: deleting it stops every client's handoff email.
    prevent_destroy = true
  }
}

resource "aws_sesv2_email_identity_mail_from_attributes" "domain" {
  email_identity         = aws_sesv2_email_identity.domain.email_identity
  mail_from_domain       = local.mail_from_domain
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

# DNS only (proxied = false), like every PagePal record.
resource "cloudflare_dns_record" "mail" {
  for_each = var.cloudflare_zone_id != "" ? local.records : {}

  zone_id = var.cloudflare_zone_id
  name    = each.value.name
  type    = each.value.type
  # Cloudflare stores TXT content quoted; quoting here avoids a permanent diff.
  content  = each.value.type == "TXT" ? "\"${each.value.value}\"" : (each.value.type == "MX" ? split(" ", each.value.value)[1] : each.value.value)
  priority = each.value.type == "MX" ? tonumber(split(" ", each.value.value)[0]) : null
  ttl      = 1 # automatic
  proxied  = false
}

output "identity_arn" {
  description = "SES identity every client copy on this domain sends through."
  value       = aws_sesv2_email_identity.domain.arn
}

output "dns_records" {
  description = "Mail records (DKIM, DMARC, MAIL FROM SPF and MX). Add them by hand when cloudflare_zone_id is empty. MX value is \"<priority> <host>\"."
  value       = [for k in sort(keys(local.records)) : local.records[k]]
}
