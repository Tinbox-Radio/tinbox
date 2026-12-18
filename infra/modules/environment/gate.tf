# The gate: the one way into a box from afar. Every box keeps a WireGuard tunnel to it, from
# wherever the box stands (behind the station's router, which lets nothing in); the box's SSH
# listens on its end of that tunnel alone (box/image/mkosi.extra/usr/lib/tinbox/access).
#
# A person reaches the gate through Google's own door (IAP, signed in as somebody who may in
# this project), and from it a box:
#
#   ssh -o ProxyCommand='gcloud compute ssh tinbox-gate --zone <zone> --tunnel-through-iap -- -W [%h]:22' root@<box's tunnel address>
#
# (infra/README.md, "Into a box from afar"). The gate passes nothing from one box to another:
# it forwards no packets, so a box reaches the gate and nothing else in the tunnel.
#
# The gate asks the environment's Tinbox which boxes there are, every half minute, and tells it
# its own key in the same breath (POST /gate/v1/peers, apps/api/src/routes/gate.ts). It signs in
# with a token of the environment's, which only it and the API read (secrets.tf). It runs as a
# service account of its own that may read that token and nothing more: the bootstrap makes it.

locals {
  gate_zone = "${var.region}-b"
  gate_tag  = "${var.name}-gate"
  # WireGuard's own port.
  gate_port    = 51820
  gate_account = "${var.gate_account_id}@${var.project_id}.iam.gserviceaccount.com"
  # Where the API tells boxes to send their tunnel.
  gate_endpoint = var.gate ? "${google_compute_address.gate[0].address}:${local.gate_port}" : null
  # Where Google's door into machines comes from (IAP's TCP forwarding).
  iap_ranges = ["35.235.240.0/20"]
}

# An address that stays: every box has it written down.
resource "google_compute_address" "gate" {
  count   = var.gate ? 1 : 0
  project = var.project_id
  name    = "${var.name}-gate"
  region  = var.region
}

# A network of its own, whose own rule turns away whatever the two below do not ask for.
resource "google_compute_network" "gate" {
  count                   = var.gate ? 1 : 0
  project                 = var.project_id
  name                    = "${var.name}-gate"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "gate" {
  count         = var.gate ? 1 : 0
  project       = var.project_id
  name          = "${var.name}-gate"
  region        = var.region
  network       = google_compute_network.gate[0].id
  ip_cidr_range = "10.21.0.0/24"
}

# Boxes' tunnels, from anywhere: a box stands wherever a station is.
resource "google_compute_firewall" "gate_tunnels" {
  count         = var.gate ? 1 : 0
  project       = var.project_id
  name          = "${var.name}-gate-tunnels"
  network       = google_compute_network.gate[0].id
  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.gate_tag]

  allow {
    protocol = "udp"
    ports    = [tostring(local.gate_port)]
  }
}

# People, through Google's door alone: the gate's SSH is open to nobody else.
resource "google_compute_firewall" "gate_people" {
  count         = var.gate ? 1 : 0
  project       = var.project_id
  name          = "${var.name}-gate-people"
  network       = google_compute_network.gate[0].id
  direction     = "INGRESS"
  source_ranges = local.iap_ranges
  target_tags   = [local.gate_tag]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

resource "google_compute_instance" "gate" {
  count        = var.gate ? 1 : 0
  project      = var.project_id
  name         = "${var.name}-gate"
  zone         = local.gate_zone
  machine_type = var.gate_machine
  tags         = [local.gate_tag]

  boot_disk {
    auto_delete = true
    initialize_params {
      image = "debian-cloud/debian-13"
      size  = 10
      type  = "pd-standard"
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.gate[0].id
    access_config {
      nat_ip = google_compute_address.gate[0].address
    }
  }

  service_account {
    email  = local.gate_account
    scopes = ["cloud-platform"]
  }

  metadata = {
    # Who may log in is said by the project's own roles, not by keys in metadata.
    enable-oslogin = "TRUE"
    # What the gate's script reads (gate-start.sh): its Tinbox and where its token is.
    tinbox-cloud      = local.public_url
    tinbox-gate-token = google_secret_manager_secret.gate_token[0].id
    # Run at every start: it makes what is missing and leaves the rest (the gate's own key).
    # A change reaches the gate at its next start, and does not make it again.
    startup-script = file("${path.module}/gate-start.sh")
  }

  shielded_instance_config {
    enable_secure_boot = true
  }

  scheduling {
    automatic_restart   = true
    on_host_maintenance = "MIGRATE"
  }

  allow_stopping_for_update = true
  deletion_protection       = var.protected

  lifecycle {
    # A newer Debian does not make the gate again: its key would change under every box.
    ignore_changes = [boot_disk[0].initialize_params[0].image]
  }

  depends_on = [google_secret_manager_secret_iam_member.gate]
}
