# Upstream port policy

Standing decisions for porting upstream t3code. Each entry is a rule, not a commit. Per-commit decisions belong in the port's ledger, attached to its PR.

Sections:

- **Never**: Supaterm does not want it. With `decided:`, skip commits in scope without asking. Without it, list them under **Left out** in the proposal.
- **Deferred**: wanted later. When an entry blocks an otherwise eligible commit, raise it as one of the port's decisions.
- **Fork designs**: Supaterm keeps its own design. Adapt upstream changes onto it, never replace it.

`paths` are upstream path globs. `scripts/upstream.py range` names the entry whose globs cover every file a commit touches. Mixed commits are classified on their remaining files.

Add or change an entry only from an answer the maintainer gave, and record the deciding PR or sweep in `decided:`. Keep the answer's scope: "not this time" is Deferred, not Never. Approving a whole proposal leaves its **Left out** lines out of that sweep only. A Never entry needs an answer about that feature. Delete an entry once nothing upstream touches it.

## Never

### yearly-recap

- paths: `**/wrapped/**`, `**/Wrapped*`, `**/wrapped*`
- reason: The maintainer declined the 2026 recap, share cards and rankings in the sweep through `509e99572d`.
- decided: sweep through 509e99572d
- revisit: A new recap proposal.

### mobile-nitro

- paths: `apps/mobile-nitro/**`
- reason: Upstream's second mobile app. Supaterm ships the Expo app in `apps/mobile`. Nitro-only fixes often have an Expo twin worth checking.
- decided: #851
- revisit: Upstream replaces its React Native app with Nitro.

### evals

- paths: `evals/**`
- reason: Upstream's eval suite needs credentials and blocked a merge in #597. Supaterm has no evals.
- decided: #1371
- revisit: never

### hosted-services

- paths: `infra/relay/**`, `infra/task-cache/**`, `apps/server/src/cloud/CloudLink*`, `apps/server/src/cloud/ManagedEndpointRuntime*`, `apps/server/src/cloud/CliTokenManager*`, `apps/server/src/relay/AgentAwarenessRelay*`, `packages/client-runtime/stories/EnvironmentHttpAuth.story.ts`, `packages/client-runtime/testkit/story/HttpAuth.ts`, `packages/client-runtime/testkit/FakeRelay.ts`, `docs/internals/06_t3-connect.md`, `docs/operations/02_connect-setup.md`, `docs/operations/05_relay-observability.md`, `docs/user/t3-connect-troubleshooting.md`, `docs/user/guest-links.md`
- reason: T3 Connect, the managed relay, Hyperdrive, hosted accounts (Clerk), DPoP, APNs relay and the hosted feedback reporter. Supaterm runs its own relay and has no hosted account. Keep direct scheduled task webhooks. Omit managed webhook URLs, hosted inboxes and relay delivery proofs. Keep the service hooks dormant so dispatch and token changes still port cleanly. Guest links became share links on a fork design, see `guest-links`.
- revisit: never

### product-analytics

- paths: `docs/internals/08_product-analytics.md`
- reason: Supaterm collects no product usage data; see `docs/user/telemetry.md`.
- decided: #715
- revisit: never

### read-aloud

- paths: `**/readAloud*`, `**/ReadAloud*`, `**/LocalSpeechSynthesis*`
- reason: The maintainer declined chat Read Aloud. Keep shared cloud dictation changes, including ElevenLabs transcription and OpenRouter sign-in, when a playback change also touches them.
- decided: #861
- revisit: The maintainer asks for it.

### upstream-release-ops

- paths: `.github/workflows/release*`, `scripts/nightly*`
- reason: Upstream release CI, nightly scripts, marketing stats, launch-video stagings, Blacksmith tweaks, contributor vouch lists and the `pl` catalog. Supaterm has its own release pipeline and no `pl` locale.
- revisit: never

### boring-sidebar

- reason: Upstream's Boring sidebar and its palette toggle. Supaterm's grouped sidebar covers ordering by dragging group headers.
- decided: #993
- revisit: never

### snapshot

- paths: `apps/desktop/src/snapShot/**`, `apps/web/src/components/desktop/SnapShot*`, `apps/web/src/lib/snapShotAnimation*`
- reason: Supaterm removed SnapShots window capture. Leave its files, assets and settings out of wider refactors too.
- decided: #846
- revisit: The maintainer asks for it.

### quit-hold

