terraform {
  required_version = ">= 1.10"

  # State is local and gitignored (single operator). Move to an S3 backend with
  # use_lockfile if anyone else ever deploys.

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
      ManagedBy = "terraform"
      # Splits the shared AWS bill per client copy once activated as a cost allocation tag.
      Client = var.client == "" ? "demo" : var.client
    }
  }
}

# Token comes from CLOUDFLARE_API_TOKEN in the environment (Zone DNS Edit on the one zone).
# With cloudflare_zone_id = "" no Cloudflare resource exists and no token is needed:
# validate and plan both work without it.
provider "cloudflare" {}
