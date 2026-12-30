# Release Runbook

Unified release workflow: `.github/workflows/release.yml`. Channels are `stable` and `nightly`, plus `preview` for maintainer test builds. Public versions use `YY.M.N`, with no leading zero in the month because semver forbids it. `N` is a counter, not a day. A nightly starts at `YY.M.0` when its UTC month is later than the last stable version's month, and otherwise adds one to that version's `N`. Every nightly therefore shares one `YY.M.N` until a stable ships. Stable inherits the promoted nightly's version, even if the month has changed since. A `version` override ahead of the calendar keeps counting in its own month until a later month begins.

## Channels and triggers

- **Stable (`channel=stable` dispatched from `main`, or pushing a `vX.Y.Z` tag):** Manual dispatch builds the commit of the **latest published nightly** and uses that nightly's base version unless `version` overrides it. Pushing a `vX.Y.Z` tag ships that exact commit, which must already be on `main`. The `finalize` job commits the version bump to `main` as the Release App. Only a plain `X.Y.Z` is marked latest and starts the mobile store release; a suffixed tag publishes a GitHub prerelease but still takes the npm `latest` dist-tag.
- **Nightly (scheduled every 4 hours when `main` has commits past the latest nightly, or manual `channel=nightly` on `main`, which skips that check):** Publishes a GitHub prerelease on the next `YY.M.N` version, the `nightly` desktop updater channel, the `nightly` npm dist-tag, and the nightly AUR package. Does not bump versions on `main`. To retry an old nightly, dispatch a new one: **Re-run all jobs** builds the old commit under today's date, which can outrank a newer build.
- **Preview (`channel=preview`, any branch, the default dispatch channel):** Exercises build, signing, notarization, and smoke tests into a **draft** GitHub release without updater metadata, and skips npm, AUR, and `app.supaterm.com`. With `verify_only=true` it keeps the signed builds as Actions artifacts and creates no release. **Never publish a preview draft or push a test tag.** There is no dry-run tag path (any non-nightly `v*` tag publishes stable), and published preview tags hide nightlies from the update feed. Rebase onto `main` before dispatching `preview`, because the run uses the branch's own `release.yml`.
- **PR macOS previews:** Trusted authors get a build on open, reopen, and push; the `preview:mac` label requests another. `desktop-macos-preview.yml` builds the untrusted JS bundle; `desktop-macos-preview-publish.yml` rechecks author trust against `main`'s `.github/VOUCHED.td`, packages and signs using `main`, and publishes to the rolling `desktop-preview` release.
- **`[skip publish]`:** In a PR title, it skips automatic macOS previews. In the head commit of a push to `main` (keep it in the squash message), it skips that push's Mobile Production run and push gateway deploys.

## Release notes failures

GitHub releases and store submissions stop when their release notes cannot be written. If the log says the summary breaks the store rules, choose **Re-run failed jobs**. Otherwise fix the cause first, usually the model server address or key in the `release-notes-llm` 1Password item. A rerun keeps the finished builds.

## Managed policy compatibility

At each stable release, copy `apps/server/src/policy/fixtures/current.json` to `vX.Y.Z.json` in the same directory. Keep released snapshots unchanged when the schema evolves. Freeze any new Windows Group Policy names in `apps/server/src/policy/policyTemplates.test.ts`.

## Holds and signing teams

Set these repository variables to pause automation, for example before switching credentials, and clear them to resume. Cancel queued publisher jobs as well. Start fresh runs afterward: older branches, tags, and reruns can bypass a hold.