- reason: Cmd+Q and Ctrl+Q quit on one press. Supaterm removed upstream's hold and double-press confirmation.
- decided: #758
- revisit: The maintainer asks for it.

### migration-skips

- skipped: none
- reason: Upstream migrations Supaterm does not run, as `` `180_UpstreamName` (policy id) `` separated by commas. `scripts/migrations.py` reads this list. Skips through upstream 172 have empty entries in `Migrations.ts` instead. To bring a skipped migration later, append it at the next free id and keep it listed, which exempts it from the order check.
- revisit: never

### private-pull-requests

- reason: Private pull requests exist only on TanStack Source hosts. Leave out the `private` input of `pull_request_create`, the `visibility` field and their UI.
- decided: MCP selective port at c2c89744c0
- revisit: A user hosts repositories there.

## Deferred

### desktop-custom-frontends

- paths: `apps/desktop/src/**/DesktopCustomFrontend*`, `apps/desktop/src/**/FrontendServer*`, `apps/desktop/src/**/DesktopFrontendPicker*`, `apps/desktop/vite/desktopFrontend.ts`, `docs/user/custom-frontends.md`
- reason: Desktop always loads the bundled web client.
- decided: #877
- revisit: Upstream's design settles.

### client-background-and-shell-recovery

- paths: `packages/client-runtime/stories/BackgroundActivity.story.ts`
- reason: The client lacks upstream's background activity service and automatic recovery after shell stream defects. Bring the corresponding cases in `ShellSync.story.ts` with recovery support.
- revisit: The matching client behavior is ported.

### raw-audio-voice

- reason: Raw-audio voice messages conflict with Supaterm's voice composer and need their own design. Original M4A recordings are ported for dictation only.
- decided: #993
- revisit: A voice composer redesign starts.

### labs-consent

- reason: Labs consent gate. Supaterm's Labs settings are small on web and mobile.
- decided: #993
- revisit: Labs grows.

### home-screen-widgets

- paths: `apps/server/src/mcp/toolkits/homeWidgets/**`, `apps/server/src/homeWidgets*`, `packages/contracts/src/homeWidget.ts`, `docs/user/home-screen-widgets.md`
- reason: Widgets that agents make for the phone Home Screen, with `t3_widget_set`, `t3_widget_list` and `t3_widget_delete`. Migrations 148 and 149 stay empty entries.
- decided: MCP selective port at c2c89744c0
- revisit: The maintainer asks for them.

## Fork designs

### feature-flags

- reason: Supaterm has no hosted feature flags. Drop upstream's flag checks and keep the feature on, as with secret providers on mobile.
- decided: sweep through 23835b7b6b
- revisit: Supaterm gains feature flags.

### settings-discovery

- reason: Show skipped workflow runs and update folding without a hidden search phrase. Fast checkout belongs under Worktrees.
- decided: sweep through d40a5e9ebe
- revisit: The settings organization changes.

### pull-request-routing

- reason: Automatic thread moves replaced cross-machine pull request routing in #1343. Keep link management and automatic moves when porting machine settings.
- decided: sweep through d40a5e9ebe
- revisit: Cross-machine routing returns.

### encrypted-peer-links

- paths: `apps/server/src/**/PeerLinks.ts`, `apps/server/src/**/PeerLinks.test.ts`
- reason: Keep the existing transport checks for machine credentials. A private IPv4 address alone does not establish a secure link. The maintainer confirmed this in the sweep through `509e99572d`.
- revisit: The machine-link transport or trust model changes.

### workflows-web

- paths: `apps/web/src/components/workflows/**`
- reason: Keep the approval and code starters, the first-run command, the inbox view switch and the shared answer fields. The run timeline replaces the separate progress track. Port upstream behavior into these controls.
- revisit: Upstream offers the same creation and review flow.

### issues-late-load-more

- location: `applyIssueContinuations` in `packages/client-runtime/src/issueList.ts`
- reason: When Load more answers after a refresh replaced the first page, keep only its depth and reread the new list a page deeper. Upstream lays the answer over the page from before the refresh, so removed rows show again until the reread ends. The scenario `issues-refresh-ignores-stale-load-more` and the "after a refresh" case in `issueList.test.ts` guard it, so never take upstream's version of that case.
- revisit: Upstream keeps the refreshed rows on screen.

### file-picker-early-choice

