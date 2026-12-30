# Mobile forked dependencies

`react-native-screens` and `react-native-enriched-markdown` install from the archives in this directory. Each repacks an archive built by the package's source fork, and its `supacode-fork.json` records that source repository and commit. A change to either archive needs a new native client; an OTA cannot add native APIs.

## Repacking an archive

Use the source fork’s signed release for the exact commit. CI verifies the GitHub build attestation against the fork’s release workflow and branch, then compares every packaged file with that release. Locally built archives and unsigned releases fail the check.

To repack a signed archive, extract it, set `version` to the matching `-supacode.N`, replace its fork metadata file with a `supacode-fork.json` that keeps the original metadata under `source`, update the `files` list, and run `npm pack --ignore-scripts`. Every other file stays byte-identical, so compiled JavaScript, declarations and native source always come from one revision. Update `apps/mobile/package.json`, `pnpm-workspace.yaml` and the lockfile with the archive.

## `react-native-screens`

The same iOS binary supports iPhone, iPad, and Duo. Duo support needs a binary built with the iOS 27.1 SDK, so every iOS profile in `eas.json` pins an Xcode 27.1 image. The archive swizzles `addObserverForName:` process-wide to drop a search field observer UIKit leaks, which deadlocked text measurement during a Duo fold. When changing it, check that unrelated observers still receive notifications.

The pnpm patch for the current archive includes the Android sheet layout fix. Remove it when the signed archive contains that change.

## `react-native-enriched-markdown`

A pnpm patch in `patches/` starts code blocks wrapped. Rebase it with every repack, drop hunks the new archive already carries, and rename the patch and its `pnpm-workspace.yaml` keys (`allowBuilds` and `patchedDependencies`) with the archive.
