output "public_base_url" {
  description = "Public URL of this deployment's API and widget: the src of the client's script tag."
  value       = "https://${local.hosts.chat}"
}

output "ssm_prefix" {
  description = "SSM path this deployment reads its secrets from (scripts/put-secrets.sh writes it)."
  value       = "/${local.name}/"
}

output "api_endpoint" {
  description = "Default execute-api URL of the HTTP API (switched off; the public URL is public_base_url)."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "function_name" {
  description = "Lambda function name, for `aws lambda invoke` of manual jobs."
  value       = aws_lambda_function.app.function_name
}

output "log_group" {
  description = "CloudWatch log group of the Lambda."
  value       = aws_cloudwatch_log_group.lambda.name
}

output "dns_records" {
  description = "Every DNS record the deployment needs (ACM validation, host CNAMEs, SES DKIM, DMARC, MAIL FROM SPF and MX). Add them by hand when cloudflare_zone_id is empty. MX value is \"<priority> <host>\"."
  value       = [for k in sort(keys(local.dns_records)) : local.dns_records[k]]
}

output "dns_records_bootstrap" {
  description = "The records that depend only on the certificate and the SES identity (ACM validation, DKIM, DMARC, MAIL FROM SPF and MX). Step 1 of the no-Cloudflare path in infra/README.md."
  value       = [for k in sort(keys(local.dns_records_bootstrap)) : local.dns_records_bootstrap[k]]
}

output "certificate_status" {
  description = "ACM certificate status; must be ISSUED before the custom domains can be created."
  value       = aws_acm_certificate.api.status
}
