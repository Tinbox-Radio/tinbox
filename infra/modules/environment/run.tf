# The one image, run three ways. Every container reaches the database through the socket Cloud
# Run mounts, and reads its secrets from Secret Manager when it starts.

locals {
  # What the API and the loops are started with: apps/api/src/config.ts and the loops' scripts.
  app_settings = {
    PUBLIC_URL          = local.public_url
    TINBOX_MEDIA_ROOT   = "/media"
    TINBOX_MEDIA_BUCKET = google_storage_bucket.media.name
  }
  app_secrets = {
    AUTH_SECRET       = google_secret_manager_secret.this["auth-secret"].secret_id
    DATABASE_URL      = google_secret_manager_secret.this["database-url"].secret_id
    TINBOX_SECRET_KEY = google_secret_manager_secret.this["secret-key"].secret_id
  }
  # Mail through Resend, once a sender is set (mail_from); without it mail is printed to the log.
  # The API, the loops (alerts) and the operator's job (invitations) all send mail.
  mail_settings = var.mail_from == null ? tomap({}) : tomap({
    TINBOX_MAIL_FROM = var.mail_from
  })
  mail_secrets = var.mail_from == null ? tomap({}) : tomap({
    RESEND_API_KEY = google_secret_manager_secret.resend_api_key.secret_id
  })
  # The way into boxes from afar (gate.tf), when the environment has a gate. Without these the
  # API offers boxes no tunnel and no SSH.
  gate_settings = var.gate ? tomap({
    TINBOX_GATE_ENDPOINT    = local.gate_endpoint
    TINBOX_SUPPORT_SSH_KEYS = join("\n", var.support_ssh_keys)
  }) : tomap({})
  gate_secrets = var.gate ? tomap({
    TINBOX_GATE_TOKEN = google_secret_manager_secret.gate_token[0].secret_id
  }) : tomap({})
  # Where Tinbox's own website is (apps/www): its waitlist form may post to the API from there.
  # Without it the API has no waitlist.
  site_settings = var.site_url == null ? tomap({}) : tomap({
    TINBOX_SITE_URL = var.site_url
  })
  release_secrets = {
    DATABASE_OWNER_URL = google_secret_manager_secret.this["database-owner-url"].secret_id
    DATABASE_URL       = google_secret_manager_secret.this["database-url"].secret_id
  }
  bucket_as_the_image_user = ["uid=${local.image_user}", "gid=${local.image_user}"]
}

