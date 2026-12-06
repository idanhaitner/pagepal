variable "region" {
  description = "AWS region for every resource."
  type        = string
  default     = "eu-north-1"
}

variable "domain" {
  description = "Apex domain. The API lives at chatbot-api.<domain>, demo sites at chatbot-demo.<domain>."
  type        = string
  default     = "idanhaitner.dev"
}

variable "dmarc_rua_email" {
  description = "Mailbox that receives DMARC aggregate reports (rua). Empty = no reporting. Use an address on var.domain: reports to another domain need that domain to publish an authorisation record."
  type        = string
  default     = ""

  validation {
    condition     = var.dmarc_rua_email == "" || can(regex("^[^@\\s,;]+@[^@\\s,;]+$", var.dmarc_rua_email))
    error_message = "dmarc_rua_email must be empty or a single email address."
  }
}

variable "ses_from" {
  description = "Verified SES sender address (must be on var.domain)."
  type        = string
  default     = "bot@idanhaitner.dev"

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+$", var.ses_from))
    error_message = "ses_from must be a single email address."
  }

  validation {
    condition     = endswith(lower(var.ses_from), "@${lower(var.domain)}")
    error_message = "ses_from must be an address on var.domain (the SES identity Terraform verifies)."
  }
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID of var.domain. Set: Terraform writes every DNS record (token from CLOUDFLARE_API_TOKEN). Empty: add the records from the dns_records output by hand."
  type        = string
  default     = ""
}

variable "lambda_zip" {
  description = "Path to the bundle built by `npm run build:lambda`, relative to this module."
  type        = string
  default     = "../../dist-lambda/lambda.zip"
}

variable "reserved_concurrency" {
  description = "Reserved Lambda concurrency (cost and abuse cap). null = no reservation. A new AWS account has a total limit of 10 and AWS keeps 10 unreserved, so keep null until the quota is raised, then set 5."
  type        = number
  default     = null
}
