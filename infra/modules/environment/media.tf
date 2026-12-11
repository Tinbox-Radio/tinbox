# Where audio lives, by SHA-256 per organisation (packages/media). The API and the loops see it
# as the folder /media.
resource "google_storage_bucket" "media" {
  project                     = var.project_id
  name                        = "${var.project_id}-${var.name}-media"
  location                    = var.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = !var.protected

  # A long recording sent in from the web app lands under uploads/ first (an upload's address
  # holds for a week), and the API takes it into the store from there. One nobody finished is
  # taken away after that week.
  lifecycle_rule {
    condition {
      age            = 8
      matches_prefix = ["uploads/"]
    }
    action {
      type = "Delete"
    }
  }
}

resource "google_storage_bucket_iam_member" "media" {
  bucket = google_storage_bucket.media.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${local.app_account}"
}
