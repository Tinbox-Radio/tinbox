#!/usr/bin/env bash
# Reads an environment's settings (what the bootstrap printed) for the workflow that deploys it,
# and prints them as `name=value` lines, the form GitHub takes a step's outputs in:
#
#   infra/envs/settings.sh infra/envs/test/settings.auto.tfvars.json >> "$GITHUB_OUTPUT"
#
# An environment whose settings are all empty is not set up yet: `ready=false`, and the workflow
# deploys nothing. Settings that are half there, or not of the shape they must have, are a
# mistake: nothing is printed and this fails, so that nothing is deployed on a guess.
set -euo pipefail

file=${1:?"usage: infra/envs/settings.sh <settings file>"}
names=(project_id project_number region state_bucket deployer identity_provider)

refuse() {
  printf 'settings: %s\n' "$1" >&2
  exit 1
}

[ -f "$file" ] || refuse "no file ${file}"
jq -e 'type == "object"' "$file" >/dev/null 2>&1 || refuse "${file} is not a JSON object"

declare -A value
filled=0
for name in "${names[@]}"; do
  value[$name]=$(jq -er --arg name "$name" '.[$name] | strings' "$file" 2>/dev/null) ||
    refuse "${name} is missing, or is not text"
  [ -z "${value[$name]}" ] || filled=$((filled + 1))
done

if [ "$filled" = 0 ]; then
  echo "ready=false"
  exit 0
fi
[ "$filled" = "${#names[@]}" ] || refuse "some settings are filled in and some are empty: all six, or none"

project='[a-z][a-z0-9-]{4,28}[a-z0-9]'
[[ "${value[project_id]}" =~ ^${project}$ ]] || refuse "project_id is not a project id"
[[ "${value[project_number]}" =~ ^[0-9]{6,20}$ ]] || refuse "project_number is not a number"
[[ "${value[region]}" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || refuse "region is not a region"
[[ "${value[state_bucket]}" =~ ^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$ ]] || refuse "state_bucket is not a bucket's name"
[[ "${value[deployer]}" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]@(${project})\.iam\.gserviceaccount\.com$ ]] ||
  refuse "deployer is not a service account"
# The account GitHub deploys as lives in the project it deploys to, not in another one.
[ "${BASH_REMATCH[1]}" = "${value[project_id]}" ] || refuse "deployer is a service account of another project"
[[ "${value[identity_provider]}" =~ ^projects/([0-9]+)/locations/global/workloadIdentityPools/[a-z0-9-]{4,32}/providers/[a-z0-9-]{4,32}$ ]] ||
  refuse "identity_provider is not a workload identity provider's name"
[ "${BASH_REMATCH[1]}" = "${value[project_number]}" ] || refuse "identity_provider is of another project"

echo "ready=true"
for name in "${names[@]}"; do
  printf '%s=%s\n' "$name" "${value[$name]}"
done