- `MACOS_RELEASE_HOLD` pauses all **Release** publishing, which also carries Linux, Windows, npm, and mobile. A `preview` with `verify_only=true` still runs.
- `IOS_RELEASE_MODE=manual` pauses automatic production iOS publication, including OTA updates, but allows the manual steps under [Mobile releases](#mobile-releases). Any other nonempty value pauses those steps too. Verification, withdrawal, and Android continue.
- `IOS_PREVIEW_HOLD` and `MACOS_PREVIEW_HOLD` pause iOS PR builds and macOS PR previews.
- `PUSH_DEPLOY_HOLD` pauses automatic [push gateway](./05_push.md) deploys. Dispatch **Push Gateway Deploy** from `main` with an explicit `staging` or `production` target for a controlled deploy.

Apple signing defaults to SUPABIT (`9ZLSJ2GN2B`). `MACOS_SIGNING_TEAM_ID`, `MACOS_PREVIEW_SIGNING_TEAM_ID`, `IOS_SIGNING_TEAM_ID`, and `IOS_PREVIEW_SIGNING_TEAM_ID` switch one path to SUPATERM LIMITED (`48P5P2982K`). Before switching, dispatch **Apple Credential Access** from `main` and confirm both jobs pass. For iOS, also update the Expo signing pin and install each extension's profile in EAS.

### Switch the macOS signing team

The Mac updater installs a build only if it satisfies the running app's designated requirement. Releases carry [one that accepts both teams](../../.github/macos-designated-requirement.txt). Apps released before it accept only SUPABIT, so they must install a SUPABIT build that has it before any SUPATERM LIMITED build.

1. Set both `MACOS_RELEASE_HOLD` and `MACOS_PREVIEW_HOLD`. Cancel queued runs and wait for active publishers to finish. Keep the last SUPABIT release on each channel permanently. Both must include the two-team requirement, shared key and [GitHub updater patch](../../patches/electron-updater@6.8.9.patch) (stable 27.1.4 or later and nightly `27.1.4-nightly.20261225.449` or later). Open each over an install with saved connections and confirm `connection-catalog.json` gains a `sharedKeyCatalog`.
2. Remove the `com.supaterm.desktop` App ID and then `group.com.supaterm.desktop.credentials` from SUPABIT. Register both under SUPATERM LIMITED. Assign the group and enable Associated Domains. [Deleting the App ID invalidates its profiles](https://developer.apple.com/help/account/identifiers/delete-an-app-id/). Confirm both SUPABIT releases still open on a fresh Mac.
3. Set the `release` environment's `MACOS_PROVISIONING_PROFILE` to the new base64 Developer ID profile and the repository variable `MACOS_SIGNING_TEAM_ID` to `48P5P2982K`. Run **Release** on `main` with `channel=preview` and `verify_only=true`. It shares production credentials. A mismatched profile fails, but a missing one can pass without the shared key or thread links. Check both entitlements, notarization and saved connections before publishing.
4. Clear `MACOS_RELEASE_HOLD`, publish a fresh nightly and verify updates before promoting it to stable. Check both manifests on each channel. Switch PR previews separately with `MACOS_PREVIEW_SIGNING_TEAM_ID` and clear `MACOS_PREVIEW_HOLD` once their optional profile matches or is absent. Never give PR builds the release profile.

For each channel (`latest` or `nightly`), [Release](../../.github/workflows/release.yml) publishes the new manifest as `<channel>-mac-48P5P2982K.yml`. The CDN and patched GitHub updater prefer it. Release carries forward the previous tag's plain `<channel>-mac.yml` with links to the last SUPABIT assets. Older apps and the retired installer use that file. Check [managed mirrors](../user/managed-policy.md#updates) separately.

Keep the two-team requirement. Returning to SUPABIT requires moving the identifiers back, regenerating its profile and shipping a higher version.

**Saved connections.** macOS ties Electron's Keychain key to the team that created it, whatever access list that team sets. An App Group can move between teams, so [`MacSharedKey`](../../apps/desktop/src/electron/MacSharedKey.ts) keeps a second key in one, and SUPABIT builds save connections encrypted with both. SUPATERM LIMITED builds save with the shared key only, because touching Electron's key makes macOS ask for the user's password. Two cases remain:

- A user who never opened a SUPABIT build with the shared key may see a Keychain prompt. Denying access can hide saved connections until they allow access on a later launch. The app backs up an unreadable catalog before replacing it.
- A build without the shared key, such as an old release or one without the profile, sees connections as the last SUPABIT build saved them.

## Critical release invariants

- **Server self-update ordering:** Connected servers update to the exact client version by downloading the GitHub Release CLI archive (or `npx supaterm@<version>`). Keep the release graph order strictly: `check_cli_publish` (npm dry run) → `release` (desktop installers + CLI archives + `SHA256SUMS`, made public only once every asset is attached) → `publish_cli` (the `supaterm` npm launcher, which downloads from that release). Never publish clients before the archives and launcher exist. Rerunning `release` after publication replaces assets in a public release, so server updates can fail until the upload finishes.
- **Standalone CLI archives & Node pin:** `SEA_NODE_VERSION` in `apps/server/scripts/seaNodeVersion.ts` is the exact Node every CLI executable embeds. Installed runtimes are cached by release version, so a runtime change needs a new version. There is no macOS x64 CLI archive (Node single executables are unsupported there; x64 desktop uses Electron). Strip only the base Node before injection: stripping a finished Linux executable can destroy the embedded CLI and break ARM64 page alignment. For native stack traces, use `supaterm.debug` from the run's `symbols-linux-<arch>-<version>` artifact.
- **Smoke fixture:** `scripts/fixtures/desktop-launch` is intentionally an old SQLite snapshot to verify forward migrations on packaged builds. Never regenerate it on schema changes.
- **Retired Mac installer:** Copies of `supaterm-installer.dmg` read `latest-mac.yml` from the release marked latest, download the `-arm64.zip` or `-x64.zip` it lists from tag `v<version>`, and check the SUPABIT team ID. Changing that feed name, those suffixes, the tag format, or the team breaks them.
- **Hosting deploys outside the release:** `marketing-deploy.yml` deploys `supaterm.com` and the user docs from `main`, so a change to `scripts/install.sh` or `install.ps1` goes live before any release ships the archive it expects. `pkarr-deploy.yml` (pairing word lookup), `cdn-deploy.yml` (installers and desktop update feeds) and `push-deploy.yml` also deploy on merge and must keep answering clients that already shipped. `share-deploy.yml` deploys `share.supaterm.com`, the page share links open, on merge; hosts that already shipped mint links to it, so it must keep reading their streams. Stable releases redeploy the `app.supaterm.com` link forwarding Worker, which hosts no web client. Relays deploy through [Infrastructure](./02_infrastructure.md).

## Update feed

Official desktop builds check `https://cdn.supaterm.com/updates/` for a platform manifest. The Worker uses GitHub’s latest stable release. For nightlies it takes the newer version from `releases.atom` and the `update-feed` release’s `nightly.json` pointer. **Never delete the `update-feed` release.**

- **Feed check.** Unless `MACOS_RELEASE_HOLD` is set, every scheduled tick and every nightly runs **Check the update feed**, which rewrites a missing or outdated pointer and keeps `update-feed` public and never latest. An unreadable Atom feed is only a warning.
- **Atom failure.** Builds older than the pointer read only the first nightly among the ten newest tags of any kind, so the job fails when that is not the newest nightly. The job log lists the tags. The usual cause is a preview from a branch not rebased onto `main`. Only delete confirmed stray tags (`git push origin :refs/tags/<tag>`). Converting a release to a draft leaves its tag in place. Anything users should not be offered stays a draft or uses one rolling tag, like `desktop-preview`.
- **To pull a bad nightly:** delete its release and tag, run `gh release delete-asset update-feed nightly.json` (so installs fall back until the next tick rewrites it), and move npm's `nightly` dist-tag back with `npm dist-tag add supaterm@<last-good> nightly`. Land the fix or revert on `main` and cancel any queued nightly before the next tick, or the bad commit ships again under a new tag.

## Mobile releases

- **Store release:** A plain stable release starts [Mobile Production](../../.github/workflows/mobile-eas-production.yml) on `main` after `publish_cli`. It builds iOS and Android from the release commit, uploads to TestFlight and Google Play internal testing, and runs [Mobile Store Review](../../.github/workflows/mobile-store-review.yml) after each platform's screenshot capture. Apple releases the approved build automatically; Play gets a full production rollout. Android builds require the latest stable tag, so a fresh version code cannot roll users back.
- **Manual iOS (`IOS_RELEASE_MODE=manual`):** Release starts Android only. Run **Mobile Production** with `mode=internal`, `platform=ios`, the stable version, and its exact `source_sha`, then test that build on internal TestFlight. Run **Mobile Store Review** with that run's ID, the version, and `ios_build_number` set to the tested build. After approval, dispatch **iOS Release Approved Build**. `mode=verify` checks signing without uploading.
- **One iOS version at a time:** A separate item such as a search image can stay in review alongside a new version when it references a released or replaced version. Another build in review or pending release still blocks submission. Release it with **iOS Release Approved Build** or cancel it with **iOS Withdraw Submission**, then retry. If an approved build has no submission ID, use **Cancel This Release** in App Store Connect.
- **Replacing a withdrawn iOS draft:** To submit a newer version after withdrawal, run **Mobile Store Review** for iOS with the new stable version, its production run ID and exact `ios_build_number`. Set `replace_withdrawn_ios` to the old version and build, for example `26.12.1 (68)`. Only a matching `DEVELOPER_REJECTED` draft can be renamed.
- **Pushes to `main`:** Trigger fingerprint-based builds, the external TestFlight beta, and compatible OTA updates, never store review. iOS pushes build TestFlight as `YY.99.0`, because Apple only takes builds newer than the live App Store version. `app.config.ts` derives the year from the stable version, starting at 27, so the first stable of a later year moves it on. Never release a `YY.99.N` stable. Only `ios.version` changes, which the fingerprint ignores, so one OTA still reaches TestFlight and App Store builds with the same native code. The store binary embeds the stable commit, so it can briefly undo a newer OTA; run **Mobile Production** with `mode=update` to republish. App Store builds get native changes only from the next stable release.
- **App review environment:** Apple reviews against a demo server on the `supacode-app-review.exe.xyz` VM, using [`review-notes.txt`](../../apps/mobile/fastlane/review-notes.txt), the `MOBILE_REVIEW_INVITE_URL` and `MOBILE_REVIEW_PAIRING_URL` secrets, and a QR attachment. Deliver deletes review attachments added by hand. To rotate the review code or invitation, update its digest on the VM, restart `supacode-review-access`, and update the matching secret. The VM never pulls [its scripts](../../scripts/mobile-review-access/), so copy changes to it by hand.
- **Android APK mirror:** `.github/workflows/mobile-android-apk.yml` polls Google Play internal testing hourly and mirrors new Play-signed APKs to the rolling `android-nightly` prerelease.

### Diagnosing slow store screenshots

Compare the same cache state and time each platform from the end of release preparation through screenshot upload. For standalone runs, start at dispatch. Builds and screenshots overlap, so the slowest prerequisite determines when review can start. On iOS, check runner queue time and **Find a compatible iOS simulator runtime** separately. Capture starts as soon as CoreSimulator lists an available runtime for the device. If a runtime disappears, the simulator disconnects or two scenes produce identical raw images, the job waits for runtime images to settle before retrying that device once. This wait appears in **Capture iOS showcase**. On Android, build the APK on Depot and keep the emulator on a standard GitHub Linux runner for KVM.

| Dark Supaterm captures, December 2026 | Before                                                                                                                                                                    | Depot verification                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| iOS app build job, cache miss         | 26m29s median, 3 runs                                                                                                                                                     | [8m08s](https://github.com/supabitapp/supaterm/actions/runs/52412039675/job/162126226360)                                                              |
| All six iOS devices, cached app       | [38m08s](https://github.com/supabitapp/supaterm/actions/runs/52196199050) and [88m53s](https://github.com/supabitapp/supaterm/actions/runs/51579378556) including retries | [8m27s](https://github.com/supabitapp/supaterm/actions/runs/52486252604) and [22m20s](https://github.com/supabitapp/supaterm/actions/runs/52486563822) |
| All three Android devices, cache miss | 25m37s median, 3 runs                                                                                                                                                     | [17m59s](https://github.com/supabitapp/supaterm/actions/runs/52412427277)                                                                              |

The cache misses were [December 23](https://github.com/supabitapp/supaterm/actions/runs/51461071789), [December 25](https://github.com/supabitapp/supaterm/actions/runs/51852488112) and [December 28](https://github.com/supabitapp/supaterm/actions/runs/52400308649). Recheck after a runner image change. Inspect the raw images before reusing a run, especially the unfolded phone and iPad terminal.

Earlier cached Depot runs waited for all runtime images to settle and took [45m34s](https://github.com/supabitapp/supaterm/actions/runs/52414686763) and [32m43s](https://github.com/supabitapp/supaterm/actions/runs/52416457175). Using the first compatible runtime brought discovery down to 2–3 seconds in all 12 device jobs above, including three with unusable duplicate images. The last device in the 22m20s run spent 14m57s queued for a Mac.

Keep iOS captures on Depot. With the same runtime check, standard GitHub `xcode-27` jobs queued for 7–25 seconds and found runtimes in 8–15 seconds. Only [three of six devices using the same app binary as Depot](https://github.com/supabitapp/supaterm/actions/runs/52493565229) and [one of six using a fresh GitHub build](https://github.com/supabitapp/supaterm/actions/runs/52493044691) finished successfully. Seven jobs timed out rendering the first scene after a relaunch. One failed querying the foldable display. Both Depot runs produced all 29 screenshots.

### Preserve iOS pairings across a team transfer

1. Register `group.com.supaterm.mobile.credentials` for the production app alone and refresh its App Store profile in EAS. Keep `group.com.supaterm.mobile` for extension data. The [signing check](../../.github/scripts/verify-ios-signing.cjs) enforces the private group on the main app and its profile. The entitlement requires a native release.
2. Ship the migration under SUPABIT and install it over a paired App Store build with notifications enabled. Open it while unlocked. In Console, filter device logs by `credential-keychain` and confirm `Credential Keychain migration complete.` on a fresh launch. If migration is pending, unlock or foreground the app and repeat the fresh-launch check. Verify saved connections and notification taps in that launch. Allow time for users to install and open the release. Users who skip it may need to pair again.
3. Once the app transfers, [transfer both App Groups](https://developer.apple.com/forums/thread/706128) before signing the recipient build. Install it through TestFlight over the migrated App Store version and verify saved connections and encrypted notification taps.

## Windows payload topology and update validation

Windows packages the bundled server in `resources/server.asar`, with native modules and large web assets in `server.asar.unpacked` (updates reuse the assets when they did not change), and embeds the matching-architecture Linux CLI archive as `resources/wsl-runtime.tar.gz` + `wsl-runtime.json` manifest (passed via `--wsl-runtime`). The WSL archive omits client files whose paths and SHA-256 digests match `server.asar`; the desktop app verifies both inside WSL against the manifest before installing them under `~/.supaterm/wsl-runtime`. Avoid whole-package smart unpacking (keeps unpacked file counts and NSIS differential blockmaps bounded). `scripts/build-desktop-artifact.ts` enforces all structural, native-load, and WSL archive checks at build time. Windows targets package on Linux, so each also runs its native checks on a Windows runner of its own architecture.

## One-time credentials setup

Release jobs read credentials from 1Password through the fnox profiles in [`.github/fnox.toml`](../../.github/fnox.toml). Store `OP_SERVICE_ACCOUNT_TOKEN` for a read-only service account in the GitHub `release` environment. That environment must allow `main` and release tags, and a preview branch needs explicit access before dispatch. The `cloudflare` profile's `CLOUDFLARE_API_TOKEN` needs Workers Scripts edit access in the account, plus Workers Routes edit and Zone read for `supaterm.com`.

### npm OIDC trusted publishing

Configure `supaterm` on npm with GitHub Actions Trusted Publishing for `.github/workflows/release.yml` (the workflow publishes only the `supaterm` launcher tarball via `npm publish --provenance`). Set the publisher's environment to `release`, which `publish_cli` declares.

### Apple signing and notarization (macOS)

- **1Password fields** in the item for the selected team: `CSC_LINK` (base64 Developer ID Application `.p12`), `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (raw `.p8`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.
- **Secrets:** optional `MACOS_PROVISIONING_PROFILE` (base64 Developer ID profile) and `MACOS_PREVIEW_PROVISIONING_PROFILE` for PR previews. Local packaging reads a profile path from `SUPATERM_MACOS_PROVISIONING_PROFILE`. Check an installed build with `codesign -d --entitlements :- <app-path>`.
  - The browser enables device-bound Touch ID when the profile grants `<TEAM_ID>.com.supaterm.desktop.webauthn` in `keychain-access-groups`. SUPABIT builds leave it off, because those passkeys cannot follow a change of team.
  - The profile must grant `group.com.supaterm.desktop.credentials` for the [shared key](#switch-the-macos-signing-team).
  - Supaterm registers as a web browser on macOS. [TN3155](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links) excludes registered browsers from `applinks`, even when the profile grants Associated Domains and the site is approved. Verify [thread links](../user/outside-agents.md#thread-links) through the default browser. Keep both teams' app IDs and the Android signing fingerprint in the [link Worker](../../apps/web/cloudflare/router.ts) up to date for mobile links.
  - The system passkey chooser for websites separately requires `com.apple.developer.web-browser.public-key-credential`. Have the Apple Developer organization’s Account Holder [request browser passkeys](https://developer.apple.com/contact/request/macos-browsers-passkeys/). After approval, regenerate the Developer ID profile for the app and update the corresponding release secret. Verify registration, sign-in and cancellation in the signed app.

### Azure Trusted Signing (Windows)

Set secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TRUSTED_SIGNING_ENDPOINT`, `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`, `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME`, and `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME` with an Entra service principal granted Trusted Signing permissions. Without all of them, Windows artifacts publish unsigned.

## Ongoing stable release checklist

1. Verify the latest nightly (desktop launch, `npm view supaterm@<version> version`, remote server update + DB migration smoke test from the previous version).
2. Dispatch **Release** on `main` with `channel=stable` (leave `version` blank unless overriding the nightly's base version).
3. Confirm `Resolve release commit` names the verified nightly's commit (a newer nightly published in between wins), then verify `release` → `publish_cli` → `mobile` all succeed.
4. Smoke-test the published artifacts and check that Mobile Production submitted the expected platforms.
