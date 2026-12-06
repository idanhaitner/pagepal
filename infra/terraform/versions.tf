terraform {
  required_version = ">= 1.10"

  # State is local and gitignored (single operator). Move to an S3 backend with
  # use_lockfile if anyone else ever deploys.

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "secure-support-bot"
      ManagedBy = "terraform"
    }
  }
}