- location: `apps/web/src/components/files/ProjectFilePicker.tsx`, `apps/web/src/components/settings/ProjectFaviconPickerDialog.tsx`
- reason: A click opens a kept row at once while a newer search loads. In the file picker, Enter waits for that search and opens its highlighted result, unless the query changes. Upstream ignores both while pending. `dd47fede8cc` fixed clicks, and the port in `6f31d8e980f` lost it and rewrote its test. `projectFilesQueryState.picker.browser.test.tsx` guards it, so never take upstream's version of those cases.
- revisit: Upstream opens a row chosen during a search.

### created-threads-list

- location: `apps/web/src/components/chat/CreatedThreadsRow.tsx`
- reason: Threads an agent created share one list with live status after the reply, as a `created-threads` timeline row. Upstream draws a card per thread from `resourceSummary` in `V2LifecycleRow.tsx`. Port changes to those cards into the list.
- revisit: Upstream's cards show each thread's status.

### workflow-hosts

- paths: `apps/server/src/scheduledTasks/webhookRoute.ts`, `apps/server/src/workflows/WorkflowAgent*.ts`
- reason: Keep workflow and scheduled task deliveries on the same direct endpoint. Route by hook prefix before handing other requests to the scheduler. Agent launches use this fork’s runtime modes. Clients check the server’s workflows capability before offering Labs controls or subscribing to runs.
- revisit: Upstream and Supaterm share the same webhook transport, agent modes and capability negotiation.

### skill-steers

