#!/usr/bin/env bash
set -euo pipefail

mode="${1:-check}"
if [[ "$mode" != check && "$mode" != apply ]] || [ "$#" -gt 2 ]; then
  echo "usage: converge.sh [check|apply] [hostname]" >&2
  exit 2
fi
relays="$(dirname "$0")/../relays.json"
if [ "$#" -lt 2 ] && [ -z "${IROH_INSTANCE:-}" ]; then
  hosts="$(jq -er '.[]' "$relays")"
  status=0
  while read -r host; do
    "$0" "$mode" "$host" </dev/null || status=$?
    [ "$status" = 0 ] || [ "$mode" = check ] || exit "$status"
  done <<<"$hosts"
  exit "$status"
fi
instance="${2-${IROH_INSTANCE:-}}"
if ! [[ "$instance" =~ ^[a-z0-9.-]+$ ]] ||
  ! AWS_REGION="$(jq -er --arg host "$instance" 'to_entries[] | select(.value == $host) | .key' "$relays")"; then
  echo "Unknown relay hostname: $instance" >&2
  exit 2
fi
export AWS_REGION
echo "$AWS_REGION $instance"
box="$(cd "$(dirname "$0")/../box" && pwd)"
export COPYFILE_DISABLE=1
keys="$(mktemp -d)"
trap 'rm -rf "$keys"' EXIT

aws lightsail get-instance-access-details --instance-name "$instance" --protocol ssh \
  --output json >"$keys/access.json"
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

git -C "$box" ls-files -z | tar -C "$box" --null -T - -czf - | ssh \
  -i "$keys/key" -o CertificateFile="$keys/key-cert.pub" \
  -o UserKnownHostsFile="$keys/known_hosts" -o StrictHostKeyChecking=yes \
  -o IdentitiesOnly=yes -o BatchMode=yes \
  "$(cat "$keys/target")" \
  "work=\$(mktemp -d) && tar -xzf - -C \"\$work\" && sudo bash \"\$work/apply.sh\" $mode $instance; status=\$?; rm -rf \"\$work\"; exit \$status"
