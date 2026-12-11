locals {
  # Host label => FQDN. chat serves the API, widget and owner pages; demo serves the demo
  # sites and exists only in the demo deployment.
  hosts = var.client == "" ? {
    chat = coalesce(var.api_host, "chatbot-api.${var.domain}")
    demo = "chatbot-demo.${var.domain}"
    } : {
    chat = coalesce(var.api_host, "${var.client}.${var.domain}")
  }
}

# One regional certificate (eu-north-1, same region as the HTTP API) for every host.
resource "aws_acm_certificate" "api" {
  domain_name               = local.hosts.chat
  subject_alternative_names = [for k, h in local.hosts : h if k != "chat"]
  validation_method         = "DNS"

  lifecycle {
    # The domain names below hold the certificate; a replacement must exist before the old one goes.
    create_before_destroy = true
  }
}

# Waits until the certificate is ISSUED. Only when Terraform writes the validation records
# itself (Cloudflare). Without Cloudflare, see "DNS by hand" in infra/README.md.
resource "aws_acm_certificate_validation" "api" {
  count = local.cloudflare_dns ? 1 : 0

  certificate_arn         = aws_acm_certificate.api.arn
  validation_record_fqdns = [for k in keys(local.hosts) : cloudflare_dns_record.acm_validation["acm-${k}"].name]
}

resource "aws_apigatewayv2_domain_name" "host" {
  for_each = local.hosts

  domain_name = each.value

  domain_name_configuration {
    # The validated ARN when Terraform waited for validation, else the plain ARN (the
    # certificate must already be ISSUED by hand; README "DNS by hand").
    certificate_arn = try(aws_acm_certificate_validation.api[0].certificate_arn, aws_acm_certificate.api.arn)
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}

resource "aws_apigatewayv2_api_mapping" "host" {
  for_each = local.hosts

  api_id      = aws_apigatewayv2_api.http.id
  domain_name = aws_apigatewayv2_domain_name.host[each.key].id
  stage       = aws_apigatewayv2_stage.default.id
}
