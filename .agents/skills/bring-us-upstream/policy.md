# Upstream port policy

Standing decisions for porting upstream t3code. Each entry is a rule, not a commit. Per-commit decisions belong in the port's ledger, attached to its PR. A Skip in a ledger cites an entry id here or states its own evidence.

Kinds:

- **never**: Supaterm does not want it. Skip commits in scope without asking.
- **deferred**: wanted later. When an entry blocks an otherwise eligible commit, raise it as one of the port's decisions.
- **fork-design**: Supaterm keeps its own design. Adapt upstream changes onto it, never replace it.

`paths` are upstream path globs. `upstream.py range` names the entry whose globs cover every file a commit touches. Mixed commits are classified on their remaining files.

Change an entry when the maintainer decides otherwise, and name the PR that changed it. Delete an entry once nothing upstream touches it.

## Never

### mobile-nitro

- kind: never
- paths: `apps/mobile-nitro/**`
- reason: Upstream's second mobile app. Supaterm ships the Expo app in `apps/mobile`. Nitro-only fixes often have an Expo twin worth checking.
- decided: unrecorded
- revisit: Supaterm adopts Nitro.

### evals

- kind: never
- paths: `evals/**`
- reason: Upstream's eval suite needs credentials and blocked a merge in #597. Supaterm keeps its own `evals/`.
- decided: unrecorded
- revisit: never

### workflows

- kind: never
- paths: `apps/server/src/workflows/**`, `apps/web/src/components/workflows/**`, `packages/client-runtime/src/workflows*`
- reason: Durable workflows engine and inbox. Supaterm has scheduled tasks and its automations UI instead.
- decided: unrecorded
- revisit: Upstream automations depend on workflows.

### hosted-services

- kind: never
- paths: `infra/relay/**`, `infra/task-cache/**`, `apps/server/src/cloud/CloudLink*`, `apps/server/src/cloud/ManagedEndpointRuntime*`, `apps/server/src/cloud/CliTokenManager*`
- reason: T3 Connect, the managed relay, Hyperdrive, hosted accounts (Clerk), guest share, DPoP, APNs relay and the hosted feedback reporter. Supaterm runs its own relay and has no hosted account.
- decided: unrecorded
- revisit: never

### read-aloud

- kind: never
- paths: `**/readAloud*`, `**/LocalSpeechSynthesis*`
- reason: The maintainer declined chat Read Aloud.
- decided: #861
- revisit: The maintainer asks for it.

### desktop-custom-frontends

- kind: never
- paths: `apps/desktop/src/**/DesktopCustomFrontend*`, `apps/desktop/src/**/FrontendServer*`, `apps/desktop/src/**/DesktopFrontendPicker*`, `apps/desktop/vite/desktopFrontend.ts`
- reason: Desktop always loads the bundled web client.
- decided: unrecorded
- revisit: never

### upstream-release-ops

- kind: never
- paths: `.github/workflows/release*`, `scripts/nightly*`
- reason: Upstream release CI, nightly scripts, marketing stats, launch-video stagings, Blacksmith tweaks, contributor vouch lists and the `pl` catalog. Supaterm has its own release pipeline and no `pl` locale.
- decided: unrecorded
- revisit: never

### node-26

- kind: never
- reason: Node 26 bumps. Supaterm pins Node 24 in `package.json` engines.
- decided: unrecorded
- revisit: Supaterm moves to Node 26.

### boring-sidebar

- kind: never
- reason: Upstream's Boring sidebar and its palette toggle. Supaterm's grouped sidebar covers ordering by dragging group headers.
- decided: #993
- revisit: never

## Deferred

### mcp-gateway

- kind: deferred
- reason: MCP gateway, MCP sign-in notices and background sign-in refresh. Port fixes together with the gateway.
- decided: #993
- revisit: The gateway is ported.

### raw-audio-voice

- kind: deferred
- reason: Raw-audio voice messages conflict with Supaterm's voice composer and need their own design.
- decided: #993
- revisit: A voice composer redesign starts.

### labs-consent

- kind: deferred
- reason: Labs consent gate. Supaterm's Labs page is small and mobile has none.
- decided: #993
- revisit: Labs grows or reaches mobile.

### tailscale-serve

- kind: deferred
- reason: Tailscale Serve pairing and recovery. Supaterm uses its built-in tailnet, and the Serve pairing QR was never ported.
- decided: #993
- revisit: Supaterm adopts Tailscale Serve.

## Fork designs

### done-not-settled

- kind: fork-design
- reason: Threads are Done, Mark done and Reopen, not settled and unsettled. `scripts/rename_rules.py` maps the unambiguous names. Wire values such as `doneOverride: "settled"` and plain English "settled" need hand resolution, and typecheck surfaces them.
- decided: unrecorded
- revisit: never

### send-outbox

- kind: fork-design
- reason: Pending thread creation and queued sends on web and mobile.
- decided: unrecorded
- revisit: never

### side-chat-panes

- kind: fork-design
- reason: Side chats open as their own panes. Supaterm has no SideThreadPane, sideChatPane or guest right-panel hosting.
- decided: unrecorded
- revisit: never

### sidebar-list-model

- kind: fork-design
- reason: Supaterm's own sidebar list model. It has no client-runtime `threadList`, `threadListV2`, `threadOrder` or `workspace` state modules.
- decided: unrecorded
- revisit: never

### markdown-pipeline

- kind: fork-design
- reason: Supaterm renders Markdown with remark and rehype. Upstream's Words renderer (`wordsHast`, `ChunkedMarkdown`) fixes have no target unless the bug reproduces on the fork pipeline. Find text for rendered Markdown lives in `FileMarkdownPreview.logic.ts`.
- decided: unrecorded
- revisit: never

### voice-composer

- kind: fork-design
- reason: Supaterm's voice composer on web and mobile (recording capsule, voice messages, cues, haptics) sits on upstream's speech engine.
- decided: unrecorded
- revisit: never

### translations

- kind: fork-design
- reason: Supaterm carries its own catalogs. Port new strings and translate them in every locale. Never overwrite existing Supaterm translations with upstream's.
- decided: unrecorded
- revisit: never

### automations-ui

- kind: fork-design
- reason: `apps/web/src/components/automations` replaces upstream's ScheduledTasksSettings.
- decided: unrecorded
- revisit: never

### thread-links

- kind: fork-design
- reason: Thread links use the `supaterm-thread://` scheme, including in MCP Apps.
- decided: #869
- revisit: never

### usage-by-account

- kind: fork-design
- reason: Usage by account covers native provider accounts only.
- decided: #993
- revisit: Supaterm adds hosted usage sources.
