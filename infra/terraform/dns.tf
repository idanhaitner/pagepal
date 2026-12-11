locals {
  cloudflare_dns = var.cloudflare_zone_id != ""

  # The DNS records, in groups by what they wait for. Keys are static so for_each works before the
  # certificate, domain names and identity exist. Names are FQDNs without the trailing dot.
  acm_records = {
    for k, host in local.hosts : "acm-${k}" => {
      name  = trimsuffix(one([for o in aws_acm_certificate.api.domain_validation_options : o.resource_record_name if o.domain_name == host]), ".")
      type  = "CNAME"
      value = trimsuffix(one([for o in aws_acm_certificate.api.domain_validation_options : o.resource_record_value if o.domain_name == host]), ".")
    }
  }

  # SES records: depend only on the SES identity, so they are known after the bootstrap
  # step of the no-Cloudflare path (README "DNS").
  # None when this deployment reuses another deployment's identity (create_ses_identity = false).
  mail_records = var.create_ses_identity ? merge(
    {
      # Easy DKIM always issues three tokens.
      for i in range(3) : "dkim-${i}" => {
        name  = "${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[i]}._domainkey.${var.domain}"
        type  = "CNAME"
        value = "${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[i]}.dkim.amazonses.com"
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
  ) : {}

  # Host CNAMEs (chat, plus demo in the demo deployment): need the API domain names, which need an ISSUED certificate.
  host_records = {
    for k, host in local.hosts : "host-${k}" => {
      name  = host
      type  = "CNAME"
      value = aws_apigatewayv2_domain_name.host[k].domain_name_configuration[0].target_domain_name
    }
  }

  # acm_records stay in their own Cloudflare resource: host CNAMEs -> domain names ->
  # validation -> ACM records, so one resource for all would be a cycle.
  app_records = merge(local.mail_records, local.host_records)

  # Everything that can exist before the custom domains (certificate + SES only).
  dns_records_bootstrap = merge(local.acm_records, local.mail_records)

  dns_records = merge(local.acm_records, local.app_records)
}

# Records in Cloudflare, only when a zone ID is set. The provider reads its token from
# CLOUDFLARE_API_TOKEN (never a Terraform variable). Every record is DNS only
# (proxied = false): proxying would break ACM validation and API Gateway's TLS, and a
# proxied chat record would make requestContext.http.sourceIp a Cloudflare edge IP,
# collapsing all visitors into a few rate-limit buckets.
resource "cloudflare_dns_record" "acm_validation" {
  for_each = local.cloudflare_dns ? local.acm_records : {}

  zone_id = var.cloudflare_zone_id
  name    = each.value.name
  type    = each.value.type
  content = each.value.value
  ttl     = 1 # automatic
  proxied = false
}

resource "cloudflare_dns_record" "app" {
  for_each = local.cloudflare_dns ? local.app_records : {}

  zone_id = var.cloudflare_zone_id
  name    = each.value.name
  type    = each.value.type
  # Cloudflare stores TXT content quoted; quoting here avoids a permanent diff.
  content  = each.value.type == "TXT" ? "\"${each.value.value}\"" : (each.value.type == "MX" ? split(" ", each.value.value)[1] : each.value.value)
  priority = each.value.type == "MX" ? tonumber(split(" ", each.value.value)[0]) : null
  ttl      = 1 # automatic
  proxied  = false
}
