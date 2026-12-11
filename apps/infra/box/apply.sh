#!/usr/bin/env bash
set -euo pipefail

mode="${1:-apply}"
case "$mode" in apply | check) ;; *) echo "usage: apply.sh [apply|check]" >&2; exit 2 ;; esac
files="$(cd "$(dirname "$0")" && pwd)/files"

iroh_version=v1.6.0
iroh_archive="iroh-relay-$iroh_version-x86_64-unknown-linux-musl.tar.gz"
iroh_archive_sha256=273c04f3d7c1d6367276b6b08c84fc573c519233d3bfd6ae826d4b03e8d61167
iroh_binary_sha256=7faa5928087ea7e4502f5ac68ef2927cc3e572d2495741d5109c43f4181fbeb9
iroh_binary=/usr/local/bin/iroh-relay
swapfile=/swapfile
swapfile_mib=1024
packages=(nftables dnf-automatic)

declare -A on_change=(
  [etc/iroh-relay/config.toml]=relay
  [etc/systemd/system/iroh-relay.service]=units
  [etc/sysctl.d/90-bbr.conf]=sysctl
  [etc/sysconfig/nftables.conf]=nft
  [etc/dnf/automatic.conf]=none
)
services=(iroh-relay.service nftables.service dnf-automatic.timer)
owned_dirs=(/etc/iroh-relay)

drift=0
declare -A pending=()

differs() {
  drift=1
  echo "differs: $1"
  [ "$mode" = apply ]
}

sha() {
  sha256sum "$1" 2>/dev/null | cut -d' ' -f1
}

ensure_swap() {
  swapon --show=NAME --noheadings | grep -qx "$swapfile" && return
  differs "$swapfile not active" || return 0
  if [ ! -f "$swapfile" ]; then
    dd if=/dev/zero of="$swapfile.converge" bs=1M count="$swapfile_mib" status=none
    chmod 0600 "$swapfile.converge"
    mkswap "$swapfile.converge" >/dev/null
    mv "$swapfile.converge" "$swapfile"
  fi
  grep -q "^$swapfile " /etc/fstab || echo "$swapfile none swap defaults 0 0" >>/etc/fstab
  swapon "$swapfile"
}

ensure_packages() {
  local missing=() name
  for name in "${packages[@]}"; do
    rpm -q --quiet "$name" || missing+=("$name")
  done
  [ "${#missing[@]}" = 0 ] && return
  differs "packages missing: ${missing[*]}" || return 0
  dnf install -y -q "${missing[@]}"
}

ensure_nft_table() {
  command -v nft >/dev/null && nft list table inet iroh_limits >/dev/null 2>&1 && return
  differs "nftables table iroh_limits not loaded" || return 0
  pending[nft]=1
}

converge_files() {
  local rel
  for rel in "${!on_change[@]}"; do
    [ "$(sha "$files/$rel")" = "$(sha "/$rel")" ] && continue
    differs "/$rel" || continue
    install -D -m 0644 "$files/$rel" "/$rel.converge"
    mv "/$rel.converge" "/$rel"
    pending[${on_change[$rel]}]=1
  done
}

converge_binary() {
  [ "$(sha "$iroh_binary")" = "$iroh_binary_sha256" ] && return
  differs "$iroh_binary" || return 0
  local work
  work="$(mktemp -d)"
  curl -fsSL -o "$work/$iroh_archive" \
    "https://github.com/n0-computer/iroh/releases/download/$iroh_version/$iroh_archive"
  echo "$iroh_archive_sha256  $work/$iroh_archive" | sha256sum -c --quiet -
  tar -xzf "$work/$iroh_archive" -C "$work"
  [ "$(sha "$work/iroh-relay")" = "$iroh_binary_sha256" ]
  install -m 0755 "$work/iroh-relay" "$iroh_binary.converge"
  mv "$iroh_binary.converge" "$iroh_binary"
  rm -rf "$work"
  pending[relay]=1
}

remove_stale() {
  local dir path
  for dir in "${owned_dirs[@]}"; do
    for path in "$dir"/*; do
      [ -e "$path" ] || continue
      [ -n "${on_change[${path#/}]:-}" ] && continue
      differs "$path (not declared)" || continue
      rm -rf "$path"
    done
  done
}

run_pending() {
  [ "$mode" = apply ] || return 0
  [ -n "${pending[units]:-}" ] && systemctl daemon-reload
  [ -n "${pending[sysctl]:-}" ] && sysctl -q -p /etc/sysctl.d/90-bbr.conf
  [ -n "${pending[nft]:-}" ] && nft -f /etc/sysconfig/nftables.conf
  if [ -n "${pending[relay]:-}" ] || [ -n "${pending[units]:-}" ]; then
    systemctl restart iroh-relay.service
  fi
  return 0
}

ensure_services() {
  local unit
  for unit in "${services[@]}"; do
    systemctl is-enabled --quiet "$unit" 2>/dev/null && systemctl is-active --quiet "$unit" && continue
    differs "$unit not enabled and running" || continue
    systemctl enable --now "$unit"
  done
}

ensure_swap
ensure_packages
converge_files
ensure_nft_table
converge_binary
remove_stale
run_pending
ensure_services

if [ "$drift" = 0 ]; then
  echo "in sync"
elif [ "$mode" = check ]; then
  exit 3
fi
