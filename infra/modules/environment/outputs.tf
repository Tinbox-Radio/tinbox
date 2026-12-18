output "url" {
  description = "Where people and boxes reach this environment."
  value       = local.public_url
}

output "image_repository" {
  description = "Where the deployment pushes the image: add a name and a tag."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "release_job" {
  description = "The job a deployment runs before anything new starts."
  value       = google_cloud_run_v2_job.release.name
}

output "operator_job" {
  description = "The job an operator's script is run with."
  value       = google_cloud_run_v2_job.operator.name
}

output "media_bucket" {
  description = "Where audio is kept."
  value       = google_storage_bucket.media.name
}

output "database" {
  description = "The database's name for Cloud SQL's connector."
  value       = google_sql_database_instance.main.connection_name
}

output "box" {
  description = "The environment's own box, once it is made: its machine and zone; null until then."
  value = try({
    machine = google_compute_instance.box[0].name
    zone    = google_compute_instance.box[0].zone
  }, null)
}

output "gate" {
  description = "The gate, once it is made: its machine, zone and the address boxes send their tunnel to; null without one."
  value = try({
    machine  = google_compute_instance.gate[0].name
    zone     = google_compute_instance.gate[0].zone
    endpoint = local.gate_endpoint
  }, null)
}
