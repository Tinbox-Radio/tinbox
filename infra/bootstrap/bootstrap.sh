#!/usr/bin/env bash
# One time, by a person who owns the Google Cloud project: lets GitHub deploy Tinbox's TEST
# environment into it, and nothing more. Run it in Cloud Shell (https://shell.cloud.google.com):
#
#   bash bootstrap.sh <project-id>
#
# The project must exist and have a billing account. Safe to run again: what is there is left
# alone, what is missing is added.
#
# What it makes:
#   - the APIs the environment uses, switched on
#   - a bucket for OpenTofu's state (a few kilobytes)
#   - four service accounts, none with a key: the one GitHub deploys as, the one the API and
#     the loops run as, the one a release's database step runs as, the one the gate into boxes
#     runs as (it has no role in the project: it reads its own token, which the deployment says)
#   - a workload identity provider that takes only runs of Tinbox-Radio/tinbox on its main branch,
#     so GitHub holds no key of this project
# It makes no database, no service and nothing that runs: those are the deployment's
# (infra/envs/test), and they start with the first deployment after the settings this prints
# are in the repository.
set -euo pipefail

PROJECT_ID=${1:?"usage: bash bootstrap.sh <project-id>   (the id of an existing project with billing)"}
REGION=${TINBOX_REGION:-europe-west1}

# github.com/Tinbox-Radio/tinbox. The number and not the name: a name can be given up and taken by
# somebody else, the number cannot.
REPOSITORY_ID=1492069402
BRANCH=refs/heads/main

POOL=github
PROVIDER=tinbox
DEPLOYER_ID=tinbox-deployer
APP_ID=tinbox-app
RELEASE_ID=tinbox-release
GATE_ID=tinbox-gate
STATE_BUCKET="${PROJECT_ID}-tofu-state"

APIS=(
  artifactregistry.googleapis.com
  cloudresourcemanager.googleapis.com
  compute.googleapis.com
  iam.googleapis.com
  iamcredentials.googleapis.com
  # Google's door into the gate's SSH (modules/environment/gate.tf), for people.
  iap.googleapis.com
  run.googleapis.com
  secretmanager.googleapis.com
  sqladmin.googleapis.com
  storage.googleapis.com
  sts.googleapis.com
)

# What GitHub's deployer may do in this project: make and change the environment's own
# resources. It cannot change who has access to the project, and cannot make service accounts.
DEPLOYER_ROLES=(
  roles/artifactregistry.admin
  roles/cloudsql.admin
  # The environment's own box (modules/environment/box.tf): its machine and the metadata it
  # is given, its network and the one rule that lets a listener in, and the image its disk is
  # made from.
  roles/compute.instanceAdmin.v1
  roles/compute.networkAdmin
  roles/compute.securityAdmin
  roles/compute.storageAdmin
  roles/run.admin
  roles/secretmanager.admin
  roles/storage.admin
)

say() { printf '\n== %s\n' "$1"; }
stop() {
  printf '\nSTOPPED: %s\n' "$1" >&2
  exit 1
}

# A new service account is not known everywhere at once: what names it is tried a few times.
patiently() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    if "$@"; then return 0; fi
    [ "$attempt" = 6 ] || sleep 5
  done
  return 1
}

account_of() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$PROJECT_ID"; }

ensure_account() {
  local id=$1 name=$2
  if gcloud iam service-accounts describe "$(account_of "$id")" --project "$PROJECT_ID" >/dev/null 2>&1; then
    echo "$(account_of "$id") is there"
  else
    gcloud iam service-accounts create "$id" --project "$PROJECT_ID" --display-name "$name"
  fi
}

grant_in_project() {
  local member=$1 role=$2
  patiently gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member "serviceAccount:${member}" --role "$role" --condition None --quiet >/dev/null ||
    stop "could not give ${role} to ${member}"
  echo "${member} has ${role}"
}

grant_on_account() {
  local account=$1 member=$2 role=$3
  patiently gcloud iam service-accounts add-iam-policy-binding "$account" --project "$PROJECT_ID" \
    --member "$member" --role "$role" --quiet >/dev/null ||
    stop "could not give ${role} on ${account}"
  echo "${role} on ${account}"
}

say "The project"
[[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || stop "\"${PROJECT_ID}\" is not a project id (lower-case letters, digits and dashes)"
[[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || stop "\"${REGION}\" is not a region"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)' 2>/dev/null) ||
  stop "no project \"${PROJECT_ID}\" that you can see. Make it first: https://console.cloud.google.com/projectcreate"
[[ "$PROJECT_NUMBER" =~ ^[0-9]+$ ]] || stop "could not read the number of project \"${PROJECT_ID}\""
billing=$(gcloud billing projects describe "$PROJECT_ID" --format 'value(billingEnabled)' 2>/dev/null || true)
case "${billing,,}" in
  true) echo "${PROJECT_ID} (number ${PROJECT_NUMBER}), billing is on, region ${REGION}" ;;
  false) stop "project \"${PROJECT_ID}\" has no billing account. Link one first: https://console.cloud.google.com/billing/linkedaccount?project=${PROJECT_ID}" ;;
  # Not being able to ask is not a no: switching the APIs on, next, fails with Google's own words if there is none.
  *) echo "${PROJECT_ID} (number ${PROJECT_NUMBER}), region ${REGION}; could not see whether billing is on, going on" ;;
