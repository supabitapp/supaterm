# Release Checklist

> For maintainers. Using Supaterm? See [docs/user](../user/).

This document covers stable releases across desktop, server, web, and mobile, plus nightly desktop releases.

## Browser Touch ID passkeys

Signed macOS builds enable the in-app browser's device-bound Touch ID passkeys only when a
Developer ID provisioning profile grants `<TEAM_ID>.com.supaterm.desktop.webauthn` in
`keychain-access-groups`. Set the optional `MACOS_PROVISIONING_PROFILE` release secret to the
base64-encoded profile. PR previews use `MACOS_PREVIEW_PROVISIONING_PROFILE` when set. They
can reuse the release profile when both workflows select the same signing team. Local packaging
accepts a profile path through `SUPATERM_MACOS_PROVISIONING_PROFILE`.

The packager logs whether Touch ID is enabled and records the authorized group in the signed
package. Verify the installed app with `codesign -d --entitlements :- <app-path>` and create,
then use, a passkey in its Browser panel. Unsigned builds and profiles without the group leave
Touch ID disabled. These credentials stay on that Mac; system credential-provider ceremonies
are not enabled by this configuration.

## Version numbers

Public releases use `YY.MINOR.PATCH`, starting at `26.0.0` in 2026. Maintainers manually bump
the major to `27` in 2027; the release workflow treats it as an ordinary version number.
For a major bump, pass the new version to the stable release workflow. Its finalization commit
updates the package manifests and Expo config together. Each store keeps its own increasing build
number. The public version and source commit are shared across platforms.

## What the workflow does

