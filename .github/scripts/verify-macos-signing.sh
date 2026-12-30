#!/usr/bin/env bash
set -euo pipefail

team=$(node -p 'require("./.github/scripts/apple-team.cjs").resolveVerificationTeamId(process.env.MACOS_SIGNING_TEAM_ID)')
developer_id="=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
release_signer="certificate leaf[subject.OU] = \"$team\""

verify_code() {
  local signers=$1
  shift
  codesign --verify --strict -R "$developer_id and ($signers)" "$@"
}

verify_native_files() {
  local cli_root=${2-} signers sdk sdk_bin sandbox
  if [[ -n "$cli_root" ]]; then
    sdk=$(node --input-type=module -e '
      import { isRuntimeExternalCliDependency } from "./scripts/lib/cli-external-packages.ts";
      import manifest from "./apps/server/package.json" with { type: "json" };
      const names = Object.keys(manifest.dependencies).filter(name =>
        /^@[a-z0-9-]+\/sdk$/.test(name) && isRuntimeExternalCliDependency(name));
      if (names.length !== 1) throw new Error("Expected one external CLI SDK.");
      console.log(names[0]);
    ')
    sdk_bin="$cli_root/node_modules/$sdk-darwin-${cli_root##*-}/bin"
    sandbox=${sdk%/sdk}
    sandbox="${sandbox#@}sandbox"
  fi
  find "$1" -type f -exec file -0 -0 -N {} + |
    while IFS= read -r -d '' path && IFS= read -r -d '' type; do
      [[ "$type" == Mach-O* ]] || continue
      signers=$release_signer
      if [[ -n "$cli_root" && "$type" == 'Mach-O 64-bit executable '* &&
            ( "$path" == "$sdk_bin/rg" || "$path" == "$sdk_bin/$sandbox" ) ]]; then
        signers+=" or (certificate leaf[subject.OU] = \"DCNK4UB866\" and identifier \"${path##*/}\")"
      fi
      verify_code "$signers" "$path"
    done
}

has_credentials_group() {
  jq -e 'any(."com.apple.security.application-groups"[]?; . == "group.com.supaterm.desktop.credentials")' >/dev/null
}

verify_app() {
  local root=$1
  local apps=("$root"/*.app)
  [[ ${#apps[@]} -eq 1 && -d "${apps[0]}" ]] || {
    echo "Expected one macOS app in $root." >&2
    return 1
  }
  verify_code "$release_signer" --deep "${apps[0]}"
  [[ "$(codesign -d -r- "${apps[0]}" 2>/dev/null)" == "$(csreq -r .github/macos-designated-requirement.txt -t)" ]] || {
    echo "The app does not carry .github/macos-designated-requirement.txt." >&2
    return 1
  }
  if [[ "${SUPATERM_DESKTOP_UNTRUSTED_BUNDLE:-}" == false ]]; then
    if ! security cms -D -i "${apps[0]}/Contents/embedded.provisionprofile" |
      plutil -extract Entitlements json -o - -- - |
      has_credentials_group; then
      echo "The embedded profile must grant the saved connections group." >&2
      return 1
    fi
    if ! codesign -d --entitlements - --xml "${apps[0]}" |
      plutil -convert json -o - -- - |
      has_credentials_group; then
      echo "The signed app must carry the saved connections group." >&2
      return 1
    fi
  fi
  verify_native_files "${apps[0]}"
}

archive=$1
work=$(mktemp -d)
mount="$work/volume"
mounted=false
cleanup() {
  if [[ "$mounted" == true ]]; then
    hdiutil detach "$mount" -force >/dev/null || return
  fi
  rm -rf "$work"
}
trap cleanup EXIT

case "$archive" in
  *.dmg)
    # The desktop DMG can be an unsigned container for a signed app.
    if codesign -d "$archive" 2>/dev/null; then
      verify_code "$release_signer" "$archive"
    fi
    hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$archive" >/dev/null
    mounted=true
    verify_app "$mount"
    ;;
  *.zip)
    ditto -x -k "$archive" "$work"
    verify_app "$work"
    ;;
  *.tar.gz)
    tar -xzf "$archive" -C "$work"
    cli_executable=("$work"/*/supaterm)
    verify_code "$release_signer" "${cli_executable[@]}"
    verify_native_files "$work" "${cli_executable[0]%/*}"
    ;;
  *)
    echo "Unsupported macOS release archive: $archive" >&2
    exit 1
    ;;
esac

echo "$archive verified with Developer ID team $team."
