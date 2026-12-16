#!/usr/bin/env bash
set -euo pipefail

team=$(node -p 'require("./.github/scripts/apple-team.cjs").resolveAppleTeamId(process.env.MACOS_SIGNING_TEAM_ID)')
requirement="=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\""

verify_code() {
  codesign --verify --strict -R "$requirement" "$@"
}

verify_native_files() {
  find "$1" -type f -exec file -0 -0 -N {} + |
    while IFS= read -r -d '' path && IFS= read -r -d '' type; do
      if [[ "$type" == Mach-O* ]]; then verify_code "$path"; fi
    done
}

verify_app() {
  local root=$1
  local apps=("$root"/*.app)
  [[ ${#apps[@]} -eq 1 && -d "${apps[0]}" ]] || {
    echo "Expected one macOS app in $root." >&2
    return 1
  }
  verify_code --deep "${apps[0]}"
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
    if [[ "$archive" == */supaterm-installer.dmg ]] || codesign -d "$archive" 2>/dev/null; then
      verify_code "$archive"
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
    verify_code "$work"/*/supaterm
    verify_native_files "$work"
    ;;
  *)
    echo "Unsupported macOS release archive: $archive" >&2
    exit 1
    ;;
esac

echo "$archive verified with Developer ID team $team."
