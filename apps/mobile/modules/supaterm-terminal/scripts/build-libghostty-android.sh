#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODULE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
VENDOR_DIR="${MODULE_DIR}/../../../../native/libghostty-vt"
PATCH_DIR="${SCRIPT_DIR}/libghostty-android-patches"

GHOSTTY_REVISION="${GHOSTTY_REVISION:-573c4a21e02311ae87844af26b6a7a179f82858e}"
GHOSTTY_SOURCE_DIR="${GHOSTTY_SOURCE_DIR:-${HOME}/.cache/supaterm/ghostty-${GHOSTTY_REVISION:0:8}}"
GHOSTTY_ZIG="${GHOSTTY_ZIG:-$(mise -C "${MODULE_DIR}" which zig)}"
GHOSTTY_ZIG="$(realpath "${GHOSTTY_ZIG}")"
ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-}"

log() {
  printf '[libghostty-vt-android] %s\n' "$*"
}

die() {
  printf '[libghostty-vt-android] error: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "missing required command: $1"
}

ensure_ghostty_source() {
  if [[ ! -d "${GHOSTTY_SOURCE_DIR}/.git" ]]; then
    require_cmd git
    log "cloning Ghostty ${GHOSTTY_REVISION}"
    git clone --filter=blob:none --no-checkout https://github.com/ghostty-org/ghostty.git \
      "${GHOSTTY_SOURCE_DIR}"
    git -C "${GHOSTTY_SOURCE_DIR}" fetch --depth=1 origin "${GHOSTTY_REVISION}"
    git -C "${GHOSTTY_SOURCE_DIR}" checkout --detach "${GHOSTTY_REVISION}"
  fi

  local actual_revision
  actual_revision="$(git -C "${GHOSTTY_SOURCE_DIR}" rev-parse HEAD)"
  [[ "${actual_revision}" == "${GHOSTTY_REVISION}" ]] || \
    die "expected Ghostty ${GHOSTTY_REVISION}, found ${actual_revision}"
}

apply_ghostty_patches() {
  [[ -d "${PATCH_DIR}" ]] || return

  local patch_file patch_name
  for patch_file in "${PATCH_DIR}"/*.patch; do
    [[ -e "${patch_file}" ]] || continue
    patch_name="$(basename "${patch_file}")"
    if git -C "${GHOSTTY_SOURCE_DIR}" apply --reverse --check "${patch_file}" >/dev/null 2>&1; then
      log "patch already applied: ${patch_name}"
      continue
    fi
    log "applying patch: ${patch_name}"
    git -C "${GHOSTTY_SOURCE_DIR}" apply --check "${patch_file}"
    git -C "${GHOSTTY_SOURCE_DIR}" apply "${patch_file}"
  done
}

# A local build still produces all four libraries. CI builds one ABI per runner.
requested_abi="${1-all}"
case "$requested_abi" in
  all | arm64-v8a | armeabi-v7a | x86 | x86_64) ;;
  *) die "unknown Android ABI: $requested_abi" ;;
esac

if [[ -z "${ANDROID_NDK_HOME}" ]]; then
  die "ANDROID_NDK_HOME must point to an installed Android NDK"
fi
[[ -d "${ANDROID_NDK_HOME}" ]] || die "Android NDK not found: ${ANDROID_NDK_HOME}"

ensure_ghostty_source
apply_ghostty_patches

strip_tool="${ANDROID_NDK_HOME}/toolchains/llvm/prebuilt"
strip_tool="$(find "${strip_tool}" -path '*/bin/llvm-strip' -print -quit)"
[[ -x "${strip_tool}" ]] || die "llvm-strip not found under ${ANDROID_NDK_HOME}"

targets=(
  "arm64-v8a:aarch64-linux-android"
  "armeabi-v7a:arm-linux-androideabi"
  "x86:x86-linux-android"
  "x86_64:x86_64-linux-android"
)

build_root="$(mktemp -d)"
trap 'rm -rf "${build_root}"' EXIT
mkdir -p "${VENDOR_DIR}/include"

for entry in "${targets[@]}"; do
  abi="${entry%%:*}"
  [[ "$requested_abi" == all || "$abi" == "$requested_abi" ]] || continue
  target="${entry#*:}"
  prefix="${build_root}/${abi}"
  log "building ${abi} (${target})"
  (
    cd "${GHOSTTY_SOURCE_DIR}"
    ANDROID_NDK_HOME="${ANDROID_NDK_HOME}" "${GHOSTTY_ZIG}" build \
      -Demit-lib-vt \
      -Dtarget="${target}" \
      -Doptimize=ReleaseFast \
      -Dstrip=true \
      -Dsimd=false \
      -p "${prefix}"
  )

  mkdir -p "${MODULE_DIR}/android/src/main/jniLibs/${abi}"
  cp -L "${prefix}/lib/libghostty-vt.so" \
    "${MODULE_DIR}/android/src/main/jniLibs/${abi}/libghostty-vt.so"
  "${strip_tool}" --strip-unneeded \
    "${MODULE_DIR}/android/src/main/jniLibs/${abi}/libghostty-vt.so"
done

# The canonical headers come from the arm64 build.
if [[ "$requested_abi" == all || "$requested_abi" == arm64-v8a ]]; then
  rm -rf "${VENDOR_DIR}/include/ghostty"
  cp -R "${build_root}/arm64-v8a/include/ghostty" "${VENDOR_DIR}/include/ghostty"
  cp "${GHOSTTY_SOURCE_DIR}/LICENSE" "${VENDOR_DIR}/LICENSE"
  printf '%s\n' "${GHOSTTY_REVISION}" > "${VENDOR_DIR}/VERSION"
fi
log "done"
