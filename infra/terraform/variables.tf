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

# ---- Dedicated client deployments (hosting model B; infra/README.md "Client deployments") ----

variable "client" {
  description = "Client id of a dedicated client deployment; empty = the demo deployment. Must equal the Terraform workspace (the demo uses the default workspace). Names every resource ssb-<client> and the SSM path /ssb-<client>/."
  type        = string
  default     = ""

  validation {
    # Lowercase letters and digits only: it becomes part of resource names, a DNS label and an SSM path.
    condition     = can(regex("^([a-z][a-z0-9]{1,19})?$", var.client))
    error_message = "client must be empty or 2-20 lowercase letters and digits, starting with a letter."
  }
  validation {
    # <client>.<domain> must not land on mail.<domain> (SES MAIL FROM records) or the product's www.
    condition     = !contains(["mail", "www"], var.client)
    error_message = "client must not be mail or www: those names on the domain are taken."
  }
}

variable "api_host" {
  description = "Public host of the API and widget. Empty = chatbot-api.<domain> for the demo, <client>.<domain> for a client. A host outside var.domain (e.g. chat.clientsite.com) needs cloudflare_zone_id = \"\": the client adds its two CNAMEs by hand."
  type        = string
  default     = ""

  validation {
    condition     = var.api_host == "" || can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.api_host))
    error_message = "api_host must be empty or a lowercase host name (no scheme, path or port)."
  }
}

variable "create_ses_identity" {
  description = "Create the SES identity for var.domain. false = reuse the one an earlier deployment in this AWS account already created (every client copy in Idan's account)."
  type        = bool
  default     = true
}

variable "anthropic_monthly_budget_usd" {
  description = "Monthly Anthropic spend cap of this deployment in USD (ANTHROPIC_MONTHLY_BUDGET_USD): the cap agreed with the client. Set the same limit in the client's Anthropic console as a second stop."
  type        = number
  default     = 4

  validation {
    condition     = var.anthropic_monthly_budget_usd > 0 && var.anthropic_monthly_budget_usd <= 500
    error_message = "anthropic_monthly_budget_usd must be above 0 and at most 500."
  }
}
