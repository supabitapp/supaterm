# Supaterm

Supaterm is a minimal GUI for coding agents. A Node WebSocket server wraps provider CLIs and agents (Codex, Claude Code, Grok Build, OpenCode, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot) and serves web, desktop, and mobile clients.

## Design constraints

- **Open.** Share code, roadmap and rationale. Many users run forks.
- **Performance.** Check every change for excess WebSocket traffic, GPU-heavy CSS animations and slow list rendering.
- **Remote.** Support Encrypted Relay, LAN, Tailscale and SSH.
- **Clients.** Support local and remote browsers where practical. Most users start with the Electron desktop app. It bundles the server and accepts web and mobile connections. The React Native app connects iOS and Android to any Supaterm server.

## Terminology

- **you** = the agent reading this file. **we / us / maintainers** = the people maintaining Supaterm. **user** = person driving coding agents in Supaterm. **agent** = coding agent running inside Supaterm.
- Domain terms (environment, project, thread, turn, provider, checkpoint, etc.): [00_glossary.md](docs/internals/00_glossary.md).

## Before you propose or ship

- **Fix the cause before adding UI.** Try a better default, automatic detection, or removing the confusing state. Don't propose new steps, settings, warnings or badges unless asked. Honest errors and a warning before deleting data are fine. Never make the everyday view worse for a rare case.
- **Protect the core paths:** startup, opening a thread, sending a message, starting a turn, streaming. If the normal case now waits on anything new, time it before and after in a repo the size of this one and put both numbers in the PR. A rare bug does not justify a delay on every message.
- **Protect mobile updates and GitHub quota.** Before you call a PR ready, check whether it changes the `apps/mobile` native fingerprint or makes more GitHub requests. If it does, say so first.
- **Don't kill the user's work.** Restarting a provider session can kill dev servers, databases and jobs. Before a restart the user didn't ask for (compaction, suggestions, updates, cleanup), check for them and skip it if any are running.
- **Don't bury the cost.** Right after the problem and fix, say what gets slower, restarts, disappears, changes by default, or went untested on a main path. Use plain words. If there is nothing, add nothing.
- **Trust the model.** Give agents the goal, context and tools, and try the simplest instruction first. Add prompt rules, output repair or restrictions only for a failure you have seen in a current model.
- **Keep the diff the size of the ask.** If it doubles, stop, look for a simpler design, and tell the developer. Fix review findings a real user would hit, plus data loss and your own regressions. Decline the rest with a reason. Never edit review rules to pass review.
- **Finish the job.** If it isn't clear what to revert, ask first. Say "fixed" only after you saw it fail and then pass. If a change touches saved data or sign-in, test it on a copy of an existing install.

## Protect the running app

- Keep `~/.supaterm/userdata` read-only. The developer uses this live database while you work. Never start a server against it, clean it up, open it read-write or symlink it into dev.
- Never kill by name, path or worktree string (`pkill -f`, `pgrep | kill` or similar). Several servers and your agent may match. Kill only a PID captured at spawn or the owner of your port after verifying its working directory is your worktree. On Linux use `ss -H -ltnp` and `/proc/<pid>/cwd`. On macOS use `lsof -nP -iTCP:<port> -sTCP:LISTEN` and `lsof -a -p <pid> -d cwd`.
- Bound ad hoc build, bundle and replay loops to protect other sessions. On Linux use `systemd-run --user --scope --quiet --collect --slice-inherit -p MemoryMax=4G -p MemorySwapMax=0 -- timeout -k 10 300 <command>`. Where unavailable, cap item count and runtime. After exit 137, shrink the job before retrying.

## Hit every surface

Before calling a change done, check each surface and fill in the PR’s **Surfaces** section.