esac

say "The APIs the environment uses (a minute or two the first time)"
gcloud services enable "${APIS[@]}" --project "$PROJECT_ID"

say "Four service accounts, none with a key"
ensure_account "$DEPLOYER_ID" "Tinbox: what GitHub deploys as"
ensure_account "$APP_ID" "Tinbox: the API and the loops"
ensure_account "$RELEASE_ID" "Tinbox: a release's database step"
ensure_account "$GATE_ID" "Tinbox: the gate into boxes"
DEPLOYER=$(account_of "$DEPLOYER_ID")
APP=$(account_of "$APP_ID")
RELEASE=$(account_of "$RELEASE_ID")
GATE=$(account_of "$GATE_ID")

say "What each may do"
for role in "${DEPLOYER_ROLES[@]}"; do
  grant_in_project "$DEPLOYER" "$role"
done
# The two that run things may reach the database through Cloud SQL's connector. Which secrets
# and which bucket each reads is the deployment's to say, on those resources alone.
grant_in_project "$APP" roles/cloudsql.client
grant_in_project "$RELEASE" roles/cloudsql.client
# The deployer may start things as those two and the gate, and as nobody else.
grant_on_account "$APP" "serviceAccount:${DEPLOYER}" roles/iam.serviceAccountUser
grant_on_account "$RELEASE" "serviceAccount:${DEPLOYER}" roles/iam.serviceAccountUser
grant_on_account "$GATE" "serviceAccount:${DEPLOYER}" roles/iam.serviceAccountUser

say "A bucket for OpenTofu's state"
if gcloud storage buckets describe "gs://${STATE_BUCKET}" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "gs://${STATE_BUCKET} is there"
else
  gcloud storage buckets create "gs://${STATE_BUCKET}" --project "$PROJECT_ID" --location "$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets update "gs://${STATE_BUCKET}" --project "$PROJECT_ID" --versioning >/dev/null

say "GitHub may be the deployer: only Tinbox-Radio/tinbox, only its main branch, and without a key"
pool_state=$(gcloud iam workload-identity-pools describe "$POOL" --project "$PROJECT_ID" --location global \
  --format 'value(state)' 2>/dev/null || true)
case "$pool_state" in
  ACTIVE) echo "the pool ${POOL} is there" ;;
  DELETED) gcloud iam workload-identity-pools undelete "$POOL" --project "$PROJECT_ID" --location global >/dev/null ;;
  *) gcloud iam workload-identity-pools create "$POOL" --project "$PROJECT_ID" --location global \
    --display-name "GitHub Actions" >/dev/null ;;
esac
provider_settings=(
  --project "$PROJECT_ID" --location global --workload-identity-pool "$POOL"
  --issuer-uri "https://token.actions.githubusercontent.com"
  --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref"
  --attribute-condition "assertion.repository_id == '${REPOSITORY_ID}' && assertion.ref == '${BRANCH}'"
)
provider_state=$(gcloud iam workload-identity-pools providers describe "$PROVIDER" --project "$PROJECT_ID" \
  --location global --workload-identity-pool "$POOL" --format 'value(state)' 2>/dev/null || true)
case "$provider_state" in
  ACTIVE) gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" "${provider_settings[@]}" >/dev/null ;;
  DELETED)
    gcloud iam workload-identity-pools providers undelete "$PROVIDER" --project "$PROJECT_ID" --location global \
      --workload-identity-pool "$POOL" >/dev/null
    gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" "${provider_settings[@]}" >/dev/null
    ;;
  *) gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" "${provider_settings[@]}" \
    --display-name "Tinbox on GitHub" >/dev/null ;;
esac
POOL_NAME="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}"
grant_on_account "$DEPLOYER" "principalSet://iam.googleapis.com/${POOL_NAME}/attribute.repository_id/${REPOSITORY_ID}" \
  roles/iam.workloadIdentityUser

say "Done. Nothing runs yet and nothing costs yet."
cat <<SETTINGS

Send back what stands between the braces (none of it is a secret). It goes into
infra/envs/test/settings.auto.tfvars.json, and the first deployment follows.

{
  "project_id": "${PROJECT_ID}",
  "project_number": "${PROJECT_NUMBER}",
  "region": "${REGION}",
  "state_bucket": "${STATE_BUCKET}",
  "deployer": "${DEPLOYER}",
  "identity_provider": "${POOL_NAME}/providers/${PROVIDER}"
}
SETTINGS
