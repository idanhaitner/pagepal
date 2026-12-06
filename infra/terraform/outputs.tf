output "api_endpoint" {
  description = "Default execute-api URL of the HTTP API (custom domains come in Task 41)."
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
