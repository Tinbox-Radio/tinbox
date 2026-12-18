output "url" {
  description = "Where the test environment answers."
  value       = module.environment.url
}

output "image_repository" {
  description = "Where the workflow pushes the image."
  value       = module.environment.image_repository
}

output "release_job" {
  description = "The job the workflow runs before anything new starts."
  value       = module.environment.release_job
}

output "operator_job" {
  description = "The job an operator's script is run with."
  value       = module.environment.operator_job
}

output "box" {
  description = "The test environment's own box (machine and zone), once its disk is there."
  value       = module.environment.box
}

output "gate" {
  description = "The gate every box keeps a tunnel to (machine, zone, endpoint)."
  value       = module.environment.gate
}
