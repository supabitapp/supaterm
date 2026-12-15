#!/usr/bin/env bash
set -euo pipefail

mode="${1:?missing mode}"
box="$(cd "$(dirname "$0")" && pwd)"
files="$box/files"
. /etc/os-release
roots=("$files" "$box/os/$ID")

hostname="${2:?missing relay hostname}"
sed -i "s/@HOSTNAME@/$hostname/g" "$files/etc/iroh-relay/config.toml"

iroh_version=v1.7.0
arch="$(uname -m)"
case "$arch" in
  x86_64)
    iroh_archive_sha256=5bae9cb4a5cc08a727d2dc8cb1572908daf1311db60daff863b60cb021f53704
    iroh_binary_sha256=5465f4ec019f1d6feb0dcf5d0f311d9ed4660034f834d6c1f36a0f9974109149
    ;;
  aarch64)
    iroh_archive_sha256=20ce9b66f2f288e6c7ae7debd3db798c9ae0d3a6d2ed3d16d7ef825377062171
    iroh_binary_sha256=eb7ca8f79a26853235d9195bf7855dd61a24670687cba5dbb617716957f152b2
    ;;
  *)
    echo "Unsupported architecture: $arch" >&2
    exit 2
    ;;
esac
iroh_archive="iroh-relay-$iroh_version-$arch-unknown-linux-musl.tar.gz"
iroh_binary=/usr/local/bin/iroh-relay
relay_unit=iroh-relay.service
relay_inputs=("$iroh_binary" /etc/iroh-relay/config.toml "/etc/systemd/system/$relay_unit")
nft_file=/etc/sysconfig/nftables.conf
state_dir=/var/lib/iroh-converge
nft_loaded=$state_dir/nftables-loaded
manifest=$state_dir/managed-files
swapfile=/swapfile
swapfile_mib=1024
packages=(nftables dnf-automatic)
services=("$relay_unit" nftables.service dnf-automatic.timer)
unwanted_services=(firewalld.service)

mapfile -t managed < <(
  for root in "${roots[@]}"; do
    [ -d "$root" ] && (cd "$root" && find . -type f)
  done | sed 's|^\./||' | sort
)
mapfile -t sysctl_files < <(printf '/%s\n' "${managed[@]}" | grep '^/etc/sysctl.d/')
mapfile -t modules < <(grep -hv '^[[:space:]]*\(#\|;\|$\)' "$files"/etc/modules-load.d/*.conf)
drift=0

differs() {
  drift=1
  echo "differs: $1"
  [ "$mode" = apply ]
}

sha() {
  sha256sum "$1" 2>/dev/null | cut -d' ' -f1
}

source_of() {
  local root
  for root in "${roots[@]}"; do
    [ -f "$root/$1" ] && echo "$root/$1" && return
  done
}

ensure_swap() {
  swapon --show=NAME --noheadings | grep -qxF "$swapfile" && return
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

converge_files() {
  local rel source
  for rel in "${managed[@]}"; do
    source="$(source_of "$rel")"
    [ "$(sha "$source")" = "$(sha "/$rel")" ] && continue
    differs "/$rel" || continue
    install -D -m 0644 "$source" "/$rel.converge"
    mv "/$rel.converge" "/$rel"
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
}

record_manifest() {
  [ "$mode" = apply ] || return 0
  install -d "$state_dir"
  printf '%s\n' "$@" | sort -u >"$manifest.converge"
  mv "$manifest.converge" "$manifest"
}

prune_dropped() {
  local rel
  while read -r rel; do
    printf '%s\n' "${managed[@]}" | grep -qxF "$rel" && continue
    [ -e "/$rel" ] || continue
    differs "/$rel (no longer declared)" || continue
    rm -f "/$rel"
  done <"$manifest"
}

units_stale() {
  [ "$(systemctl show -p NeedDaemonReload --value "$relay_unit")" = yes ]
}

relay_stale() {
  local started
  started="$(systemctl show -p ActiveEnterTimestamp --timestamp=us+utc --value "$relay_unit")"
  [ -n "$started" ] || return 0
  local newer
  newer="$(find "${relay_inputs[@]}" -newermt "$started")" || return 0
  [ -n "$newer" ]
}

modules_stale() {
  local module
  for module in "${modules[@]}"; do
    [ -d "/sys/module/$module" ] || return 0
  done
  return 1
}

sysctl_stale() {
  local file key value
  for file in "${sysctl_files[@]}"; do
    [ -f "$file" ] || return 0
    while IFS='=' read -r key value || [ -n "$key" ]; do
      key="$(echo "$key" | xargs)"
      [ -z "$key" ] || [ "${key:0:1}" = "#" ] && continue
      [ "$(sysctl -n "$key" 2>/dev/null)" = "$(echo "$value" | xargs)" ] || return 0
    done <"$file"
  done
  return 1
}

nft_fingerprint() {
  echo "$(sha "$nft_file") $(nft -s -t list table inet iroh_limits | sha256sum | cut -d' ' -f1)"
}

nft_stale() {
  nft list table inet iroh_limits >/dev/null 2>&1 || return 0
  [ "$(cat "$nft_loaded" 2>/dev/null)" != "$(nft_fingerprint)" ]
}

load_nft() {
  nft -f "$nft_file"
  install -d "$state_dir"
  nft_fingerprint >"$nft_loaded"
}

activate_if_stale() {
  local name="$1" stale="$2"
  shift 2
  "$stale" || return 0
  differs "$name not active" || return 0
  "$@"
}

relay_answers() {
  curl -fs -o /dev/null --max-time 2 http://127.0.0.1:9090/metrics
}

ensure_relay_answers() {
  if [ "$mode" = apply ]; then
    for _ in $(seq 30); do
      relay_answers && return
      sleep 1
    done
  fi
  relay_answers && return
  drift=1
  echo "differs: $relay_unit is not answering on 127.0.0.1:9090"
  [ "$mode" = check ] || exit 4
}

ensure_services() {
  local unit
  for unit in "${services[@]}"; do
    systemctl is-enabled --quiet "$unit" 2>/dev/null && systemctl is-active --quiet "$unit" && continue
    differs "$unit not enabled and running" || continue
    systemctl enable --now "$unit"
  done
}

ensure_unwanted_stopped() {
  local unit
  for unit in "${unwanted_services[@]}"; do
    systemctl is-enabled --quiet "$unit" 2>/dev/null || systemctl is-active --quiet "$unit" || continue
    differs "$unit enabled or running" || continue
    systemctl disable --now "$unit"
  done
}

mapfile -t previous < <(cat "$manifest" 2>/dev/null)
ensure_swap
ensure_packages
ensure_unwanted_stopped
record_manifest "${previous[@]}" "${managed[@]}"
converge_files
converge_binary
[ -f "$manifest" ] && prune_dropped
activate_if_stale "systemd units" units_stale systemctl daemon-reload
activate_if_stale "$relay_unit config" relay_stale systemctl restart "$relay_unit"
activate_if_stale "kernel modules" modules_stale modprobe -a "${modules[@]}"
activate_if_stale "$nft_file" nft_stale load_nft
activate_if_stale "sysctl settings" sysctl_stale sysctl -q -p "${sysctl_files[@]}"
ensure_services
ensure_relay_answers
record_manifest "${managed[@]}"

if [ "$drift" = 0 ]; then
  echo "in sync"
elif [ "$mode" = check ]; then
  exit 3
fi
