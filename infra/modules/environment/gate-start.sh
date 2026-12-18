#!/usr/bin/env bash
# The gate (gate.tf), at every start of its machine: Compute Engine runs this as root. It makes
# what is missing (WireGuard, the gate's key, its tunnel, the unit that keeps the boxes in step)
# and leaves what is there. Safe to run again.
#
# Every half minute `tinbox-gate-sync` tells the environment's Tinbox the gate's key and is told
# which boxes there are (POST /gate/v1/peers): one line a box, "<box id> <tunnel key> <address>
# <station>.<box>". Those become the tunnel's peers, each let in from its own address alone, and
# names in /etc/hosts, so a person on the gate can `ssh root@<station>.<box>`.
set -euo pipefail

TUNNEL=tinbox-tunnel
PORT=51820
# The gate's end of the tunnel; every box has an address of the same /64 (apps/api/src/services/access.ts).
GATE_ADDRESS=fd5b:1f0e:7a3c::1
PREFIX=fd5b:1f0e:7a3c::/64
HOME_OF_GATE=/etc/tinbox-gate

say() { echo "tinbox-gate: $*"; }

if ! command -v wg >/dev/null || ! command -v jq >/dev/null; then
  say "installing WireGuard's tools"
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q wireguard-tools jq curl
fi

# A box may reach the gate, never another box through it.
cat >/etc/sysctl.d/60-tinbox-gate.conf <<'SYSCTL'
net.ipv4.ip_forward = 0
net.ipv6.conf.all.forwarding = 0
SYSCTL
sysctl -q --system

install -d -m 0700 "$HOME_OF_GATE"
if [ ! -s "$HOME_OF_GATE/private" ]; then
  say "making the gate's key"
  (umask 077 && wg genkey >"$HOME_OF_GATE/private.new")
  mv "$HOME_OF_GATE/private.new" "$HOME_OF_GATE/private"
fi
wg pubkey <"$HOME_OF_GATE/private" >"$HOME_OF_GATE/public"

cat >/usr/local/sbin/tinbox-gate-sync <<'SYNC'
#!/usr/bin/env bash
# Tells the environment's Tinbox the gate's key, and makes the tunnel's peers what it answers.
set -euo pipefail

TUNNEL=tinbox-tunnel
PORT=51820
GATE_ADDRESS=fd5b:1f0e:7a3c::1
PREFIX=fd5b:1f0e:7a3c::/64
HOME_OF_GATE=/etc/tinbox-gate
METADATA=http://metadata.google.internal/computeMetadata/v1

metadata() { curl -fsS --max-time 10 -H 'Metadata-Flavor: Google' "$METADATA/$1"; }

if ! ip link show "$TUNNEL" >/dev/null 2>&1; then
  ip link add "$TUNNEL" type wireguard
fi
wg set "$TUNNEL" private-key "$HOME_OF_GATE/private" listen-port "$PORT"
ip -6 address replace "$GATE_ADDRESS/64" dev "$TUNNEL" nodad
ip link set "$TUNNEL" up
ip -6 route replace "$PREFIX" dev "$TUNNEL"

cloud=$(metadata instance/attributes/tinbox-cloud)
secret=$(metadata instance/attributes/tinbox-gate-token)
access=$(metadata instance/service-accounts/default/token | jq -r .access_token)
token=$(curl -fsS --max-time 10 -H "Authorization: Bearer $access" \
  "https://secretmanager.googleapis.com/v1/$secret/versions/latest:access" | jq -r .payload.data | base64 -d)

# The token goes to curl on its standard input, never on a command line others can read.
peers=$(printf 'header = "Authorization: Bearer %s"\n' "$token" |
  curl -fsS --max-time 20 -K - -H 'Content-Type: application/json' \
    --data "$(jq -cn --arg key "$(cat "$HOME_OF_GATE/public")" '{publicKey: $key}')" \
    "$cloud/gate/v1/peers")

config=$(mktemp)
hosts=$(mktemp)
trap 'rm -f "$config" "$hosts"' EXIT
{
  echo "[Interface]"
  echo "PrivateKey = $(cat "$HOME_OF_GATE/private")"
  echo "ListenPort = $PORT"
} >"$config"
count=0
while read -r box key address name; do
  [ -n "${box:-}" ] || continue
  # What the cloud answers is checked as any input is: a line that is not one is passed over.
  [[ "$key" =~ ^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$ ]] || continue
  [[ "$address" =~ ^fd5b:1f0e:7a3c:0?:[0-9a-f:]+$ ]] || continue
  [[ "$box" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || continue
  [[ "${name:-}" =~ ^[a-z0-9.-]{1,120}$ ]] || name=""
  printf '\n[Peer]\nPublicKey = %s\nAllowedIPs = %s/128\n' "$key" "$address" >>"$config"
  printf '%s box-%s %s\n' "$address" "$box" "$name" >>"$hosts"
  count=$((count + 1))
done <<<"$peers"

wg syncconf "$TUNNEL" "$config"
{
  grep -v ' # tinbox-gate$' /etc/hosts || true
  sed 's/$/ # tinbox-gate/' "$hosts"
} >/etc/hosts.tinbox-gate
mv /etc/hosts.tinbox-gate /etc/hosts
chmod 0644 /etc/hosts
cp "$hosts" "$HOME_OF_GATE/boxes"
chmod 0644 "$HOME_OF_GATE/boxes"
echo "tinbox-gate: $count box(es)"
SYNC
chmod 0755 /usr/local/sbin/tinbox-gate-sync

cat >/usr/local/bin/tinbox-boxes <<'BOXES'
#!/bin/sh
# The boxes the gate knows, and when each was last heard from (WireGuard's latest handshake).
set -eu
echo "Boxes (ssh root@<name>):"
cat /etc/tinbox-gate/boxes 2>/dev/null || true
echo
sudo wg show tinbox-tunnel latest-handshakes 2>/dev/null || true
BOXES
chmod 0755 /usr/local/bin/tinbox-boxes

cat >/etc/systemd/system/tinbox-gate-sync.service <<'UNIT'
[Unit]
Description=Tinbox gate: the boxes' tunnels in step with the cloud
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/tinbox-gate-sync
UNIT

cat >/etc/systemd/system/tinbox-gate-sync.timer <<'UNIT'
[Unit]
Description=Tinbox gate: ask the cloud for its boxes every half minute

[Timer]
OnBootSec=5s
OnUnitInactiveSec=30s
AccuracySec=1s

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now tinbox-gate-sync.timer
systemctl start tinbox-gate-sync.service || say "the first sync did not work; the timer tries again"
say "ready: WireGuard on udp $PORT, the gate at $GATE_ADDRESS in $PREFIX through $TUNNEL"