# The API, which also hands out the web app. Anybody may reach it: who may do what is the API's
# own business (people sign in, boxes sign in with their key), not Google's.
resource "google_cloud_run_v2_service" "app" {
  project              = var.project_id
  name                 = var.name
  location             = var.region
  ingress              = "INGRESS_TRAFFIC_ALL"
  invoker_iam_disabled = true
  deletion_protection  = var.protected

  template {
    service_account       = local.app_account
    execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
    timeout               = "900s"

    scaling {
      min_instance_count = 0
      max_instance_count = var.service_instances_most
    }

    containers {
      image = var.image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        # Paid while a request is being answered, not while the instance waits for one.
        cpu_idle          = true
        startup_cpu_boost = true
      }

      dynamic "env" {
        for_each = merge(local.app_settings, local.mail_settings, local.gate_settings, local.site_settings)

        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = merge(local.app_secrets, local.mail_secrets, local.gate_secrets)

        content {
          name = env.key

          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      startup_probe {
        period_seconds    = 2
        timeout_seconds   = 2
        failure_threshold = 30

        http_get {
          path = "/health"
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      volume_mounts {
        name       = "media"
        mount_path = "/media"
      }
    }

    volumes {
      name = "cloudsql"

      cloud_sql_instance {
        instances = [google_sql_database_instance.main.connection_name]
      }
    }

    volumes {
      name = "media"

      gcs {
        bucket        = google_storage_bucket.media.name
        read_only     = false
        mount_options = local.bucket_as_the_image_user
      }
    }
  }

  # A new version starts only if it can read every secret it names.
  depends_on = [
    google_secret_manager_secret_iam_member.app,
    google_secret_manager_secret_iam_member.resend_api_key,
    google_secret_manager_secret_iam_member.gate,
    google_secret_manager_secret_version.gate_token,
    google_secret_manager_secret_version.auth_secret,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.secret_key,
    google_storage_bucket_iam_member.media,
  ]
}

# The loops (apps/worker/scripts/loops.ts): the watch that raises alerts, keeping every station
# scheduled a week ahead, the reading of feed sources, the listening to public streams. One instance around the clock, or none.
resource "google_cloud_run_v2_worker_pool" "loops" {
  project             = var.project_id
  name                = "${var.name}-loops"
  location            = var.region
  deletion_protection = var.protected

  scaling {
    scaling_mode          = "MANUAL"
    manual_instance_count = var.loops_running ? 1 : 0
  }

  template {
    service_account = local.app_account

    containers {
      image   = var.image
      command = ["bun"]
      args    = ["apps/worker/scripts/loops.ts"]

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
      }

      dynamic "env" {
        for_each = merge(local.app_settings, local.mail_settings)

        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = merge(local.app_secrets, local.mail_secrets)

        content {
          name = env.key

          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      volume_mounts {
        name       = "media"
        mount_path = "/media"
      }
    }

    volumes {
      name = "cloudsql"

      cloud_sql_instance {
        instances = [google_sql_database_instance.main.connection_name]
      }
    }

    volumes {
      name = "media"

      gcs {
        bucket        = google_storage_bucket.media.name
        read_only     = false
        mount_options = local.bucket_as_the_image_user
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.app,
    google_secret_manager_secret_iam_member.resend_api_key,
    google_secret_manager_secret_version.auth_secret,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.secret_key,
    google_storage_bucket_iam_member.media,
  ]
}

# What a release does to the database (packages/db/scripts/release.ts): the migrations, then the
# role the services log in as. The deployment runs it before the new version of anything starts.
resource "google_cloud_run_v2_job" "release" {
  project             = var.project_id
  name                = "${var.name}-release"
  location            = var.region
  deletion_protection = false

  template {
    task_count = 1

    template {
      service_account       = local.release_account
      execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
      max_retries           = 0
      timeout               = "900s"

      containers {
        image   = var.image
        command = ["bun"]
        args    = ["packages/db/scripts/release.ts"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        dynamic "env" {
          for_each = local.release_secrets

          content {
            name = env.key

            value_source {
              secret_key_ref {
                secret  = env.value
                version = "latest"
              }
            }
          }
        }

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }
      }

      volumes {
        name = "cloudsql"

        cloud_sql_instance {
          instances = [google_sql_database_instance.main.connection_name]
        }
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.release,
    google_secret_manager_secret_version.database_owner_url,
    google_secret_manager_secret_version.database_url,
    google_sql_database.main,
    google_sql_user.owner,
  ]
}

# An operator's script, run by hand with the arguments it needs: by default the one that makes an
# organisation and invites its first owner (apps/api/scripts/provision-org.ts). It is the API's
# own role in the database, so it can do nothing the API could not.
resource "google_cloud_run_v2_job" "operator" {
  project             = var.project_id
  name                = "${var.name}-operator"
  location            = var.region
  deletion_protection = false

  template {
    task_count = 1

    template {
      service_account       = local.app_account
      execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
      max_retries           = 0
      timeout               = "900s"

      containers {
        image   = var.image
        command = ["bun"]
        args    = ["apps/api/scripts/provision-org.ts"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        dynamic "env" {
          for_each = merge(local.app_settings, local.mail_settings)

          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "env" {
          for_each = merge(local.app_secrets, local.mail_secrets)

          content {
            name = env.key

            value_source {
              secret_key_ref {
                secret  = env.value
                version = "latest"
              }
            }
          }
        }

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }

        volume_mounts {
          name       = "media"
          mount_path = "/media"
        }
      }

      volumes {
        name = "cloudsql"

        cloud_sql_instance {
          instances = [google_sql_database_instance.main.connection_name]
        }
      }

      volumes {
        name = "media"

        gcs {
          bucket        = google_storage_bucket.media.name
          read_only     = false
          mount_options = local.bucket_as_the_image_user
        }
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.app,
    google_secret_manager_secret_iam_member.resend_api_key,
    google_secret_manager_secret_version.auth_secret,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.secret_key,
    google_storage_bucket_iam_member.media,
  ]
}
