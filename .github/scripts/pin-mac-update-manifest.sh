#!/usr/bin/env bash
set -euo pipefail

# Usage: pin-mac-update-manifest.sh <latest|nightly> <team id> <release assets directory>
#
# Mac apps that accept only the original team read <channel>-mac.yml. Publish this release's Mac
# manifest under the new team's name, and carry the previous release's <channel>-mac.yml forward so
# it keeps describing the last build those apps can install.
channel=$1
team=$2
assets=$3
manifest="$channel-mac.yml"

if [[ "$channel" == nightly ]]; then
  previous=$(gh release download update-feed --pattern nightly.json --output - | jq -er .tag_name)
else
  previous=$(gh release view --json tagName --jq .tagName)
fi

mv "$assets/$manifest" "$assets/$channel-mac-$team.yml"
gh release download "$previous" --pattern "$manifest" --output "$assets/$manifest"
version=$(sed -nE "s/^version: '?([^']+)'?$/\1/p" "$assets/$manifest")
sed -i.bak -E "s#(url|path): supaterm-#\1: ../v$version/supaterm-#" "$assets/$manifest"
rm "$assets/$manifest.bak"
if ! grep -q "url: \.\./v$version/supaterm-$version-arm64\.zip" "$assets/$manifest"; then
  echo "$manifest from $previous does not describe an installable Mac build." >&2
  exit 1
fi
echo "Mac apps that accept only the original team stay on $version."
