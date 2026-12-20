variable "project_id" {
  description = "The Google Cloud project this environment lives in, alone."
  type        = string
}

variable "project_number" {
  description = "That project's number: the web address of the service is made with it."
  type        = string
}

variable "region" {
  description = "Where everything runs and is kept."
  type        = string
}

variable "name" {
  description = "What every resource is named after."
  type        = string
  default     = "tinbox"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.name))
    error_message = "A short name of lower-case letters, digits and dashes."
  }
}

variable "image" {
  description = "The image to run, as the registry of this environment names it (one tag per commit)."
  type        = string
}

variable "app_account_id" {
  description = "The service account the API and the loops run as. The bootstrap makes it."
  type        = string
  default     = "tinbox-app"
}

variable "release_account_id" {
  description = "The service account a release's database step runs as. The bootstrap makes it."
  type        = string
  default     = "tinbox-release"
}

variable "protected" {
  description = "Whether the database, the media and the services are kept from being deleted. On wherever the data matters."
  type        = bool
}

variable "loops_running" {
  description = "Whether the loops run (the watch, the feeds, the streams): one instance around the clock, the largest part of what this costs. Off, nothing is watched, read or listened to."
  type        = bool
  default     = true
}

variable "service_instances_most" {
  description = "The most instances of the API at once. It runs none while nobody asks."
  type        = number
  default     = 2
}

variable "database_tier" {
  description = "The machine of the database."
  type        = string
}

variable "database_disk_gb" {
  description = "The database's disk to begin with. It grows by itself to four times this."
  type        = number
  default     = 10
}

variable "database_connections_most" {
  description = "How many connections the database takes at once. Each instance of the API opens up to 10, the loops 20 together, a release a few."
  type        = number
  default     = 60
}

variable "database_passwords_version" {
  description = "Raise by one to give the database's two roles new passwords with the next deployment. Nothing is lost by it."
  type        = number
  default     = 1

  validation {
    condition     = var.database_passwords_version >= 1 && floor(var.database_passwords_version) == var.database_passwords_version
    error_message = "A whole number, 1 or more."
  }
}

variable "keys_version" {
  description = "Raise by one to make a new sign-in secret and a new sealing key. Everybody is signed out, and what was sealed with the old key (the passwords of feed sources, the communities of studio devices) has to be typed in again: only when a key has leaked."
  type        = number
  default     = 1

  validation {
    condition     = var.keys_version >= 1 && floor(var.keys_version) == var.keys_version
    error_message = "A whole number, 1 or more."
  }
}

variable "test_box" {
  description = "Whether the environment has a box of its own: a virtual machine that runs the box's system around the clock (box.tf). It is made once its disk is there."
  type        = bool
  default     = false
}

variable "test_box_machine" {
  description = "The machine of that box."
  type        = string
  default     = "e2-small"
}

variable "gate" {
  description = "Whether the environment has a gate (gate.tf): the machine every box keeps a WireGuard tunnel to, the one way into a box from afar. Its service account is the bootstrap's."
  type        = bool
  default     = false
}

variable "gate_machine" {
  description = "The machine of the gate. It passes a few SSH sessions at most."
  type        = string
  default     = "e2-micro"
}

variable "gate_account_id" {
  description = "The service account the gate runs as: it may read the gate's token and nothing more. The bootstrap makes it."
  type        = string
  default     = "tinbox-gate"
}

variable "support_ssh_keys" {
  description = "The public SSH keys that may log in to every box through the gate, as root: one key each, as in an authorized_keys file without options (\"ssh-ed25519 AAAA... name\"). Public keys, no secret. None: no box opens its SSH."
  type        = list(string)
  default     = []

  validation {
    # RE2, OpenTofu's regex, takes no count above 1000: the length is held apart (the API's 1600).
    condition     = length(var.support_ssh_keys) <= 50 && alltrue([for key in var.support_ssh_keys : length(key) <= 1600 && can(regex("^(ssh-ed25519|sk-ssh-ed25519@openssh\\.com|ecdsa-sha2-nistp(256|384|521)|sk-ecdsa-sha2-nistp256@openssh\\.com|ssh-rsa) [A-Za-z0-9+/]{16,}={0,2}( [A-Za-z0-9@._+-]{1,100})?$", key))])
    error_message = "At most 50 keys, each \"<type> <base64> [name]\" on one line, with a name of letters, digits and @._+-."
  }
}

variable "site_url" {
  description = "Where Tinbox's own website is, as https://<host> without a path: the one origin the API takes waitlist forms from. null: no waitlist."
  type        = string
  default     = null

  validation {
    condition     = var.site_url == null || can(regex("^https://[a-z0-9.-]+$", var.site_url))
    error_message = "An https address of a host alone, such as https://tinboxradio.com."
  }
}

variable "mail_from" {
  description = "Who mail comes from, as Resend sends it: \"Tinbox <alerts@example.com>\", on a domain verified in Resend. Before it is set, a person puts the Resend API key in the secret <name>-resend-api-key (README.md). null: no mail is sent, it is printed to the log."
  type        = string
  default     = null

  validation {
    # The API's own rule (MailFrom of apps/api/src/mailer.ts).
    condition     = var.mail_from == null || can(regex("^(?:[^<>\\n]{1,100} <[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+>|[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+)$", var.mail_from))
    error_message = "An address, or a name and an address as Name <someone@example.com>."
  }
}
