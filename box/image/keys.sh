#!/usr/bin/env bash
# Makes the keys a new system for boxes is signed with (README.md, "Who signs a new system").
#
#   box/image/keys.sh root <folder>
#   box/image/keys.sh signing <folder of the root> <folder> [--days <n>]
#
# root     the root: a key that only ever vouches for signing keys, and its certificate.
#          The key is written locked with a passphrase that is asked for twice (or read from
#          TINBOX_ROOT_PASSPHRASE, for a trial); it stays with the person who keeps it, off
#          every server, and is needed again only to make a new signing key. Its
#          certificate (root.pem) is what a box knows new systems by: it is laid into every
#          disk as box/image/keyring.pem. Good for 20 years.
# signing  a signing key and a certificate the root vouches for, good for --days (default
#          730). The key (signing.key) is not locked: it is what the release on GitHub signs
#          with, kept there as a secret of the environment "box-release". When it leaks or
#          runs out, a new one is made here and the old one stops being given out; boxes
#          need nothing new, since they trust the root.
#
# Nothing is written over: a folder that holds such a file already is refused. Every key is
# written readable by its owner alone. Needs openssl.
set -euo pipefail
umask 077

fail() {
  printf 'keys.sh: %s\n' "$1" >&2
  exit 1
}
usage() {
  printf 'keys.sh: %s\n' "$1" >&2
  printf 'usage: box/image/keys.sh root <folder>\n       box/image/keys.sh signing <folder of the root> <folder> [--days <n>]\n' >&2
  exit 2
}
command -v openssl >/dev/null || fail "needs openssl"

# fresh <folder> <file>...: the folder, made when it is not there, with none of the files.
fresh() {
  mkdir -p "$1"
  folder=$1
  shift
  for file in "$@"; do
    [ ! -e "$folder/$file" ] || fail "$folder/$file is there already: nothing is written over"
  done
}

root() {
  [ "$#" = 1 ] || usage "root takes one folder"
  out=$1
  fresh "$out" root.key root.pem
  config=$(mktemp)
  making=$(mktemp -d "$out/.making.XXXXXX")
  trap 'rm -rf "$config" "$making"' EXIT
  cat >"$config" <<'CONFIG'
[req]
distinguished_name = name
prompt = no
x509_extensions = root
[name]
O = Tinbox
CN = Tinbox box systems root
[root]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
CONFIG
  if [ -z "${TINBOX_ROOT_PASSPHRASE:-}" ]; then
    printf 'A passphrase for the root key (at least 12 characters; keep it apart from the key):\n' >&2
    read -r -s -p 'Passphrase: ' first
    printf '\n' >&2
    read -r -s -p 'Again: ' second
    printf '\n' >&2
    [ "$first" = "$second" ] || fail "the two passphrases differ"
    [ "${#first}" -ge 12 ] || fail "the passphrase is shorter than 12 characters"
    export TINBOX_ROOT_PASSPHRASE=$first
  fi
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-384 -aes-256-cbc \
    -pass env:TINBOX_ROOT_PASSPHRASE -out "$making/root.key" 2>/dev/null ||
    fail "openssl made no root key"
  openssl req -new -x509 -config "$config" -key "$making/root.key" \
    -passin env:TINBOX_ROOT_PASSPHRASE -sha384 -days 7305 -out "$making/root.pem" 2>/dev/null ||
    fail "openssl made no certificate for the root"
  chmod 0644 "$making/root.pem"
  # Both, or neither.
  mv "$making/root.key" "$making/root.pem" "$out/"
  printf 'The root key: %s (locked; keep it off every server, with a copy somewhere else)\n' "$out/root.key"
  printf 'Its certificate: %s (commit it as box/image/keyring.pem)\n' "$out/root.pem"
}

signing() {
  [ "$#" -ge 2 ] || usage "signing takes the folder of the root and a folder"
  from=$1
  out=$2
  shift 2
  days=730
  while [ "$#" -gt 0 ]; do
    case $1 in
    --days)
      [ "$#" -ge 2 ] || usage "--days needs a number"
      days=$2
      shift 2
      ;;
    *) usage "unknown: $1" ;;
    esac
  done
  case $days in
  '' | *[!0-9]*) usage "--days takes a whole number of days" ;;
  esac
  if [ "$days" -lt 1 ] || [ "$days" -gt 1830 ]; then usage "--days is 1 to 1830"; fi
  if [ ! -r "$from/root.key" ] || [ ! -r "$from/root.pem" ]; then fail "$from holds no root.key and root.pem"; fi
  fresh "$out" signing.key signing.pem
  config=$(mktemp)
  request=$(mktemp)
  making=$(mktemp -d "$out/.making.XXXXXX")
  trap 'rm -rf "$config" "$request" "$making"' EXIT
  cat >"$config" <<'CONFIG'
[signing]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
CONFIG
  if [ -z "${TINBOX_ROOT_PASSPHRASE:-}" ]; then
    read -r -s -p 'The root key'"'"'s passphrase: ' given
    printf '\n' >&2
    export TINBOX_ROOT_PASSPHRASE=$given
  fi
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$making/signing.key" 2>/dev/null ||
    fail "openssl made no signing key"
  openssl req -new -key "$making/signing.key" -subj "/O=Tinbox/CN=Tinbox box systems $(date -u +%Y-%m-%d)" \
    -out "$request" 2>/dev/null || fail "openssl made no request for the signing key"
  openssl x509 -req -in "$request" -CA "$from/root.pem" -CAkey "$from/root.key" \
    -passin env:TINBOX_ROOT_PASSPHRASE -set_serial "0x$(openssl rand -hex 16)" -sha256 -days "$days" \
    -extfile "$config" -extensions signing -out "$making/signing.pem" 2>/dev/null ||
    fail "the root did not vouch for the signing key (is the passphrase right?)"
  chmod 0644 "$making/signing.pem"
  openssl verify -CAfile "$from/root.pem" -purpose smimesign "$making/signing.pem" >/dev/null ||
    fail "the root's certificate does not hold the signing key's"
  mv "$making/signing.key" "$making/signing.pem" "$out/"
  printf 'The signing key: %s (paste it into GitHub as the secret BOX_SIGNING_KEY of the environment box-release)\n' "$out/signing.key"
  printf 'Its certificate: %s (the secret BOX_SIGNING_CERT), good for %s days\n' "$out/signing.pem" "$days"
}

[ "$#" -ge 1 ] || usage "say root or signing"
what=$1
shift
case $what in
root) root "$@" ;;
signing) signing "$@" ;;
*) usage "unknown: $what" ;;
esac
