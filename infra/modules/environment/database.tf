resource "google_sql_database_instance" "main" {
  project             = var.project_id
  name                = var.name
  region              = var.region
  database_version    = "POSTGRES_18"
  deletion_protection = var.protected

  settings {
    tier = var.database_tier
    # Said outright: left out, Postgres 16 and later get Enterprise Plus, which has no small machines.
    edition                     = "ENTERPRISE"
    availability_type           = "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = var.database_disk_gb
    disk_autoresize             = true
    disk_autoresize_limit       = var.database_disk_gb * 4
    deletion_protection_enabled = var.protected

    # An address, but no network may use it: the only way in is Cloud SQL's own connector, which
    # asks Google who is calling (the two service accounts) and encrypts the way.
    ip_configuration {
      ipv4_enabled = true
      ssl_mode     = "ENCRYPTED_ONLY"
    }

    backup_configuration {
      enabled    = true
      start_time = "02:00"

      backup_retention_settings {
        retained_backups = 7
        retention_unit   = "COUNT"
      }
    }

    database_flags {
      name  = "max_connections"
      value = tostring(var.database_connections_most)
    }

    maintenance_window {
      day          = 2
      hour         = 3
      update_track = "stable"
    }
  }
}

resource "google_sql_database" "main" {
  project  = var.project_id
  instance = google_sql_database_instance.main.name
  name     = "tinbox"
  # The API cannot delete a database that roles made in SQL have rights in; it goes with the instance.
  deletion_policy = "ABANDON"
}

# The role that owns the schema: a release logs in as it to run the migrations, nothing else does.
# Made through Cloud SQL it may make roles, which the migrations and the login role need. The
# role the services log in as is not made here but by the release, in SQL, so that it is nothing
# but a member of tinbox_app (packages/db/src/login-role.ts).
resource "google_sql_user" "owner" {
  project             = var.project_id
  instance            = google_sql_database_instance.main.name
  name                = "tinbox_owner"
  password_wo         = ephemeral.random_password.database_owner.result
  password_wo_version = var.database_passwords_version
  deletion_policy     = "ABANDON"
}