- location: `planClaudeSkillSteer` in `apps/server/src/provider/Drivers/ClaudeSkillDispatch.ts`
- reason: A skill sent mid-turn joins the running turn as text and the model loads it, as in the Codex CLI. Upstream queues it for its own turn on Claude and Codex (upstream #48547, #64005). Only Claude skills the model may not load itself still wait.
- revisit: Upstream stops queueing skills the model can load.

### fork-mid-run

- location: `latestForkTargetAtomFamily` in `packages/client-runtime/src/state/threadDetail.ts`
- reason: `/fork` stays available while a newer run is working and forks from the last finished reply. Upstream hides it until the run ends (upstream #61961). `threadDetail.test.ts` guards it.
- decided: sweep through 283517ffbe
- revisit: The maintainer asks for upstream's rule.

### mcp-sign-out-on-save

- location: `singleServerChange` and `saveServer` in `apps/server/src/mcpApps/McpSignIn.ts`
- reason: The server drops the sign-in at an address a save replaces, for environment and project servers and for the agent tool. Upstream signs out from the client form before it saves. Do not port the client call as well.
- decided: sweep through 283517ffbe
- revisit: Upstream moves the sign-out to the server.

### store-notice

- location: `apps/mobile/src/features/app-store`
- reason: The store update notice names the version on iOS and sits in the home notice slot. The rating sheet appears only in the store build. Store links are Supaterm's.
- decided: sweep through 283517ffbe and #1472
- revisit: never

### terminal-path-punctuation

- location: `packages/terminal-ghostty/src/links.ts`
- reason: Full-width punctuation can be part of a filename. Keep it in paths with a line or column, including under a working directory with spaces. For ambiguous bare paths, let the filesystem distinguish a literal filename from trailing prose.
- revisit: Upstream preserves names such as `./notes（draft）.md:12:7` and still resolves paths followed by punctuation.

### terminal-diagnostic-paths

- location: `packages/terminal-ghostty/src/links.ts`
- reason: The parser is upstream's short set of general patterns, so do not add patterns for single tools or restore the links it dropped. Supaterm adds one rule, `ESCAPED_PATTERN`, for shell-escaped paths. A bare path may hold any escaped shell character, including quotes, brackets and operators, and keeps an escaped delimiter at its end. Decode escapes only for the editor target.
- decided: sweep through 5af8b66ed9
- revisit: Upstream links the same files for escaped shell paths such as `my\ app/it\'s.txt` and `my\ app/docs/notes\;`.

### mcp-management

- reason: The Cursor configuration in `~/.cursor` belongs to Grok Build, as upstream. Keep managed tool locks, atomic sign-in dismissal and Threads approval controls. The gateway is always on unless a managed policy turns it off, and the Tools page always shows. Mobile uses upstream's matrix across environments. Neither client has a "Found in your agents" list, so changes that only serve importing or agent copies stay out.
- decided: the Grok Build port (#1542)
- revisit: Provider configuration sources or settings permissions change.

### sqlite-history

- reason: Supaterm recorded the timeline indexes and its legacy cleanup together in migration 161 (upstream `180b54c5c5`). Keep the cleanup call when porting timeline reads. It converts stored plans, drops the retired columns and installs four indexes that earlier builds created outside the ledger. Migration 168 also installs the scheduled task webhook schema skipped in 57, 58, 67 and 151. Keep that call when porting turn planning changes.
- revisit: A later migration rebuilds the affected tables or changes these reads.

### auto-pull-local-changes

- location: `apps/server/src/git/GitWorkflowService.ts`, `apps/server/src/vcs/VcsStatusBroadcaster.ts`
- reason: Automatic pull is on by default here, so a skipped checkout goes stale unnoticed. It pulls past local changes the upstream commits do not touch, never stashes, and reports the files that block it. Upstream skips every checkout with local changes. Keep `autoPullBlock` and `keepLocalChanges` in both the fetch and the fast-forward when porting pull or status changes.
- decided: #1306
- revisit: Upstream pulls past local changes that do not overlap.

### workflow-schema

- paths: `apps/server/src/persistence/Migrations/169_LiveWindowReadIndexes.ts`
- reason: Supaterm databases may have passed the original workflow migration slots. Preserve the call to `installWorkflows` in migration 169 and leave earlier skipped workflow migrations empty, including the index migrations.
- revisit: A new baseline incorporates the workflow schema.

### done-not-settled

- reason: Threads are Done, Mark done and Reopen, not settled and unsettled. `scripts/rename_rules.py` maps known names and adjacent `settledOverride` comparisons, and reports every remaining `settled` string literal on stderr. Resolve each one by hand because SQL and persisted values compare at runtime. The merge command and MCP tool take `markDone`, the PR link stores `markDoneOnMerge`, and the command is `thread.pull-request.merge-done`.
- revisit: never

### send-outbox

- reason: Pending thread creation and queued sends on web and mobile.
- revisit: never

### side-chat-panes

- reason: Side chats open as their own panes. Supaterm has no SideThreadPane, sideChatPane or guest right-panel hosting.
- revisit: never

### client-runtime-stories

- paths: `packages/client-runtime/testkit/story/Actors.ts`, `packages/client-runtime/testkit/story/Runner.ts`, `packages/client-runtime/stories/CommandPermissions.story.ts`, `packages/client-runtime/benchmarks/wireEfficiency.test.ts`
- reason: The story framework tracks upstream. Preserve Supaterm's relay gateway, bearer scopes and wire budgets when adapting it. Hosted authentication and managed relay fixtures follow `hosted-services`.
- revisit: never

### sidebar-list-model

- reason: Supaterm's own sidebar list model. It has no client-runtime `threadList`, `threadListV2`, `threadOrder` or `workspace` state modules.
- revisit: never

### direct-redial

- location: `networkChangePlan` in `packages/client-runtime/src/connection/supervisor.ts`
- reason: A network change dials a second connection at once on direct routes only. Encrypted Relay, SSH and route choice keep the design of #1561 to #1563. Upstream's rewrite assumes its hosted relay, and its shortcut that reuses a recent host check before sending the sign-in token stays out.
- decided: sweep through 0389597052
- revisit: Upstream's reconnect logic covers relays it does not host.

### machine-availability

- reason: Port uptime classification and selection fixes to the local server sampler. Supaterm supports direct and SSH connections independent of the relay. Keep busy machines and machines with missing readings as fallbacks (#278), and prefer uptime within each capacity tier.
- revisit: Supaterm adds a reachability check that covers every connection mode.

### markdown-pipeline

- reason: Supaterm renders Markdown with remark and rehype. Upstream's Words renderer (`wordsHast`, `ChunkedMarkdown`) fixes have no target unless the bug reproduces on the fork pipeline. Find text for rendered Markdown lives in `FileMarkdownPreview.logic.ts`. Words was left out of #819.
- revisit: The maintainer asks for Words.

### voice-composer

- reason: Supaterm's voice composer on web and mobile (recording capsule, voice messages, cues, haptics) sits on upstream's speech engine.
- revisit: never

### desktop-microphone

- paths: `apps/web/src/speech/{microphoneOrder,browserMicrophones}*`, `apps/web/src/components/MicrophoneLabel.tsx`
- reason: The Mac desktop app records from the built-in or a wired microphone when the system default is Bluetooth, unless the person ranks a Bluetooth one first. #711 added this and the port in #825 lost it. The built-in microphone is off while a MacBook's lid is closed, so `hasBuiltInDisplay` must stay part of the rule. `microphoneOrder.test.ts` guards it.
- revisit: never

### dictation-tail

- paths: `packages/client-runtime/src/voice-input/controller.ts`, `apps/web/src/speech/pcmWorklet.ts`
- reason: The shared controller keeps recording 400 ms after Stop or Send, so every client keeps the last words. Upstream's fix for its #63229 waits in the web worklet and each mobile client instead. Do not bring both, or the waits add up. Web plays the stop cue after the wait so it is not recorded. `inputTail.test.ts` guards it.
- revisit: When upstream merges its fix. Compare behavior, then keep one wait.

### dictation-heard-language

- paths: `apps/server/src/speech/{dictation.raw.mjs,native.ts,SpeechService.ts}`
- reason: The speech worker returns the language the model heard, so cleanup and filler words work when the language is Auto. Upstream discards it. Cases marked `REGRESSION GUARD` in `SpeechService.test.ts` and `native.test.ts` guard it.
- revisit: When upstream returns the heard language itself.

### mobile-microphone

- paths: `apps/mobile/src/lib/microphonePriority*`, `apps/mobile/src/lib/audioSession.ts`, `apps/mobile/src/features/voice-input/VoiceInputProvider.tsx`, `patches/expo-audio@*.patch`
- reason: Mobile ranks the built-in microphone above Bluetooth. iOS records 16 kHz mono WAV in the `.default` session mode, the only one that allows high-quality Bluetooth recording. An earlier port silently replaced the mono recorder with upstream's stereo AAC preset.
- revisit: never

### translations

- reason: Supaterm carries its own catalogs. Port new strings and translate them in every locale. Never overwrite existing Supaterm translations with upstream's.
- revisit: never

### webhook-delivery

- reason: Save immediate deliveries alongside replay keys until dispatch is recorded. Otherwise a restart can lose an accepted request and suppress its retry. An omitted signature preserves the stored configuration. Editors that rely on a saved signing secret require it to still exist at commit time. Consume a signing reference only after a successful save.
- revisit: When upstream persists immediate deliveries and guards concurrent changes to signing settings.

### automations-ui

- reason: `apps/web/src/components/automations` replaces upstream's ScheduledTasksSettings.
- revisit: never

### thread-links

- reason: Thread links use the `supaterm-thread://` scheme, including in MCP Apps.
- decided: #869
- revisit: never

### usage-by-account

- reason: Keep the account ledger for native and CLI Proxy accounts. HTTP quotas stay separate. Hub xAI accounts report as Grok Build (driver `cursor`), so an account and its sign-in count once. History of the retired Grok CLI follows this fork's rule, read unless the person turned usage off, where upstream requires a grant.
- decided: #993, external quota support and the Grok Build port (#1542)
- revisit: Upstream restores the ledger.

### background-work-panel

- paths: `apps/web/src/components/chat/BackgroundWorkDetails*`
- reason: Web keeps Supaterm's collapsible background work chips (#931) instead of upstream's background work details panel. Port upstream's fixes onto `apps/web/src/components/chat/BackgroundWork.tsx`. Mobile follows upstream's background work sheet.
- decided: sweep through 663346de11
- revisit: The maintainer asks for upstream's panel.

### group-icons

- reason: Thread group icons use Supaterm's Phosphor set (kind `icon`, `@supaterm/icons`), never Lucide. The thread group MCP tool text names that kind, so it differs from upstream there.
- decided: sweep through 663346de11
- revisit: never

### guest-links

- reason: Share links reach the host through the Encrypted Relay, not the hosted tunnel, and open a static page on `share.supaterm.com`. One link works for everyone who has it, with no names, redeeming, session cookie or suggested messages. It lets people view, or send: messages run at once, and they can stop the run and answer one-time approvals and questions. Product text says share link, never guest. Hosted feature analytics are left out. A share link never names other threads, linked machines or host paths: `guestItems.ts` strips who sent, launched, stopped or answered something and where a command's full output was saved. Upstream sends these. Strip any new field of that kind. A captain's link shows only what its owner's chat shows. A View only link keeps the file names in an approval and cuts the edit, which Grok Build writes into the prompt.
- decided: selective port at d1fdac1c23, brought to 62ee54c88f. Migration 152 (the guest share lookup index) stays the empty entry the sweep registered, so the lookup reads every thread row.
- revisit: never

### handoff-release

- paths: `apps/server/src/peer/handoff/ThreadHandoff.ts`
- reason: A move whose import result stays unknown keeps its thread locked and retries, as upstream does. Supaterm also records why the last retry failed (`lastError` on the departing state) and lets the user choose **Release anyway** on web and mobile. Releasing stops the running attempt first and needs the move's id, so older clients cannot trigger it.
- decided: sweep through a18bb574b5
- revisit: Upstream offers a way out of a move it cannot confirm.

### private-network-listener

- paths: `apps/server/src/environment/PrivateNetworkListener*`
- reason: Upstream opens a plain HTTP port on the LAN and Tailscale addresses while T3 Connect is on. Supaterm's Encrypted Relay already connects directly there, encrypted, and relay-paired devices never send a token over plain HTTP. Keep the route switching that came with it.
- decided: sweep through 6aaa08a8fb
- revisit: The relay stops connecting directly.

### gateway-command-servers

- reason: With the MCP gateway on, Supaterm starts only command servers from Settings → Tools. Upstream also takes over servers from Claude's own configuration and blocks the originals through a private settings file. Supaterm has no list where a user could turn those back on.
- decided: sweep through 6aaa08a8fb
- revisit: The Tools page lists servers from agents' own configuration.

### shadow-root-css

- paths: `apps/web/src/lib/diffTheme.css`, `apps/web/src/components/diffs/styledDiffCodeView.css`, `apps/web/src/components/files/fileLinkReveal.css`
- reason: Load these with `?raw`. A production build of `?inline` CSS rewrites `light-dark()` to follow the page, so a dark viewer on a light page gets light colors.
- decided: sweep through 23835b7b6b
- revisit: Upstream keeps the viewer's own color scheme in production builds.

### mobile-pasted-secrets

- reason: Pasting a recognized key on mobile takes it out of the draft before asking, because drafts are saved to the device. Upstream leaves it in the draft while it asks.
- decided: sweep through a18bb574b5
- revisit: Upstream keeps the key out of saved drafts.

### handoff-submodules

- paths: `apps/server/src/peer/handoff/HandoffGit.ts`
- reason: Over a link without full access, a move skips a submodule marked `update = none` only after its URL passes the same check as any other submodule. Upstream skips it before the URL check, so a later update or move can fetch from a URL the sender chose.
- decided: sweep through a18bb574b5
- revisit: Upstream checks the URL first.

### captains

- reason: Captains follow upstream behind one Labs switch per machine, with these differences.
  - The switch shows openly in Labs on web and mobile, and the phone can show a captain's hidden work. Upstream hides the section behind a search phrase (see `settings-discovery`) and has neither on the phone.
  - Deleting a captain or its project says how many threads go with it.
  - A Codex captain asks for what any thread in its mode would. Upstream approves every Supaterm tool for it.
  - Taking over a thread on a linked machine needs the captain's own permission mode and Captains on for both machines.
  - Questions a captain leaves open reach the phone through `packages/shared/src/mobileActivity.ts`.
  - Captain workers open as panes, and captain order lives in the fork's sidebar and phone lists.
  - The credit line in upstream's setting stays out, because it names another product.
- decided: sweep through 0389597052
- revisit: Upstream takes captains out of Labs.

### mcp-tool-surface

- reason: MCP tools keep upstream's names, text, schemas and code, renames aside. These differences are deliberate, along with those in `mcp-management`, `group-icons`, `thread-links` and `done-not-settled`.
  - There is no Plan mode, so no `interactionMode` (#1118).
  - Side chats read other threads but never start, steer or change them.
  - `supaterm_thread_organize` also pins messages and sets tags.
  - `supaterm_project_read` also returns `fileScripts`, the actions in `supaterm.json`.
  - `watch_pull_request` finds a project PR by number alone, and its text says when the wait is on (#964).
  - `supaterm_thread_launch` takes `replayOnly` from linked environments.
  - `supaterm_thread_handoff` is hidden from outside clients, which have no thread to move.
  - `modelSelection.options` takes only an array, as `ProviderOptionSelections` does, except in `supaterm_thread_import`. Upstream also takes an object.
  - The environment tools read and set `threadLinksOpenApp`, and `pull_request_merge` returns `stackNumbers`.
  - Failure codes that only feed analytics are left out, as is the feedback tool.
- decided: MCP selective port at c2c89744c0
- revisit: never

### request-secret-file

- reason: `request_secret` returns an owner-only file unless the agent asks for `secretRef`, and its card stays open for an hour. Upstream returns a `secretRef` by default and waits ten minutes. A file works directly in a shell command.
- decided: MCP selective port at c2c89744c0
- revisit: never
