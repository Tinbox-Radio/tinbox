# Tinbox's TEST environment: small, cheap, and nothing in it is kept from being deleted. It is
# applied by GitHub alone (.github/workflows/deploy-test.yml), never from somebody's machine.

terraform {
  required_version = "~> 1.13.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "8.10.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
  }

  # The bucket is named when OpenTofu starts (settings.auto.tfvars.json's state_bucket): the
  # bootstrap made it.
  backend "gcs" {
    prefix = "test"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

module "environment" {
  source = "../../modules/environment"

  project_id     = var.project_id
  project_number = var.project_number
  region         = var.region
  image          = var.image

  protected     = false
  database_tier = "db-f1-micro"
  # The largest part of what this environment costs. false: nothing is watched, read or listened to.
  loops_running = true
  # A box of the environment's own, a virtual machine around the clock (about 17 dollars a month).
  test_box = true
  # The way into boxes from afar: a small machine every box keeps a WireGuard tunnel to (about
  # 11 dollars a month with its fixed address), and the keys that may log in to every box.
  gate = true
  # Tinbox's own website, whose waitlist posts to this environment's API.
  site_url = "https://tinboxradio.com"
  support_ssh_keys = [
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBszpFlvG5MCsNZ65hSAJy8mQ1XZYgDRZqTQCv3SNBmm support",
  ]
  # Real mail through Resend (README.md, "Real mail"): its key is in the secret
  # tinbox-resend-api-key, and mail.tinboxradio.com is verified in Resend (Ireland).
  mail_from = "Tinbox <alerts@mail.tinboxradio.com>"
}
