#!/usr/bin/env bash
set -euo pipefail

mode="${1:-check}"
case "$mode" in apply | check) ;; *) echo "usage: converge.sh [apply|check]" >&2; exit 2 ;; esac
instance="${IROH_INSTANCE:-iroh.supaterm.com}"
box="$(cd "$(dirname "$0")/../box" && pwd)"
export COPYFILE_DISABLE=1
keys="$(mktemp -d)"
trap 'rm -rf "$keys"' EXIT

aws lightsail get-instance-access-details --instance-name "$instance" --protocol ssh \
  --output json >"$keys/access.json"
node -e '
  const fs = require("node:fs");
  const dir = process.argv[1];
  const access = JSON.parse(fs.readFileSync(`${dir}/access.json`, "utf8")).accessDetails;
  fs.writeFileSync(`${dir}/key`, access.privateKey, { mode: 0o600 });
  fs.writeFileSync(`${dir}/key-cert.pub`, access.certKey);
  fs.writeFileSync(
    `${dir}/known_hosts`,
    access.hostKeys.map((key) => `${access.ipAddress} ${key.algorithm} ${key.publicKey}\n`).join(""),
  );
  fs.writeFileSync(`${dir}/target`, `${access.username}@${access.ipAddress}`);
  fs.rmSync(`${dir}/access.json`);
' "$keys"

git -C "$box" ls-files -z | tar -C "$box" --null -T - -czf - | ssh \
  -i "$keys/key" -o CertificateFile="$keys/key-cert.pub" \
  -o UserKnownHostsFile="$keys/known_hosts" -o StrictHostKeyChecking=yes \
  -o IdentitiesOnly=yes -o BatchMode=yes \
  "$(cat "$keys/target")" \
  "work=\$(mktemp -d) && tar -xzf - -C \"\$work\" && sudo bash \"\$work/apply.sh\" $mode; status=\$?; rm -rf \"\$work\"; exit \$status"
