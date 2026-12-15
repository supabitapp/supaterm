#!/usr/bin/env bash
set -euo pipefail

repo=supabitapp/supaterm
compartment_name=supaterm-relays
region="$(jq -er '[.[] | select(.cloud == "oci") | .region] | unique | if length == 1 then .[0] else error("expected one OCI region") end' "$(dirname "$0")/../relays.json")"
tenancy="$(sed -n 's/^tenancy *= *//p' "$HOME/.oci/config" | head -1)"
ssh_key="$HOME/.ssh/supaterm-relay"

query() {
  oci "$@" --all --raw-output 2>/dev/null || true
}

compartment="$(query iam compartment list -c "$tenancy" --name "$compartment_name" \
  --lifecycle-state ACTIVE --query 'data[0].id')"
if [ -z "$compartment" ]; then
  compartment="$(oci iam compartment create -c "$tenancy" --name "$compartment_name" \
    --description "Supaterm iroh relays, managed by apps/infra" \
    --wait-for-state ACTIVE --raw-output --query data.id)"
fi

ensure_policy() {
  local name="$1" statements="$2" id
  id="$(query iam policy list -c "$tenancy" --name "$name" --query 'data[0].id')"
  if [ -n "$id" ]; then
    oci iam policy update --policy-id "$id" --statements "$statements" --force >/dev/null
  else
    oci iam policy create -c "$tenancy" --name "$name" --description "$name" \
      --statements "$statements" >/dev/null
  fi
}

ensure_principal() {
  local name="$1" description="$2" group user
  group="$(query iam group list -c "$tenancy" --name "$name" --query 'data[0].id')"
  [ -n "$group" ] || group="$(oci iam group create -c "$tenancy" --name "$name" \
    --description "$description" --raw-output --query data.id)"
  user="$(query iam user list -c "$tenancy" --name "$name" --query 'data[0].id')"
  if [ -z "$user" ]; then
    user="$(oci iam user create -c "$tenancy" --name "$name" --description "$description" \
      --raw-output --query data.id)"
    oci iam group add-user --group-id "$group" --user-id "$user" >/dev/null
    oci iam user update-user-capabilities --user-id "$user" --can-use-console-password false \
      --can-use-auth-tokens false --can-use-customer-secret-keys false \
      --can-use-smtp-credentials false >/dev/null
  fi
  echo "$user"
}

store_api_key() {
  local user="$1" work fingerprint environment
  shift
  [ -z "$(query iam user api-key list --user-id "$user" --query 'data[0].fingerprint')" ] || return 0
  work="$(mktemp -d)"
  (umask 077 && openssl genrsa -out "$work/key.pem" 2048 2>/dev/null)
  openssl rsa -pubout -in "$work/key.pem" -out "$work/public.pem" 2>/dev/null
  fingerprint="$(oci iam user api-key upload --user-id "$user" --key-file "$work/public.pem" \
    --raw-output --query data.fingerprint)"
  printf '[DEFAULT]\nuser=%s\nfingerprint=%s\ntenancy=%s\nregion=%s\nkey_file=~/.oci/key.pem\n' \
    "$user" "$fingerprint" "$tenancy" "$region" >"$work/config"
  for environment in "$@"; do
    gh secret set OCI_CONFIG --repo "$repo" ${environment:+--env "$environment"} <"$work/config"
    gh secret set OCI_API_KEY --repo "$repo" ${environment:+--env "$environment"} <"$work/key.pem"
  done
  rm -rf "$work"
  echo "api key: $user $fingerprint"
}

preview="$(ensure_principal supaterm-infra-preview "GitHub Actions previews apps/infra")"
deploy="$(ensure_principal supaterm-infra-deploy "GitHub Actions deploys apps/infra")"
ensure_policy supaterm-infra-preview \
  "[\"Allow group supaterm-infra-preview to read all-resources in compartment $compartment_name\"]"
ensure_policy supaterm-infra-deploy "$(jq -nc --arg c "$compartment_name" '[
  "Allow group supaterm-infra-deploy to manage virtual-network-family in compartment \($c)",
  "Allow group supaterm-infra-deploy to manage instance-family in compartment \($c)"
]')"

store_api_key "$preview" ""
store_api_key "$deploy" infra infra-drift

[ -f "$ssh_key" ] || ssh-keygen -q -t ed25519 -N '' -C supaterm-relay-deploy -f "$ssh_key"
for environment in infra infra-drift; do
  gh secret set IROH_SSH_KEY --repo "$repo" --env "$environment" <"$ssh_key"
done

echo "compartment: $compartment"
echo "ssh key:     $(cat "$ssh_key.pub")"