- Ship user-visible changes together on web, desktop (Electron shell and IPC) and React Native (`apps/mobile`). [Client parity](docs/internals/18_client-parity.md) permits only platform-bound work or a client missing an existing feature. Never defer a client or skip one for a new feature. Core shortcuts include iPad hardware keyboards.
- Check chat, Settings, command palette and keybindings. Every way in needs a way out and a way to see it (snooze, find snoozed threads, unsnooze). Check local, remote/direct, Encrypted Relay and SSH across devices and environments.
- Decide support for every [provider adapter](docs/internals/03_providers.md). Check capabilities and keep accounts separate by provider instance.
- Put non-rendering client logic in `packages/client-runtime` even for one client. Search the runtime and every app for copies and fix them together or replace them with the shared version.
- Put wire changes in `packages/contracts`. Add each command field to the matching MCP input too. Expose user commands through service methods reachable by MCP and scheduled tasks.
- [Translate UI changes](docs/internals/14_i18n.md). Run `vp run i18n:generate` in each affected app, translate `apps/{web,mobile,desktop}/src/i18n/translations`, then run `vp run i18n:check` at the root.
- Correct outdated [documentation](#documentation).

## Dev servers and test data

See [dev setup, ports and auth](docs/operations/00_development.md) and [reusable dev credentials](docs/operations/00_development.md#reusable-dev-credential).

- The `supaterm.json` setup action runs `vp i`. Let it finish before installing. If module resolution is broken, run `vp i`. Put extra worktrees next to this one, never in `/tmp`, and remove them when done.
- Keep dev servers, Metro and builds attached to your shell. Never detach with `systemd-run`, `nohup`, `setsid` or `tmux` unless asked. Use the harness stop command because `vp` may leave Vite and server children running.
- To refresh test data, stop the target dev server and check disk space. [Migration](docs/operations/00_development.md#dev-state) replaces its database with a filtered snapshot. Run `vp run migrate-dev-db` in a linked worktree or `vp run migrate-dev-db --base-dir .supaterm` in a plain clone or main checkout. Never copy `statev2.sqlite` by hand. Copy in `secrets` or `settings.json` only when needed.
- From the repo root use `vp run dev --home-dir .supaterm`. Keep browser dev single-origin by leaving `VITE_HTTP_URL` and `VITE_WS_URL` unset.
- To share, run `vp run dev --share --home-dir .supaterm` and give the user the full `pairingUrl:` unopened. Never consume their link or configure `tailscale serve` manually. Mint a separate link from the same root with `node apps/server/src/bin.ts pair --no-relay --base-dir .supaterm`. Omitting `--base-dir` outside a linked worktree can pair the live install.

## Verifying

- Run `vp test run <files>` (add `-t "<name>"` for large files) and `vp run check <paths>` for format, lint, types and Effect rules. Without paths it checks all packages (~12 GB). Plain `vp lint` and `vp check` fail on `effecttsgo`. Run Effect snippets with `node -e` in their package. Run `vp run check:changed` before pushing. Leave repo-wide checks to CI unless asked.
- Prove every fix. [Keep tests](docs/internals/15_testing.md#what-to-test) only for realistic, consequential gaps. Extend one layer or add none. Cover orchestration, persistence, auth, git safety and provider protocols. Drain async work without sleeps or polling. [Browser tests](docs/internals/15_testing.md#web-browser-tests) use `await using screen = await render(...)`. Prove [scenarios](docs/internals/15_testing.md#scenarios) with `vp run scenarios:prove`.
- New packages share Test. Web scenarios join numbered shards. Weigh file times against ~30s setup before [splitting](docs/operations/00_development.md#ci-timings).
- For user-visible frontend changes, the primary agent walks the integrated flow in a real client, inspects layout, hierarchy and ergonomics, and fixes rough edges before handoff. Use `test-supaterm-app` for web and `test-supaterm-mobile` for mobile. Subagents never launch dev servers. Run `vp run mobile:install <ios|android> [device-id]` before Metro. Use free Replay (dev) unless behavior requires a real provider, then pick its cheapest suitable model (Haiku or Luna).

## Pull requests

- Only open a PR on explicit request. Use the [PR template](.github/pull_request_template.md).
- Conventional commit titles, plain language: `fix(web): new threads no longer spike CPU`.
- Body: the problem in a sentence or two, then how you fixed it. In Verification, list your proof (including ephemeral repro output or captures); `Tests kept: none` is normal when a fix does not clear the keep bar. End with the model and harness that did the work.
- End commit messages with all `Co-authored-by` lines together: no blank line between them, nothing after them. GitHub drops the credit of any line outside the last paragraph.
- UI changes need before/after images; motion or timing needs a short video. Upload PR evidence to GitHub—never commit PR-only screenshots or assets.
- One request is one PR. Split only when asked. Outside contributions follow [CONTRIBUTING.md](CONTRIBUTING.md#one-problem).
- When babysitting: call `watch_pull_request` and end your turn. Do not poll or sleep. Verify each bot finding against the source, fix real ones, dismiss false positives with a written reason. Stay quiet when nothing is new; stop when bots are green on the latest commit.

## Documentation

Most changes need no new docs. Rewrite or remove outdated guidance in place.

- Keep `docs/internals/` for durable architectural decisions, cross-component constraints and traps the source cannot explain. Link to the source. Skip feature lists, fields, methods, constants, timeouts, migration numbers, control flow, file catalogs and PR summaries. The glossary defines shared vocabulary. New pages need a distinct, durable purpose.
- Use a short nearby comment for a local reason the code cannot show. Document cross-cutting reasoning in an internal guide.
- In `docs/user/`, help users accomplish tasks in the shipped product’s voice. Cover what the feature does, how to start and anything unintuitive. Leave out implementation details, contributor tools and descriptions of layout or UI tweaks.
- Maintainer setup, release and debugging runbooks belong in `docs/operations/`. End-user server instructions belong in `docs/user/`.

## Plans and work artifacts

- Do not commit implementation plans, research notes, or agent scratch files (keep temporary material outside the worktree).
- Track active maintainer work in its GitHub issue or project item; external proposals belong in Ideas discussions. A merged PR is the implementation record.

## Where code lives

- `apps/server` - WebSocket, event-sourced orchestration (`Orchestrator` → `EventSink` → `EffectWorker`), providers, checkpointing. Read [02_effect-services.md](docs/internals/02_effect-services.md) and `node_modules/effect/AGENTS.md`.
- `apps/web` - React/Vite UI. `apps/desktop` wraps it; `apps/mobile` is React Native; `apps/marketing` is the site; `apps/docs` builds the user docs.
- `packages/contracts` - Effect/Schema wire contracts plus small derived helpers. No heavy runtime logic.
- `packages/shared` - shared runtime utils, subpath exports, no barrel.
- `packages/client-runtime` - client connection and domain state shared by web and mobile.

### Internal docs by area

Read the matching doc before changing code in that area.

- Architecture & orchestration: [00_glossary.md](docs/internals/00_glossary.md), [01_architecture.md](docs/internals/01_architecture.md)
- Server Effect services & errors: [02_effect-services.md](docs/internals/02_effect-services.md)
- Providers & ACP: [03_providers.md](docs/internals/03_providers.md)
- Auth, MCP, assets, security: [04_environment-auth.md](docs/internals/04_environment-auth.md), [SECURITY.md](SECURITY.md)
- Remote routes, peer links, previews: [05_remote.md](docs/internals/05_remote.md)
- Encrypted Relay: [06_encrypted-relay.md](docs/internals/06_encrypted-relay.md)
- Server updates & crash recovery: [07_server-updates.md](docs/internals/07_server-updates.md)
- Client connection & sync runtime: [09_connection-runtime.md](docs/internals/09_connection-runtime.md)
- Web UI primitives, styles & React Compiler: [10_web-ui.md](docs/internals/10_web-ui.md)
- Mobile layout, navigation & dev lifecycle: [11_mobile-layout.md](docs/internals/11_mobile-layout.md), [12_mobile-navigation.md](docs/internals/12_mobile-navigation.md), [13_mobile-development.md](docs/internals/13_mobile-development.md)
- Translations & UI copy: [14_i18n.md](docs/internals/14_i18n.md)
- Writing & reviewing tests: [15_testing.md](docs/internals/15_testing.md)
- Wire budgets, server metrics & perf: [16_performance-regressions.md](docs/internals/16_performance-regressions.md)
- Repo & package scripts: [17_scripts.md](docs/internals/17_scripts.md)
- Client parity across web and mobile: [18_client-parity.md](docs/internals/18_client-parity.md)

## Taste

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb.
- Client mutations use `createEnvironmentRpcCommand`, declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, and gate UI with `permissionAtom` (server stays authoritative). Keep raw RPC clients inside `rpc/`.
- Server features are Effect services using `Effect.fn("Service.operation")` with thin transport handlers; see [02_effect-services.md](docs/internals/02_effect-services.md).
- SQLite migrations are one append-only sequence owned by Supaterm: every schema change, ours or ported, takes the next free id on `main`, and a ported migration keeps upstream's name and order but not its id, with its SQL adapted to our schema. Never edit, renumber or remove a migration once it is on `main`; if ids clash, the unmerged side takes the next free id without asking.
- `apps/web/src/components/ui` exports own their look (`shadcn/no-restyle` enforces this); see [10_web-ui.md](docs/internals/10_web-ui.md).
- Inferred types over annotations. `any` is the enemy.
- Default to no comment. Write one only for a constraint, external quirk, or invariant the code can't show (1–4 lines max; `supaterm/no-low-value-comments` enforces this).
- React effects are only for synchronizing with external systems. Derive in render and act in handlers; any remaining effect states its reason via `// oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- <why>`.
- No continuously repainting animations; they peg the GPU on high-refresh displays.
- Security matters, but do not over-index on dev-mode or maintainer-only features. Read [SECURITY.md](SECURITY.md) before auditing or triaging reports.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.
