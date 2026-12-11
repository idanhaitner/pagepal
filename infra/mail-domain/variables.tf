variable "region" {
  description = "AWS region. Must be the region of the client copies that send through this identity."
  type        = string
  default     = "eu-north-1"
}

variable "domain" {
  description = "The neutral product domain client copies live on (<client>.<domain>) and send email from."
  type        = string

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.domain))
    error_message = "domain must be a lowercase domain name."
  }
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID of var.domain. Set: Terraform writes the mail records. Empty: add the records from the dns_records output by hand."
  type        = string
  default     = ""
}

variable "dmarc_rua_email" {
  description = "Mailbox for DMARC aggregate reports (rua). Empty = no reporting."
  type        = string
  default     = ""

  validation {
    condition     = var.dmarc_rua_email == "" || can(regex("^[^@\\s,;]+@[^@\\s,;]+$", var.dmarc_rua_email))
    error_message = "dmarc_rua_email must be empty or a single email address."
  }
}
