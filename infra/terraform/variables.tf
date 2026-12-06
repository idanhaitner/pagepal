variable "region" {
  description = "AWS region for every resource."
  type        = string
  default     = "eu-north-1"
}

variable "domain" {
  description = "Apex domain. The API lives at chat.<domain>, demo sites at demo.<domain>."
  type        = string
  default     = "idanhaitner.dev"
}

variable "ses_from" {
  description = "Verified SES sender address (must be on var.domain)."
  type        = string
  default     = "bot@idanhaitner.dev"

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+$", var.ses_from))
    error_message = "ses_from must be a single email address."
  }
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID for DNS records (Task 41). Empty means DNS is managed by hand."
  type        = string
  default     = ""
}

variable "lambda_zip" {
  description = "Path to the bundle built by `npm run build:lambda`, relative to this module."
  type        = string
  default     = "../../dist-lambda/lambda.zip"
}
