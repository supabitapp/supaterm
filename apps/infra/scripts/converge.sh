#!/usr/bin/env bash
set -euo pipefail

mode="${1:-check}"
if [[ "$mode" != check && "$mode" != apply ]] || [ "$#" -gt 2 ]; then
  echo "usage: converge.sh [check|apply] [hostname]" >&2
  exit 2
fi
infra="$(cd "$(dirname "$0")/.." && pwd)"
relays="$infra/relays.json"
if [ "$#" -lt 2 ] && [ -z "${IROH_INSTANCE:-}" ]; then
  hosts="$(jq -er 'keys_unsorted[]' "$relays")"
  status=0
  while read -r host; do
    "$0" "$mode" "$host" </dev/null || status=$?
    [ "$status" = 0 ] || [ "$mode" = check ] || exit "$status"
  done <<<"$hosts"
  exit "$status"
fi
instance="${2-${IROH_INSTANCE:-}}"
if ! [[ "$instance" =~ ^[a-z0-9.-]+$ ]] ||
  ! relay="$(jq -ec --arg host "$instance" '.[$host]' "$relays")"; then
  echo "Unknown relay hostname: $instance" >&2
  exit 2
fi
cloud="$(jq -r .cloud <<<"$relay")"
region="$(jq -r .region <<<"$relay")"
echo "$cloud $region $instance"
box="$infra/box"
export COPYFILE_DISABLE=1
keys="$(mktemp -d)"
trap 'rm -rf "$keys"' EXIT
ssh_options=(
  -i "$keys/key" -o UserKnownHostsFile="$keys/known_hosts" -o StrictHostKeyChecking=yes
  -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10
)

case "$cloud" in
  aws)
    AWS_REGION="$region" aws lightsail get-instance-access-details --instance-name "$instance" \
      --protocol ssh --output json >"$keys/access.json"
    node - "$keys" <<'NODE'
  const fs = require("node:fs");
  const dir = process.argv[2];
  const access = JSON.parse(fs.readFileSync(`${dir}/access.json`, "utf8")).accessDetails;
  fs.writeFileSync(`${dir}/key`, access.privateKey, { mode: 0o600 });
  fs.writeFileSync(`${dir}/key-cert.pub`, access.certKey);
  fs.writeFileSync(
    `${dir}/known_hosts`,
    access.hostKeys.map((key) => `${access.ipAddress} ${key.algorithm} ${key.publicKey}\n`).join(""),
  );
  fs.writeFileSync(`${dir}/target`, `${access.username}@${access.ipAddress}`);
  fs.rmSync(`${dir}/access.json`);
NODE
    ssh_options+=(-o CertificateFile="$keys/key-cert.pub")
    ;;
  oci)
    address="${IROH_ADDRESS:-}"
    host_key="${IROH_HOST_KEY:-}"
    if [ -z "$address" ] || [ -z "$host_key" ]; then
      outputs="$(pulumi -C "$infra" stack output --stack prod --json)"
      address="$(jq -er --arg host "$instance" '.addresses[$host].ipv4' <<<"$outputs")"
      host_key="$(jq -er --arg host "$instance" '.hostKeys[$host]' <<<"$outputs")"
    fi
    (umask 077 && printf '%s\n' "${IROH_SSH_KEY:-$(cat "$HOME/.ssh/supaterm-relay")}" >"$keys/key")
    echo "$address $host_key" >"$keys/known_hosts"
    echo "opc@$address" >"$keys/target"
    ;;
  *)
    echo "Unknown cloud $cloud for $instance" >&2
    exit 2
    ;;
esac

push() {
  git -C "$box" ls-files -z | tar -C "$box" --null -T - -czf - | ssh "${ssh_options[@]}" \
    "$(cat "$keys/target")" \
    "work=\$(mktemp -d) && tar -xzf - -C \"\$work\" && sudo bash \"\$work/apply.sh\" $mode $instance; status=\$?; rm -rf \"\$work\"; exit \$status"
}

for attempt in $(seq 30); do
  status=0
  push || status=$?
  [ "$status" = 255 ] && [ "$attempt" -lt 30 ] || exit "$status"
  echo "ssh unreachable, retrying ($attempt)" >&2
  sleep 10
done
