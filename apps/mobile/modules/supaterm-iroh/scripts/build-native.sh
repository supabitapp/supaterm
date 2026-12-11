#!/usr/bin/env bash
# Builds native/iroh for the phone and replaces the libraries under Vendor/.
# Usage: build-native.sh [ios] [android]   (both when no platform is named)

set -euo pipefail

module_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
crate_dir="$(cd "${module_dir}/../../../../native/iroh" && pwd)"
vendor_dir="${module_dir}/Vendor"
target_dir="${crate_dir}/target"
library=libsupaterm_iroh
profile=mobile
ios_deployment_target=18.0
android_api=24
android_page_size=16384

ios_targets=(aarch64-apple-ios aarch64-apple-ios-sim)
android_targets=(
  "arm64-v8a:aarch64-linux-android:aarch64-linux-android"
  "armeabi-v7a:armv7-linux-androideabi:armv7a-linux-androideabi"
  "x86:i686-linux-android:i686-linux-android"
  "x86_64:x86_64-linux-android:x86_64-linux-android"
)

die() {
  printf '[supaterm-iroh] error: %s\n' "$*" >&2
  exit 1
}

log() {
  printf '[supaterm-iroh] %s\n' "$*"
}

build() {
  local target="$1" crate_type="$2"
  shift 2
  if command -v rustup >/dev/null 2>&1; then
    rustup target add "${target}" >/dev/null
  fi
  log "building ${target}"
  cargo rustc --manifest-path "${crate_dir}/Cargo.toml" --target-dir "${target_dir}" --locked \
    --profile "${profile}" --lib --target "${target}" --crate-type "${crate_type}" "$@"
}

build_ios() {
  command -v xcodebuild >/dev/null 2>&1 || die "Xcode is required to build the iOS libraries"
  local framework="${vendor_dir}/SupatermIrohFFI.xcframework" target archive
  local slices=()
  for target in "${ios_targets[@]}"; do
    IPHONEOS_DEPLOYMENT_TARGET="${ios_deployment_target}" build "${target}" staticlib
    archive="${target_dir}/${target}/${profile}/${library}.a"
    # Debug info and local symbols double the archive and change nothing in the linked app.
    # -D keeps the build time and the builder's user id out of it, so a rebuild is identical.
    xcrun strip -D -S -x "${archive}"
    slices+=(-library "${archive}" -headers "${module_dir}/Sources/SupatermIrohFFI")
  done
  rm -rf "${framework}"
  xcodebuild -create-xcframework "${slices[@]}" -output "${framework}" >/dev/null
  # xcodebuild lists the slices in no fixed order, and the list is part of the native fingerprint.
  xcrun python3 -I - "${framework}/Info.plist" <<'PY'
import plistlib
import sys

path = sys.argv[1]
with open(path, "rb") as handle:
    info = plistlib.load(handle)
info["AvailableLibraries"].sort(key=lambda library: library["LibraryIdentifier"])
with open(path, "wb") as handle:
    plistlib.dump(info, handle)
PY
}

find_ndk() {
  if [[ -n "${ANDROID_NDK_HOME:-}" ]]; then
    printf '%s\n' "${ANDROID_NDK_HOME}"
    return
  fi
  local sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -z "${sdk}" ]]; then
    for sdk in "${HOME}/Library/Android/sdk" "${HOME}/Android/Sdk"; do
      [[ -d "${sdk}/ndk" ]] && break
    done
  fi
  find "${sdk}/ndk" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -V | tail -n 1
}

build_android() {
  local ndk toolchain entry abi target clang variable output
  ndk="$(find_ndk)"
  [[ -d "${ndk}" ]] || die "Android NDK not found; set ANDROID_NDK_HOME"
  toolchain="$(find "${ndk}/toolchains/llvm/prebuilt" -mindepth 2 -maxdepth 2 -name bin -print -quit)"
  [[ -x "${toolchain}/llvm-readelf" ]] || die "no LLVM toolchain under ${ndk}"
  log "using NDK ${ndk}"
  for entry in "${android_targets[@]}"; do
    IFS=: read -r abi target clang <<<"${entry}"
    variable="${target//-/_}"
    (
      export "CC_${variable}=${toolchain}/${clang}${android_api}-clang"
      export "AR_${variable}=${toolchain}/llvm-ar"
      export "CARGO_TARGET_$(tr '[:lower:]' '[:upper:]' <<<"${variable}")_LINKER=${toolchain}/${clang}${android_api}-clang"
      build "${target}" cdylib -- -C "link-arg=-Wl,-z,max-page-size=${android_page_size}"
    )
    output="${target_dir}/${target}/${profile}/${library}.so"
    # Google Play rejects a library whose loadable segments are not aligned for 16 KiB pages.
    "${toolchain}/llvm-readelf" -lW "${output}" |
      awk -v align="$(printf '0x%x' "${android_page_size}")" \
        '$1 == "LOAD" { seen = 1; if ($NF != align) bad = 1 } END { exit !seen || bad }' ||
      die "${output} has a LOAD segment that is not ${android_page_size}-byte aligned"
    mkdir -p "${vendor_dir}/android/${abi}"
    cp "${output}" "${vendor_dir}/android/${abi}/${library}.so"
  done
}

command -v cargo >/dev/null 2>&1 || die "cargo is required"

# Keeps the builder's home directory out of the panic messages compiled into the libraries.
cargo_home="${CARGO_HOME:-${HOME}/.cargo}"
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=${cargo_home}=/cargo"$'\x1f'"--remap-path-prefix=${crate_dir}=/supaterm-iroh"

platforms=("$@")
[[ ${#platforms[@]} -gt 0 ]] || platforms=(ios android)
for platform in "${platforms[@]}"; do
  case "${platform}" in
    ios) build_ios ;;
    android) build_android ;;
    *) die "unknown platform: ${platform}" ;;
  esac
done

log "done"
find "${vendor_dir}" -type f \( -name '*.a' -o -name '*.so' \) -exec ls -l {} +
