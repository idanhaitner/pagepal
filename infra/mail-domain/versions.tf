terraform {
  required_version = ">= 1.10"

  # State is local and gitignored (single operator), like infra/terraform.

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "pagepal"
      Component = "mail-domain"
      ManagedBy = "terraform"
    }
  }
}

# Token from CLOUDFLARE_API_TOKEN (Zone DNS Edit on this domain's zone only). With
# cloudflare_zone_id = "" no Cloudflare resource exists and no token is needed.
provider "cloudflare" {}
