#!/usr/bin/env bash
set -euo pipefail

module_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
crate_dir="$(cd "${module_dir}/../../../../native/iroh" && pwd)"
vendor_dir="${2:?output directory required}"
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
  "${cargo}" rustc --manifest-path "${crate_dir}/Cargo.toml" --target-dir "${target_dir}" --locked \
    --profile "${profile}" --lib --target "${target}" --crate-type "${crate_type}" "$@"
}

build_ios() {
  command -v xcodebuild >/dev/null 2>&1 || die "Xcode is required to build the iOS libraries"
  local framework="${vendor_dir}/SupatermIrohFFI.xcframework" target archive
  local slices=()
  for target in "${ios_targets[@]}"; do
    IPHONEOS_DEPLOYMENT_TARGET="${ios_deployment_target}" build "${target}" staticlib
    mkdir -p "${vendor_dir}/${target}"
    archive="${vendor_dir}/${target}/${library}.a"
    # Debug info and local symbols double the archive and change nothing in the linked app.
    # -D keeps the build time and the builder's user id out of it, so a rebuild is identical.
    xcrun strip -D -S -x -o "${archive}" "${target_dir}/${target}/${profile}/${library}.a"
    slices+=(-library "${archive}" -headers "${module_dir}/Sources/SupatermIrohFFI")
  done
  xcodebuild -create-xcframework "${slices[@]}" -output "${framework}" >/dev/null
}

build_android() {
  local ndk toolchain entry abi target clang variable output
  ndk="${ANDROID_NDK_HOME}"
  [[ -d "${ndk}" ]] || die "Android NDK not found; set ANDROID_NDK_HOME"
  toolchain="$(find "${ndk}/toolchains/llvm/prebuilt" -mindepth 2 -maxdepth 2 -name bin -print -quit)"
  [[ -x "${toolchain}/llvm-readelf" ]] || die "no LLVM toolchain under ${ndk}"
  log "using NDK ${ndk}"
  # cc-rs infers the Android target from the NDK clang filename, which a compiler shim hides.
  export MBX_CC=0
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

cargo=cargo
if command -v mbx >/dev/null 2>&1 && mbx --version >/dev/null 2>&1; then
  cargo=mbx
fi

# Keeps the builder's home directory out of the panic messages compiled into the libraries.
cargo_home="${CARGO_HOME:-${HOME}/.cargo}"
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=${cargo_home}=/cargo"$'\x1f'"--remap-path-prefix=${crate_dir}=/supaterm-iroh"

case "$1" in
  ios) build_ios ;;
  android) build_android ;;
  *) die "unknown platform: $1" ;;
esac
