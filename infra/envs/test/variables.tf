# The first six are what the bootstrap printed, kept in settings.auto.tfvars.json. None is a secret.

variable "project_id" {
  description = "The Google Cloud project of the test environment."
  type        = string
}

variable "project_number" {
  description = "That project's number."
  type        = string
}

variable "region" {
  description = "Where everything runs and is kept."
  type        = string
}

variable "state_bucket" {
  description = "The bucket that keeps OpenTofu's state. Read by the workflow, which names it when OpenTofu starts."
  type        = string
}

variable "deployer" {
  description = "The service account GitHub deploys as. Read by the workflow."
  type        = string
}

variable "identity_provider" {
  description = "What lets a run of this repository's main branch be that service account, without a key. Read by the workflow."
  type        = string
}

variable "image" {
  description = "The image to run. The workflow names the one it has just pushed."
  type        = string
}
