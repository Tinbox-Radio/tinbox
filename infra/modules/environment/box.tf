# The environment's own box: a virtual machine on Compute Engine that runs the box's real system
# (box/image) around the clock, as a station's box does, so the player, its updates and the
# cloud's watch on it are tried on something that never sleeps. It has no sound card: it plays
# into the box's sink that plays to nobody (tinbox-nowhere).
#
# Its disk is made by .github/workflows/test-box.yml: the box's disk, built as for any box and
# handed to Compute Engine as an image of the family below. The machine is made only once such
# an image is there, and is never made again for a newer one: a new system reaches it the way it
# reaches any box. Nobody can type at its screen, so the web app's code is given to it as a value
# of its metadata (tinbox-enrolment-code, by the same workflow); the box reads it and enrols
# (box/image/mkosi.extra/usr/lib/tinbox/enrol-google).
#
# It has a network of its own that lets in one thing only: a person listening to what the box
# plays (port 8000, which answers with sound only at a secret word, box/image/mkosi.extra/usr/lib/tinbox/listen).
# It has an address on the internet to reach its Tinbox, its time servers and its updates. It
# runs as no service account: it asks Google for nothing.

locals {
  box_family = "${var.name}-box"
  box_zone   = "${var.region}-b"
  # The machines the listening port is open to.
  box_listen_tag = "${var.name}-box-listen"
  # Made only when asked for and once its disk is there.
  box_disks_ready = var.test_box && length(try(data.google_compute_images.box[0].images, [])) > 0
}

# Where the workflow lays a disk before Compute Engine takes it in. Kept a fortnight: the
# image is what is kept.
resource "google_storage_bucket" "box_disks" {
  count                       = var.test_box ? 1 : 0
  project                     = var.project_id
  name                        = "${var.project_id}-${var.name}-box-disks"
  location                    = var.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = true

  lifecycle_rule {
    condition {
      age = 14
    }
    action {
      type = "Delete"
    }
  }
}

data "google_compute_images" "box" {
  count   = var.test_box ? 1 : 0
  project = var.project_id
  filter  = "family = ${local.box_family}"
}

# A network's own rule turns away whatever was not asked for; the rule below asks for one port.
resource "google_compute_network" "boxes" {
  count                   = var.test_box ? 1 : 0
  project                 = var.project_id
  name                    = "${var.name}-boxes"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "boxes" {
  count         = var.test_box ? 1 : 0
  project       = var.project_id
  name          = "${var.name}-boxes"
  region        = var.region
  network       = google_compute_network.boxes[0].id
  ip_cidr_range = "10.20.0.0/24"
}

# Listening in: the box's port 8000, from anywhere, to the box alone.
resource "google_compute_firewall" "listen" {
  count         = var.test_box ? 1 : 0
  project       = var.project_id
  name          = "${var.name}-box-listen"
  network       = google_compute_network.boxes[0].id
  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.box_listen_tag]

  allow {
    protocol = "tcp"
    ports    = ["8000"]
  }
}

resource "google_compute_instance" "box" {
  count        = local.box_disks_ready ? 1 : 0
  project      = var.project_id
  name         = "${var.name}-box"
  zone         = local.box_zone
  machine_type = var.test_box_machine
  tags         = [local.box_listen_tag]

  boot_disk {
    auto_delete = true
    initialize_params {
      # The newest of the family when the machine is made. The box's own disk layout takes
      # what the disk has beyond the image at its first start (its data partition).
      image = "projects/${var.project_id}/global/images/family/${local.box_family}"
      size  = 20
      type  = "pd-standard"
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.boxes[0].id
    # An address on the internet, for the way out. Nothing comes in: no rule lets it.
    access_config {}
  }

  metadata = {
    # Where the box's Tinbox is (enrol-google reads it).
    tinbox-cloud = local.public_url
  }

  # GRUB is not signed for Secure Boot (box/CLAUDE.md: Secure Boot is not there yet).
  shielded_instance_config {
    enable_secure_boot = false
  }

  scheduling {
    automatic_restart   = true
    on_host_maintenance = "MIGRATE"
  }

  allow_stopping_for_update = true
  deletion_protection       = var.protected

  lifecycle {
    # A newer image does not make the machine again (that would make it nobody's box), and the
    # code the workflow gives it is not taken away.
    ignore_changes = [
      boot_disk[0].initialize_params[0].image,
      metadata["tinbox-enrolment-code"],
      metadata["tinbox-listen-word"],
    ]
  }
}
