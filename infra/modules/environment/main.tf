# One Tinbox environment in one Google Cloud project: the image's registry, the database, the
# media, the secrets, and the image run three ways (the API with the web app, the loops, a
# release's database step). What may reach the project at all (GitHub's deployer, the two service
# accounts things run as) is not made here but by ../../bootstrap, once, by a person: this code
# can change no access of the project.

locals {
  app_account     = "${var.app_account_id}@${var.project_id}.iam.gserviceaccount.com"
  release_account = "${var.release_account_id}@${var.project_id}.iam.gserviceaccount.com"

  # A service's address is known before the service is: Cloud Run makes it of the name, the
  # project's number and the region.
  public_url = "https://${var.name}-${var.project_number}.${var.region}.run.app"

  # Cloud Run hands the database to a container as a socket in this folder. No address of the
  # database is open to anything else: it takes no connection from any network.
  database_socket = "/cloudsql/${google_sql_database_instance.main.connection_name}"
  database_at     = "localhost/${google_sql_database.main.name}?host=${local.database_socket}"

  # The image runs as this user (the Dockerfile's `USER bun`); a mounted bucket is root's unless told.
  image_user = 1000
}