- Workflow: `.github/workflows/release.yml`
- Triggers:
  - manual `workflow_dispatch` with `channel=stable`, the normal way to ship stable. Stable
    and nightly dispatches must select `main`; preview may select any branch. The channel defaults
    to preview so an omitted selection cannot publish a stable release.
  - push tag matching `v*.*.*` for a stable release of an explicit commit
  - scheduled nightly check (see [Nightly builds](#nightly-builds))
  - manual `workflow_dispatch` with `channel=nightly`
  - manual `workflow_dispatch` with `channel=preview`, the maintainers' test train. It exercises the release flow up to a draft release (build, sign, notarize, smoke) for a commit that end users must never receive, which is how an unmerged branch or a risky change gets a real release run before it lands. It builds the triggering commit with nightly's versioning under the `preview` prerelease identifier (`0.0.41-preview.<date>.<run>`) and leaves its GitHub prerelease as a draft. It publishes nothing to npm; `check_cli_publish` still runs its dry run under the `preview` dist-tag. It stays a draft because a draft has no git tag, and published preview tags hide nightlies from the updater (see [Update feed](#update-feed)). Do not publish a preview draft by hand. Preview runs only on manual dispatch, its desktop builds carry no update feed, and no updater manifest (`latest*.yml`, `nightly*.yml`, blockmaps) is attached, so a stable or nightly install cannot be offered one. The only ways onto a new preview are by hand: the draft release, which maintainers can open, and the run's Actions artifacts. A draft's files are not public, so `SUPATERM_CHANNEL=preview` and `supaterm update --channel preview` see only previews published before this rule, and `npx supaterm@preview` resolves only a preview published before it. Rebase a branch onto `main` before dispatching a preview from it. The run uses the branch's own `release.yml`, and an older copy publishes the preview with a tag. The release itself is named as a maintainer test build and its body is a warning rather than generated notes: a changelog of unmerged branch history is not a changelog, and nightly and stable notes are unaffected because each series resolves its previous tag within its own channel. The `app.supaterm.com` link forwarding and AUR are skipped. Keep it; it costs nothing when idle.
- A manual stable release builds the commit of the latest published nightly, not `main` HEAD.
  Nightly is the release candidate: verify the nightly, then promote it. Merges to `main` keep
  landing while you verify and never leak into the stable build.
  - The version defaults to the one the nightly previewed (`0.0.39-nightly.*` ships as `0.0.39`).
    Pass the `version` input to override it, for example for a minor bump.
  - The stable tag is created on the nightly's commit when the GitHub Release is published.
  - Pushing a `vX.Y.Z` tag by hand still works and builds exactly the tagged commit. Use it when
    the commit to ship is not the latest nightly, such as a cherry-picked fix on a release branch.
- Runs lint, typecheck, and tests alongside artifact builds. Publishing waits for every check.
- Builds the platform-independent JS (server bundle, web client, Electron main) once in the `build_bundle` job and hands it to every platform job as the `js-bundle` artifact; the platform jobs only package it, so no runner rebuilds it.
- Builds six desktop artifacts in parallel for both channels, each as its own job (`desktop_<platform>_<arch>`, one call of `release-desktop.yml`), gated only on the bundle. macOS and Linux targets build on hardware of their own architecture. Both Windows targets build and sign (with jsign) on a Linux runner, which packages faster than Windows runners, and a Windows job of the target's architecture (`windows-2025` or `windows-11-arm`, the `verify_runner`) runs the packaged natives and the CLI archive. The Windows jobs wait for the matching Linux CLI archive to build the offline WSL runtime.
  - macOS `arm64` DMG
  - macOS `x64` DMG
  - Linux `x64` and `arm64` AppImage and `.deb`, from one electron-builder run. The `.deb` updates in the app through electron-updater, which installs it with `dpkg`.
  - Windows `x64` and `arm64` NSIS installer
- Opens the packaged Linux x64 AppImage (under Xvfb) and macOS arm64 DMG against a seeded database and opens a thread (`scripts/smoke-desktop-app.ts`). A build whose backend or bundle cannot start fails here, so nothing is published. The database in `scripts/fixtures/desktop-launch` comes from `apps/server/scripts/desktop-launch-fixture.ts` and stays old on purpose: the packaged server must migrate it forward, as it does for upgrading users. Do not regenerate it on schema changes.
- The macOS arm64 CLI job also builds `supaterm-installer.dmg` from `native/mac-installer` (`scripts/build-mac-installer.ts`). Nightly builds it so a broken build shows up there first, but only stable releases publish it. It is a small universal app, and the website's macOS buttons link to it. When opened, it reads `latest-mac.yml` from the release marked latest, downloads the `-arm64.zip` or `-x64.zip` it lists from tag `v<version>`, and checks the sha512, our team ID, and notarization before installing. Copies people have already downloaded keep depending on that feed name, those zip suffixes, the tag format, and the team ID, so changing any of them breaks installers in the wild. It always installs stable, which is why nightly releases do not carry it.
- Publishes one GitHub Release with all produced files.
  - Stable tags with a suffix after `X.Y.Z` (for example `1.2.3-alpha.1`) are published as GitHub prereleases.
  - Only plain stable `X.Y.Z` releases are marked as the repository's latest release.
  - Nightly runs are always GitHub prereleases and never marked latest.
  - Automatically generated release notes are pinned to the previous tag in the same channel, so stable compares to the previous stable tag and nightly compares to the previous nightly tag.
  - After publishing, the `release_notes` job (`scripts/generate-release-notes.ts`) replaces the body of stable and nightly releases with a computed header line, a short Claude Opus 5.5 summary, and GitHub's generated list folded under `<details>`. It reads `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` from the `release-notes-llm` item in the release vault through the `release-notes` fnox profile; the balancer behind them only serves Opus to requests whose system prompt opens with Claude Code's identity line. The summary leaves out commits whose scopes are all mobile; the header counts every first-parent commit. The desktop update popover, on every channel, shows the highlights paragraph and the header counts per release. If the step fails or there is nothing to summarize, the release keeps GitHub's generated notes.
- Includes Electron auto-update metadata (for example `latest*.yml`, `nightly*.yml`, and `*.blockmap`) in release assets.
- Builds a self-contained CLI archive per platform (`supaterm-<version>-<platform>-<arch>.tar.gz`, `.zip` on Windows) in a job of its own beside that target's desktop build and attaches them to the GitHub Release with a `SHA256SUMS` file, on every channel, for five targets: macOS arm64, Linux x64 and arm64, Windows x64 and arm64. Every archive is smoke-tested on hardware of its own architecture, and every one but the Windows archives is also built and signed there. There is no macOS x64 archive: Node single-executables are unsupported on x64 macOS (the SEA docs list macOS as arm64 only) and the binary segfaults on start; the x64 desktop app is Electron and unaffected.
  - The archive holds the server as a Node single-executable (`scripts/build-cli-archive.ts`), so unpacking it needs neither Node, npm, nor a compiler. It is the only form in which Supaterm manages a runtime: the desktop's SSH environments, the boot service, `supaterm update`, and the install scripts all download and verify this archive against `SHA256SUMS`. The `supaterm` npm package exists for people who run `npx supaterm` or `npm install -g supaterm` themselves, and it downloads this same archive too; nothing in the product installs from npm. The `curl | sh` installers are `scripts/install.sh` and `scripts/install.ps1`; the marketing site copies them into its `public/` at build time (`apps/marketing/scripts/stage-install-scripts.mjs`) and serves them at `supaterm.com/install.sh` and `/install.ps1`.
  - Every executable embeds the exact Node in `SEA_NODE_VERSION` (`apps/server/scripts/seaNodeVersion.ts`), the only place that version is set. `build-exe` runs the pack on it through `vp env exec --node`; native builds reject a different host Node, and cross-target builds download that version for their target. TEMPORARY: Linux arm64 executables build only on a Linux arm64 host and are injected with postject, because Node's `--build-sea` output cannot load on 16 or 64 KiB page kernels. Revert when [nodejs/node#67048](https://github.com/nodejs/node/issues/67048) is fixed. Development, CI, and the desktop backend stay on the mise Node, the line Electron ships. Keep the version exact: only exact versions have a `nodejs.org/dist` directory. Runtime changes need a new release version because installed runtimes are cached by that version.
  - Native Linux CLI builds need GNU binutils. For native stack traces, retrieve `supaterm.debug` from the `symbols-linux-<arch>-<version>` artifact within 90 days of the release run. After it expires, use the unstripped Node binary from the matching version and architecture on `nodejs.org/dist`. Match its ELF build ID to the executable before using it with `addr2line`. Strip only the base Node copy before injection. Stripping the finished executable can destroy the embedded CLI on either architecture and break 64 KiB page alignment on ARM64.
  - Release macOS archives are signed with the Developer ID certificate and notarized using the Apple credentials loaded through fnox. Windows executables use the same Azure Trusted Signing setup as the installer. Every native addon in the macOS archive is signed too, since the hardened runtime refuses unsigned libraries.
  - Each archive is extracted and executed (`scripts/smoke-cli-archive.ts`) on its build runner, or on the `verify_runner` for Windows.
- After the GitHub Release is published, publishes the `supaterm` npm package with OIDC trusted publishing from the same workflow file. It is only a launcher (`scripts/npm-launcher/supaterm.mjs`, packed by `scripts/build-npm-launcher.ts`): on first run it downloads its exact version's CLI archive from the GitHub Release (or from `SUPATERM_RELEASE_BASE_URL`), verifies it against `SHA256SUMS`, and unpacks it into `<Supaterm home>/runtime/versions/<version>`, the layout the install scripts and `supaterm update` share. The executables are not on npm: its publish-time scanning can hold 80-250 MB packages back for up to an hour after the launcher is live, and every install in that window would get a launcher with no executable. The old `@supabitapp/supaterm-<platform>-<arch>` packages get no new versions. Because the launcher reads from the release, `publish_cli` runs after `release`, never before. `release` waits for `check_cli_publish`, which packs the launcher and runs `npm publish --dry-run`, so a publish that would fail stops the run before the GitHub Release is public.
  - stable releases publish npm dist-tag `latest`
  - nightly releases publish npm dist-tag `nightly`
  - preview releases publish nothing to npm
  - one-time setup: package `supaterm` needs a trusted publisher registered for this workflow file (see below).
- Stable releases redeploy the `app.supaterm.com` link forwarding Worker after the release is published.
- Release macOS jobs require Apple credentials from 1Password. Windows signing is auto-detected from its Azure secrets.

## Skip automatic publication for one change

A PR title containing `[skip publish]` skips automatic macOS preview builds on open, reopen,
and push. Apply `preview:mac` to request a preview explicitly.

Include `[skip publish]` in the head commit message of a push to `main` to skip automatic
Mobile Production and both push gateway deploys for that push. When squash-merging, keep the
marker in the squash commit message. CI, manual dispatches, and scheduled workflows still run
as usual.

## Apple release controls

Set GitHub Actions **repository variables** to pause publication before changing credentials.
Cancel queued publisher jobs. Wait for active jobs to finish or cancel them before switching credentials.
Start fresh runs using a workflow revision that contains the controls. Older branches, tags and
reruns can bypass a hold.

| Variable             | Value              | Effect                                                                                                                                                         |
| -------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IOS_RELEASE_MODE`   | `hold`             | Pauses production iOS uploads, external TestFlight, store submissions, approved releases and OTA. Verification and withdrawal remain available.                |
| `IOS_RELEASE_MODE`   | `manual`           | Pauses automatic production iOS publication. Allows explicit internal uploads, store review with manual release, and release of the approved build.            |
| `IOS_PREVIEW_HOLD`   | Any nonempty value | Pauses iOS PR build sharing and PR updates.                                                                                                                    |
| `MACOS_RELEASE_HOLD` | Any nonempty value | Pauses scheduled, tag and manual Release publishing. The shared release also carries Linux, Windows, npm and mobile fan-out.                                   |
| `MACOS_PREVIEW_HOLD` | Any nonempty value | Pauses signing and publication of new macOS PR previews.                                                                                                       |
| `PUSH_DEPLOY_HOLD`   | Any nonempty value | Pauses automatic push gateway deploys. Dispatch **Push Gateway Deploy** from `main` with an explicit `staging` or `production` target for a controlled deploy. |

Clear a variable to resume its automation. Other nonempty values for `IOS_RELEASE_MODE` also
pause production iOS publication. Android continues in Mobile Production and Mobile Preview
while the iOS controls are active. For a Mac verification run during a hold, dispatch **Release**
with `channel=preview` and `verify_only=true`. This stores signed builds, including the installer,
as Actions artifacts without creating a GitHub release.

Each signing variable defaults to SUPABIT (`9ZLSJ2GN2B`). Set the relevant variable to
SUPATERM LIMITED (`48P5P2982K`) only when that path is ready. Grant the GitHub `release`
environment's 1Password service account read access to the corresponding item. Use the configured
field names. [fnox configuration](../../.github/fnox.toml)

| Repository variable             | Scope                                   | SUPATERM LIMITED credential                                                                  |
| ------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| `IOS_SIGNING_TEAM_ID`           | Production iOS and App Store automation | `supaterm-ios-app-store-48P5P2982K`, the App Store Connect team API key                      |
| `IOS_PREVIEW_SIGNING_TEAM_ID`   | iOS PR previews                         | Expo preview signing profiles                                                                |
| `MACOS_SIGNING_TEAM_ID`         | macOS releases                          | `supaterm-macos-signing-48P5P2982K`, the Developer ID P12, password and notarization API key |
| `MACOS_PREVIEW_SIGNING_TEAM_ID` | macOS PR previews                       | The macOS item for the selected preview team                                                 |

Before switching teams, dispatch [Apple Credential Access](../../.github/workflows/apple-credential-access.yml)
from `main` and confirm both jobs pass. This verifies that the `release` environment's service
account can read the required SUPATERM LIMITED fields. Verify signing and Apple API authentication
separately.

The iOS variables set the expected signer. Update the applicable Expo signing pin and install the
profiles for the app and each extension in EAS separately. Keep the existing Expo project and
Store app ID. Configure the App Store Connect key used by EAS Submit separately from Fastlane,
and check which TestFlight groups receive uploads automatically. The push deploy hold controls
code deployment. Configure APNs credentials separately for each gateway.
[Expo config](../../apps/mobile/app.config.ts) · [EAS profiles](../../apps/mobile/eas.json) · [Push setup](push.md#deploy-a-gateway)

The Mac installer and existing updaters still trust SUPABIT. Release blocks other signing
teams for stable and nightly builds. Use a verification preview to test new credentials.
Remove the release restriction only after verifying upgrades from installed Mac versions.
[Installer signature check](../../native/mac-installer/Sources/InstallSteps.swift)

### Preserve iOS pairings across a team transfer

Ship the Keychain migration under SUPABIT before transferring the app. Register
`group.com.supaterm.mobile.credentials` for the production app alone and refresh its App Store
profile in EAS. Keep `group.com.supaterm.mobile` for extension data. The
[signing check](../../.github/scripts/verify-ios-signing.cjs) requires the credentials group on
the main app and its profile and rejects it on extensions. An OTA update cannot add this entitlement.

Install the SUPABIT build over a paired App Store installation with notifications enabled and
open it while unlocked. In Console, filter the device logs by the `credential-keychain` category.
Before transferring, require `Credential Keychain migration complete.` in the logs of a fresh
launch and verify saved connections and notification taps during that launch. If migration is
pending, unlock or foreground the app to retry, then repeat the fresh-launch check.
Allow time for users to install and open this release. Anyone who skips it may need to pair again.

After the app transfer completes, [transfer both App Groups](https://developer.apple.com/forums/thread/706128)
before signing the recipient build. Install that build through TestFlight over the migrated
App Store version without uninstalling. Verify that existing connections work without pairing
again and that encrypted notifications still open the right thread.

## Mobile store review

By default, **Release** publishes a plain stable release and its npm launcher, then starts
[Mobile Production](../../.github/workflows/mobile-eas-production.yml) on `main`. It checks the
published tag against the release commit, builds iOS and Android from that commit, and verifies
the version in each signed binary before uploading to TestFlight and Google Play internal testing.
Screenshot capture runs alongside each platform's build. When iOS is included, a workflow
annotation warns if another iOS version is in review or waiting for release. Each platform
runs [Mobile Store Review](../../.github/workflows/mobile-store-review.yml) after its capture
succeeds. Check the Mobile Production run for the review results and exact build numbers.
Apple releases iOS updates automatically after approval. Google Play receives a full production
rollout for review and publishes it under the Play account's publishing settings. Android builds
and submissions require the latest stable tag. This prevents a fresh Play version code from
rolling users back to an older release.

Use **Mobile Production** with `mode=verify` and `platform=ios` to check the selected ref.
Set `source_sha` to pin the expected commit. The workflow uses that ref's version, keeps the
remote build number, and saves an Actions artifact and signing report without uploading to Apple
or writing build history. Verification runs remain available during a hold.

With `IOS_RELEASE_MODE=manual`, a stable Release starts Android only. Ship iOS separately from
`main` using the published stable version.

1. Check TestFlight's automatic distribution settings before uploading.
2. Run **Mobile Production** with `mode=internal`, `platform=ios`, the stable version and its exact
   `source_sha`. It uploads the freshly verified IPA without triggering external beta or store
   review. The upload uses EAS Submit and increments the production build number.
3. Test the build on internal TestFlight. Run **Mobile Store Review** with the run ID and version
   from the build summary and set `ios_build_number` to the build you tested. Manual mode applies
   to both fresh and resumed reviews. Use `manual_release=true` for the same result with
   `IOS_RELEASE_MODE` unset.
4. When Apple approves that exact build, dispatch **iOS Release Approved Build** with its version
   and build number. Check App Store Connect separately for any earlier automatic submission.

Run these workflows on `main` for individual operations.

| Workflow                                                                     | Inputs and effect                                                                                                                                           |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Mobile Production](../../.github/workflows/mobile-eas-production.yml)       | Choose `build`, a platform, and a published stable version (defaults to latest). Builds a new binary and submits it for review.                             |
| [Mobile Store Review](../../.github/workflows/mobile-store-review.yml)       | Enter the platform, version and build run ID. Reuse that ID for `screenshots_run_id` if capture succeeded. Signed artifacts expire after 14 days.           |
| [iOS Release Approved Build](../../.github/workflows/mobile-ios-release.yml) | Enter the version and iOS build number. Only a matching build in Pending Developer Release can be published.                                                |
| [iOS Withdraw Submission](../../.github/workflows/mobile-ios-withdraw.yml)   | Enter the version and iOS build number to cancel a pending review or an unreleased approval. The live app stays available. Resubmission starts review over. |

The iOS operations run one at a time. A new submission stops while another build is in review
or waiting for release. Wait for Apple to finish or withdraw the blocking build. If its status is
Pending Developer Release, use **iOS Release Approved Build** to publish it. Then retry
**Mobile Store Review** with the new build's inputs.
Rerunning a completed operation checks Apple's current state and skips the duplicate request.
If Apple no longer returns a submission ID for an approved build, withdrawal stops. Use
**Cancel This Release** on that version in App Store Connect.

Review checks the signed build manifest against the stable tag. Manual retries capture the
[native screenshot matrix](mobile-app-store-screenshots.md) again unless `screenshots_run_id`
identifies a successful capture from the same commit. The Android assets include a 512-pixel
icon cropped from the production launcher artwork and the checked-in feature graphic. If the
iOS draft version differs or has an attachment besides the workflow's QR file, resolve it in
App Store Connect before retrying.

By default, ordinary pushes to `main` trigger fingerprint-based builds, beta distribution, and compatible OTA
updates. They never start store review. The store binary embeds the stable commit. If a newer
change reached users through an OTA before the binary was built, installing it can temporarily
restore the stable code. Run **Mobile Production** in `update` mode on `main` to republish a
compatible update. Once a version has been submitted to Apple, ship native
changes in the next stable release. The external TestFlight beta goes to `Supaterm Public Beta`.
Retry a failed beta job after any earlier beta review finishes. iOS build reuse requires the native
fingerprint and signing team. The original iOS build records and review manifests (schema 1)
came from SUPABIT and are eligible only for that team. New records (schema 2) require the
team verified from the signed IPA.
If a team's build would share a runtime with an incompatible release, keep OTA paused until a
fresh binary separates the runtimes.

The GitHub `release` environment's [selected iOS profile](#apple-release-controls) reads the App Store Connect
team API key using `OP_SERVICE_ACCOUNT_TOKEN`. The key needs permission to manage releases.
Android uses `EXPO_TOKEN` to download the existing Google Play submission service account from
EAS into a temporary file, which the job removes afterward. Store agreements, privacy declarations,
and account-level access must already be complete.

### App review environment

Apple reviews the app against a hosted example environment on `supacode-app-review.exe.xyz`, an exe.dev
VM. Both iOS lanes write the reviewer instructions from
[`review-notes.txt`](../../apps/mobile/fastlane/review-notes.txt), and the store lane attaches a QR code.
Deliver deletes review attachments it is not given, so an attachment added by hand in App Store Connect
does not survive the next submission. The repository secrets `MOBILE_REVIEW_INVITE_URL` (the
[access page](../../scripts/mobile-review-access/server.ts) invitation) and `MOBILE_REVIEW_PAIRING_URL`
(the URL the QR code encodes) fill them in, and the store lane stops if the VM rejects that QR code.

Pairing codes normally work once, so the access service swaps the QR code's fixed review code for a
fresh one at `/oauth/token`. The VM keeps only SHA-256 digests of the review code and invitation in
`/etc/supacode-review-access.env`. To rotate either, update the digest, restart
`supacode-review-access`, and update the matching secret.

[`update-environment.sh`](../../scripts/mobile-review-access/update-environment.sh) runs daily from
`supacode-review-update.timer`. If a release cannot open the existing database, it archives the state
under `/srv/supacode-review/old-*` and reseeds the examples; any failure restores the previous runtime,
state, and admin token. The VM does not pull these scripts itself: after changing them, copy them to
`/opt/supacode-review/bin` and the bundled `server.mjs` to `/opt/supacode-review/access`.

## Required release credentials

Store `OP_SERVICE_ACCOUNT_TOKEN` in the GitHub `release` environment. Its read-only 1Password service
account needs access to the `Supaterm` vault. The environment must allow `main` for manual and
scheduled releases, plus release tags for tag-triggered runs. Preview branches need explicit access
before dispatch. The [Apple signing team](#apple-release-controls) determines which vault item fnox
reads. Both default profiles use `Supacode Next Apple Desktop Signing`. The `Supacode Next GitHub Release App`
item supplies these fields.

- `RELEASE_APP_ID`
- `RELEASE_APP_PRIVATE_KEY`

Credential lookup failures stop the job. The finalize job uses the App credentials to commit and push aligned package versions to `main` as the Release App.
GitHub Release publication uses the repository-scoped workflow token so it has a rate-limit quota
independent from the shared Release App installation.

## Cloudflare hosting

Cloudflare Workers serves the marketing site, the `app.supaterm.com` link forwarding, and `pkarr.supaterm.com`, the lookup server pairing words use. The agent server continues to run on users' machines. Hosting configuration lives in `apps/marketing/wrangler.json` and `apps/web/cloudflare/`. The marketing Worker also serves the user docs: `marketing-deploy.yml` builds `apps/docs` with Blume and `apps/docs/scripts/stage.ts` copies it under `/docs` in the site's output.

The marketing site at `supaterm.com` is not part of a release. `marketing-deploy.yml` deploys it from `main` whenever a push touches the site or its inputs, such as `apps/docs`, `docs/user/`, and the install scripts, and can be run by hand from `main`. Re-running an older run republishes that run's commit. The download page reads release assets from GitHub in the browser, so the site never waits for a release. That also means a change to `scripts/install.sh` or `install.ps1` goes live with the deploy that follows its merge, before any release that ships the archive it expects.

`app.supaterm.com` hosts no web client. Its Worker forwards prompt links and older pairing links to `supaterm://` and redirects every other path to `supaterm.com`; see [Remote access internals](../internals/remote.md#appsupatermcom-only-forwards-links). Stable releases redeploy it after the GitHub Release succeeds.

`pkarr.supaterm.com` is not part of a release either. `pkarr-deploy.yml` deploys it from `main` on merge, and every installed desktop and mobile build looks up pairing words there, so a change has to keep answering clients that already shipped. The mobile push gateways at `push.supaterm.com` and `push-staging.supaterm.com` deploy the same way through `push-deploy.yml`; see [Mobile push gateway](push.md).

The `cloudflare` fnox profile reads `CLOUDFLARE_API_TOKEN` from the `Supacode Next Cloudflare Hosting` item in the `Supaterm` vault. The token needs Workers Scripts edit access in the configured account, plus Workers Routes edit and Zone read access for `supaterm.com`. Deployment jobs use the `release` GitHub environment. Wrangler manages the custom domains and their certificates.

## Nightly builds

- Workflow: `.github/workflows/release.yml`
- Triggers:
  - scheduled check of `main` every night at 00:00 UTC (`0 0 * * *`)
  - manual `workflow_dispatch` with `channel=nightly`
- Automatic nightlies require commits ahead of the latest published nightly, including manual nightlies.
- Manual nightlies bypass the change check. Nightly runs remain serialized. Automatic runs wait for an active nightly to finish, then skip commits already included in the latest nightly.
- Runs the same desktop quality gates and artifact matrix as the tagged release flow.
- Publishes a GitHub prerelease only:
  - current tag format: `vX.Y.Z-nightly.YYYYMMDD.<run_number>`
  - release name includes the short commit SHA
  - `make_latest` is always `false`
- Uses the next stable patch version as the nightly base. For example, `0.0.17` produces nightlies on `0.0.18-nightly.*`.
- Publishes Electron auto-update metadata to the dedicated `nightly` updater channel, so desktop users can opt into that track independently from stable.
- Publishes the `supaterm` npm launcher to the `nightly` npm dist-tag using the same nightly version.
- Does not commit version bumps back to `main`.

## Server self-update release invariant

Connected servers update to the client's exact version, not to an npm dist-tag. Servers that update
themselves download that version's CLI archive from the GitHub Release; servers run through npm are
handed a `supaterm@<version>` command to run. Every released client version must therefore have its
release archives, and then its npm launcher, available before users can receive that client.

The workflow enforces this ordering:

1. `release` publishes the GitHub Release with the CLI archives and `SHA256SUMS`, once
   `check_cli_publish` has run the npm publish as a dry run. Stable and nightly upload to a draft
   and publish only after all assets are attached, so a new version in the desktop update feed
   already has its archives. Rerunning `release` after publication replaces assets in a public
   release, so service updates can fail until the upload finishes.
2. `publish_cli` publishes the `supaterm@<version>` launcher, which downloads from that release, on
   stable and nightly. A preview stays a draft and publishes no launcher.

Desktop auto-update reads the GitHub Release directly, so a desktop client can see the new version
a few minutes before `supaterm@<version>` is on npm. **Update everything** does not wait for npm:
boot-service and desktop-managed servers update from the GitHub Release. Until `publish_cli`
finishes, only the copied manual command for npm-run servers does not resolve yet.

Preserve these dependencies when changing the release graph. Publishing a client first would leave
the **Update server** action targeting a package version that does not exist yet.

For a release smoke test, confirm `npm view supaterm@<version> version` returns the expected version, then
connect the new client to a server on the previous version and verify that the update action
reconnects to the matching server. When the release adds database migrations, verify that the
remote update applies them and reconnects. A failed trial must restore the database snapshot and
restart the previous server. If the installed launcher does not support the target protocol,
verify that the update stops before restart and run `npx supaterm@<version> service install` once on the
server machine. Also test the manual or desktop-managed guidance when those environments are
available.

## Update feed

A nightly install finds the newest nightly in up to three places.

- `releases.atom` lists the 10 newest git tags in the repository, of any kind, and a day's
  `preview` tags can sort above its `nightly` ones. Every install reads it first and takes its first
  nightly entry. Builds older than the update-feed pointer read nothing else. Ten other tags in
  a row hide every nightly from them.
- `releases/download/update-feed/nightly.json` names the newest nightly. Installs that know the
  pointer read it after the feed and take the newer of the two, so their updates do not depend on
  tag order. The `update-feed` release holds that file. Never delete it.
- The GitHub REST API, without auth, at 60 requests per hour per IP. Installs scan it when the
  feed has no nightly. Installs that know the pointer do so only when the pointer also offers
  nothing new.

The release workflow's `Check the update feed` job runs on every scheduled tick and after
every nightly. It waits in the same queue as nightlies and previews. It rewrites a missing or outdated pointer. Its last step fails when the first nightly
in the feed is not the newest one. The feed can lag a release published seconds earlier, so the
job first reads it up to three more times, 30 seconds apart. A feed it could not read is only a
warning: that says nothing about the tags, and the next tick reads it again.

When that step fails, installs that read only the feed cannot reach the newest nightly. If the
feed still names an older nightly first, installs without the pointer miss it too, because their
API scan runs only when the feed has no nightly at all. The job log lists the tags in the feed.
The usual cause is a preview dispatched from a branch that was not rebased onto `main`. Delete the tags nothing needs with `git push origin :refs/tags/<tag>`.
Converting a release to a draft keeps its tag, so it does not help. To keep this from happening,
anything users should not be offered stays a draft or uses one rolling tag, like `desktop-preview`.

To pull a bad nightly, delete its release and tag, then run
`gh release delete-asset update-feed nightly.json`. Installs fall back to the feed until the next
scheduled tick or manual nightly rewrites the pointer. Without that command, installs that know the
pointer report an update error until then. If npm's `nightly` dist-tag still names the pulled
build, also move it to the last good one with `npm dist-tag add supaterm@<version> nightly`. The channel
switch in Settings reads that tag and refuses an older desktop build. Land the fix or revert on `main`
before the next scheduled tick, and cancel any queued nightly run, or the bad commit ships again
under a new tag.

## Desktop auto-update notes

- Updater runtime: `apps/desktop/src/updates/DesktopUpdates.ts`.
- `electron-updater` adapter: `apps/desktop/src/electron/ElectronUpdater.ts`.
- `apps/desktop/src/main.ts` only wires the updater layers into the desktop runtime.
- Update UX:
  - Background checks run on startup delay + interval.
  - No automatic download or install.
  - The desktop UI shows a rocket update button when an update is available; click once to download, click again after download to restart/install.
- Provider: GitHub Releases (`provider: github`) configured at build time.
- Repository slug source:
  - `SUPATERM_DESKTOP_UPDATE_REPOSITORY` (format `owner/repo`), if set.
  - otherwise `GITHUB_REPOSITORY` from GitHub Actions.
- Required release assets for updater:
  - platform installers (`.exe`, `.dmg`, `.AppImage`, `.deb`, plus macOS `.zip` for Squirrel.Mac update payloads)
  - channel metadata: `latest*.yml` for stable releases, `nightly*.yml` for nightly releases
  - `*.blockmap` files (used for differential downloads)
- macOS metadata note:
  - `electron-updater` reads `latest-mac.yml` on stable and `nightly-mac.yml` on nightly, for both Intel and Apple Silicon.
  - The workflow merges the per-arch mac manifests into one channel-specific mac manifest before publishing the GitHub Release.

### Windows payload topology and update validation

Windows packages the bundled server and only its runtime-external/native
dependency closure in `resources/server.asar`. Native modules and helper
executables declared as unpacked by that archive must be present at the matching
paths below `resources/server.asar.unpacked`. The Windows-native backend reads
the archive in place through Electron. The Windows build takes the matching Linux CLI
archive via `--wsl-runtime`. It omits client files from `resources/wsl-runtime.tar.gz`
only when their paths and SHA-256 digests match files in `server.asar`. The
standalone Linux archive stays complete.

On a cold launch, Electron streams the shared files into the distro as one tar.
WSL verifies both archives against `resources/wsl-runtime.json` before extracting
them into one cache under `~/.supaterm/wsl-runtime`. Both digests identify the
cache so either a client or a runtime update triggers a fresh install.

Windows keeps JavaScript and package metadata inside `app.asar` and unpacks only
native libraries and helper executables. Avoid enabling whole-package smart
unpacking: each loose file adds work to NSIS installation and counts against
the payload limit.

The artifact builder rejects a Windows package when any of these invariants
break:

- `resources/server.asar` is absent or does not contain the server entry.
- Any file marked unpacked in the ASAR header is absent from
  `resources/server.asar.unpacked`.
- On same-architecture Windows builds, the packaged primary cannot load the fff
  native library from inside `server.asar` through its `.unpacked` sibling.
- The isolated, extracted sidecar cannot load the server entry with plain Node.
- A Windows build given `--wsl-runtime` omits the WSL archive or manifest,
  or the emitted archive or shared client fails SHA-256 verification.
- The WSL archive has the wrong layout. It must unpack to
  a single `supaterm-<version>-linux-<arch>` directory holding `supaterm`, `client/`, and
  `node_modules/` with the Linux node-pty binary, and must not carry a loose
  server bundle (`bin.mjs`).
- The resource monitor or the transport helper executable is absent.
- On same-architecture Windows builds, the packaged transport helper does not start.
- The unpacked Windows application contains more than 80 files.

Cross-architecture Windows builds retain every structural and extracted-sidecar
check, but skip executing the target Electron binary. A same-architecture build
for each release target must exercise the primary native-load probe.

NSIS differential packaging remains enabled. A sidecar layout transition can
produce a larger one-time download; subsequent small releases retain their
blockmaps, with a 60 MB maximum for a representative sidecar-to-sidecar update.

## 0) npm OIDC trusted publishing setup (CLI)

`build_bundle` builds the version-matched `supaterm.tgz` with `node scripts/build-npm-launcher.ts` and
uploads it as the `npm-launcher` artifact. After the GitHub Release is published, `publish_cli`
checks out only what it needs to set up the project's Node.js, downloads that exact upload by the
artifact ID `build_bundle` outputs (never by name), checks the tarball version, and runs
`npm publish --provenance` on it. That is the only package published per release.

Checklist:

1. Confirm the publishing account owns `supaterm`.
2. For `supaterm`, configure a Trusted Publisher in the npm package settings:
   - Provider: GitHub Actions
   - Repository: this repo
   - Workflow file: `.github/workflows/release.yml`
   - Environment (if used): match your npm trusted publishing config
3. Ensure npm account policies allow trusted publishing for the package.
4. Create release tag `vX.Y.Z` and push; the workflow publishes the GitHub Release and then the
   launcher with npm dist-tag `latest`.
5. Nightly runs publish with npm dist-tag `nightly`; preview runs do not publish.

## 1) Release validation and unsigned builds

There is no dry-run tag path. Pushing any accepted non-nightly tag, including
`v0.0.0-test.1`, classifies the run as the stable channel. It publishes `supaterm` with npm dist-tag
`latest`, creates a real GitHub Release, redeploys the `app.supaterm.com` link forwarding, and can commit a version bump to `main` in the finalize job. Do not push a test tag
to validate the workflow.

Use normal CI or local checks to validate builds without release credentials. Dispatch
**Release** with `channel=preview` and `verify_only=true` to check signed macOS artifacts without
creating a GitHub release. The ordinary preview path creates a draft prerelease. Leave it in
draft. Use `channel=nightly` only when a public prerelease, npm package and desktop update are
acceptable.

Manual `channel=stable` is also a real stable-channel release. Missing Apple credentials stop macOS release jobs. Missing Windows signing secrets produce unsigned
Windows artifacts; they do not prevent publication.

## 2) Apple signing + notarization setup (macOS)

The [selected macOS signing item](#apple-release-controls) requires these fields.

- `CSC_LINK`
- `CSC_KEY_PASSWORD`
- `APPLE_API_KEY`
- `APPLE_API_KEY_ID`
- `APPLE_API_ISSUER`

Checklist:

1. Apple Developer account access:
   - Team has rights to create Developer ID certificates.
2. Create a `Developer ID Application` certificate.
3. Export the certificate + private key as `.p12` from Keychain.
4. Base64-encode the `.p12` and store as `CSC_LINK`.
5. Store the `.p12` export password as `CSC_KEY_PASSWORD`.
6. In App Store Connect, create an API key (Team key).
7. Add API key values:
   - `APPLE_API_KEY`: contents of the downloaded `.p8`
   - `APPLE_API_KEY_ID`: Key ID
   - `APPLE_API_ISSUER`: Issuer ID
8. Dispatch **Release** with `channel=preview` and `verify_only=true`. Verify the macOS signatures and notarization.

Notes:

- `APPLE_API_KEY` is stored as raw key text in 1Password.
- The workflow writes it to a temporary `AuthKey_<id>.p8` file at runtime.

## 3) Azure Trusted Signing setup (Windows)

Required secrets used by the workflow:

- `AZURE_TENANT_ID`
- `AZURE_CLIENT_ID`
- `AZURE_CLIENT_SECRET`
- `AZURE_TRUSTED_SIGNING_ENDPOINT`
- `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`
- `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME`
- `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME`

Checklist:

1. Create Azure Trusted Signing account and certificate profile.
2. Record ATS values:
   - Endpoint
   - Account name
   - Certificate profile name
   - Publisher name
3. Create/choose an Entra app registration (service principal).
4. Grant service principal permissions required by Trusted Signing.
5. Create a client secret for the service principal.
6. Add Azure secrets listed above in GitHub Actions secrets.
7. Re-run a tag release and confirm Windows installer is signed.

## 4) Ongoing release checklist

1. Pick the latest nightly and verify it: run the smoke test above against its artifacts and
   check the nightly channel for regressions.
2. Dispatch the Release workflow with `channel=stable`. Leave `version` empty unless the version
   should differ from the one the nightly previewed.
3. Confirm the `Resolve release commit` notice names the nightly tag and commit you verified. If a
   newer nightly published in between, the run builds that one instead.
4. Verify workflow steps:
   - preflight passes
   - release quality checks pass
   - `build_bundle` and all platform builds pass
   - release job uploads expected files
   - `publish_cli` publishes the exact release version after the release job
   - Mobile Production submits the expected platforms for [store review](#mobile-store-review) under the current `IOS_RELEASE_MODE`
5. Smoke test downloaded artifacts.

## 5) Troubleshooting

- macOS build unsigned when expected signed:
  - Check the service account can read all Apple fields in `Supaterm`.
- Windows build unsigned when expected signed:
  - Check all Azure ATS and auth secrets are populated and non-empty.
- Build fails with signing error:
  - Check that fnox can read the [selected signing item](#apple-release-controls). macOS PR previews also require signing credentials.
  - Re-check certificate/profile names and tenant/client credentials.
