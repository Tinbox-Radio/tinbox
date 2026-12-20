# Every secret is made here and is never in OpenTofu's state or plan: each is an ephemeral value
# (made anew with every run, kept nowhere) that is written into a write-only argument, and such an
# argument is only sent when its version changes. So a value is made once, when its version first
# appears, and what later runs make is thrown away unseen.
#
# The database owner's password is written to two places from one value in one run: the role, and
# the address a release connects with. Should a run break between the two, raise
# database_passwords_version by one and run again: both are then written anew.

ephemeral "random_password" "database_owner" {
  length  = 40
  special = false
}

ephemeral "random_password" "database_login" {
  length  = 40
  special = false
}

ephemeral "random_password" "auth" {
  length  = 64
  special = false
}

# 32 characters of ASCII are 32 bytes, which is the size the sealing key must have.
ephemeral "random_password" "sealing_key" {
  length  = 32
  special = false
}

locals {
  secrets = toset(["database-owner-url", "database-url", "auth-secret", "secret-key"])

  # Who reads what. The owner's address is the release's alone.
  app_reads     = toset(["database-url", "auth-secret", "secret-key"])
  release_reads = toset(["database-owner-url", "database-url"])
}

resource "google_secret_manager_secret" "this" {
  for_each = local.secrets

  project   = var.project_id
  secret_id = "${var.name}-${each.key}"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
}

resource "google_secret_manager_secret_version" "database_owner_url" {
  secret                 = google_secret_manager_secret.this["database-owner-url"].id
  secret_data_wo         = "postgres://${google_sql_user.owner.name}:${ephemeral.random_password.database_owner.result}@${local.database_at}"
  secret_data_wo_version = tostring(var.database_passwords_version)
}

# The very string the services start with. The release makes its role, with this password.
resource "google_secret_manager_secret_version" "database_url" {
  secret                 = google_secret_manager_secret.this["database-url"].id
  secret_data_wo         = "postgres://tinbox_login:${ephemeral.random_password.database_login.result}@${local.database_at}"
  secret_data_wo_version = tostring(var.database_passwords_version)
}

resource "google_secret_manager_secret_version" "auth_secret" {
  secret                 = google_secret_manager_secret.this["auth-secret"].id
  secret_data_wo         = ephemeral.random_password.auth.result
  secret_data_wo_version = tostring(var.keys_version)
}

resource "google_secret_manager_secret_version" "secret_key" {
  secret                 = google_secret_manager_secret.this["secret-key"].id
  secret_data_wo         = base64encode(ephemeral.random_password.sealing_key.result)
  secret_data_wo_version = tostring(var.keys_version)
}

resource "google_secret_manager_secret_iam_member" "app" {
  for_each = local.app_reads

  project   = var.project_id
  secret_id = google_secret_manager_secret.this[each.key].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.app_account}"
}

resource "google_secret_manager_secret_iam_member" "release" {
  for_each = local.release_reads

  project   = var.project_id
  secret_id = google_secret_manager_secret.this[each.key].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.release_account}"
}

# The token the gate signs in to its Tinbox with (gate.tf). Read by the API, which holds what the
# gate sends against it, and by the gate's own service account; by nothing else.
ephemeral "random_password" "gate_token" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret" "gate_token" {
  count = var.gate ? 1 : 0

  project   = var.project_id
  secret_id = "${var.name}-gate-token"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
}

resource "google_secret_manager_secret_version" "gate_token" {
  count = var.gate ? 1 : 0

  secret                 = google_secret_manager_secret.gate_token[0].id
  secret_data_wo         = ephemeral.random_password.gate_token.result
  secret_data_wo_version = tostring(var.keys_version)
}

resource "google_secret_manager_secret_iam_member" "gate" {
  for_each = var.gate ? toset([local.app_account, local.gate_account]) : toset([])

  project   = var.project_id
  secret_id = google_secret_manager_secret.gate_token[0].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${each.key}"
}

# The key mail is sent through Resend with. Unlike every other secret here it is not made: Resend
# gives it, and a person puts it in with gcloud (README.md, "Real mail"). OpenTofu makes the
# empty secret and says who reads it: the API, the loops and the operator's job. It holds no
# version until that person adds one, and nothing reads it until mail_from is set.
resource "google_secret_manager_secret" "resend_api_key" {
  project   = var.project_id
  secret_id = "${var.name}-resend-api-key"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
}

resource "google_secret_manager_secret_iam_member" "resend_api_key" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.resend_api_key.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.app_account}"
}
