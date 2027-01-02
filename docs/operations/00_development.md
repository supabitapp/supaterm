# Development

## First checkout

Install [Mise](https://mise.jdx.dev/). It installs the versions of Node, pnpm, `vp`, Rust, Java and Zig pinned in `mise.toml` for your platform.

```sh
curl https://mise.run | sh
# Windows: winget install jdx.mise
```

From the repository root:

```sh
export PATH="$HOME/.local/bin:$PATH"
mise install
mise exec -- vp i
mise exec -- vp run dev
```

The commands below use bare `vp`; activate Mise in your shell, or prefix each command with `mise exec --`. A worktree that Supaterm creates runs the `supaterm.json` Setup Worktree action, which installs dependencies. If module resolution looks broken in a worktree, that action probably did not run.

Open the pairing URL printed by the dev runner (the bare origin does not authenticate a new browser). Prefer a container? See [Dev container](./01_devcontainer.md).

## Running dev servers

- `vp run dev` (server + web), `vp run dev:desktop` (Electron), `vp run dev:server`, `vp run dev:web`. See [apps/mobile/README.md](../../apps/mobile/README.md) for mobile.
- macOS desktop development and iOS builds need full Xcode 27 or newer, selected with `DEVELOPER_DIR` or `xcode-select`. The Command Line Tools alone cannot compile the layered app icon.
- Pass flags after the task name. Use `vp run dev --help` for options and `vp run dev --dry-run` to check ports and the base directory without starting a server. Worktree ports depend on the checkout path and shift when occupied. Read the actual ports from the running server's `[dev-runner]` line. Set `SUPATERM_PORT_OFFSET` or `SUPATERM_DEV_INSTANCE` to select another offset.
- **Native helpers:** First start builds `native/resource-monitor` and the `native/iroh` transport helper with Cargo when missing. Without Rust, dev starts without process telemetry and without the remote transport. Run `mise install rust`, then `vp run build:resource-monitor` and `vp run build:iroh`.
- **Resource limits:** On Linux the dev runner stops itself when its process tree uses more than `--memory-limit-gb` of RAM plus swap. Outside `dev:desktop` and Windows, it also stops after 30 minutes with no client connected (`--idle-stop-minutes`). `0` turns either off.
- **Sharing.** Run `vp run dev --share --home-dir .supaterm` from the repo root to publish the web port over the machine's tailnet. Give the user the full `pairingUrl:` unopened. A browser with the [reusable dev credential](#reusable-dev-credential) cookie can use the bare origin. For a separate or replacement link with the same default scopes, run `node apps/server/src/bin.ts pair --no-relay --base-dir .supaterm` from the same root. Omitting the base directory outside a linked worktree can pair the live install. The runner removes its mapping on exit. Add `--built` to serve `apps/web/dist` via `vp build --watch` (no HMR, faster over slow links). Leave `VITE_HTTP_URL` and `VITE_WS_URL` unset so Vite proxies `/api` and `/ws` on one origin.
- **Startup profiling:** `vp run profile:startup` captures the first 20 s of Node processes under `.supaterm/startup-profiles/<timestamp>`.

### Dev state

Never serve from `~/.supaterm/userdata`. The [dev runner](../../scripts/dev-runner.ts) selects the home.
The [server](../../apps/server/src/config.ts) chooses the state directory inside it.
Use `vp run dev --home-dir .supaterm` from the repo root to isolate any checkout in `.supaterm/userdata`.

- **Linked worktree.** The default `<worktree>/.supaterm` takes precedence over `SUPATERM_HOME`. Only this home seeds an empty database automatically. First start takes a read-only snapshot of `~/.supaterm/userdata/statev2.sqlite` up to 500 MiB. A larger source warns and leaves dev empty. Use `--no-seed` or `SUPATERM_DEV_SEED=0` to skip.
- **Plain clone or main checkout.** The default is `SUPATERM_HOME` if set, otherwise `~/.supaterm/dev`. Checkouts sharing that state also share settings and secrets, and only one server can run there at a time. An explicit `--home-dir` wins in any checkout. A custom home stores state in `<home>/userdata`, except that the runner keeps `~/.supaterm` itself on `~/.supaterm/dev`.
- **Manual refresh.** Stop the target server and check disk space. [Migration](../../apps/server/scripts/migrate-dev-db.ts) replaces its database and needs room for a temporary snapshot before pruning. Run `vp run migrate-dev-db` in a linked worktree or `vp run migrate-dev-db --base-dir .supaterm` in a plain clone or main checkout. Use the same isolated home for `--base-dir` and `--home-dir`. Larger sources are accepted.
- **Test data.** Migration keeps recent projects and stopped threads (adjust `--projects` and `--threads-per-project`) and drops scheduled tasks, pending work and auth sessions so dev cannot resume the live install's work. Copy in `secrets` or `settings.json` only when needed. Never symlink live state.

### Measure history reads locally

Set `SUPATERM_DEBUG_HISTORY_READS=1` in the **server process** environment and restart that server. For a managed service, put the line in `service.env` under its Supaterm home. Only the exact value `1` enables the probe. Unset it and restart to stop. Existing files remain on disk.

Each minute and on clean shutdown, the server appends one aggregate to `debug/history-reads.ndjson` next to the database, with up to three numbered backups at 4 MiB per file. The probe has no upload path. It keeps source thread IDs in memory for a batched read-only lookup. It writes no IDs, titles, search terms, commands, tool names or content.

- `requests` counts calls by route. `open` counts accepted client open signals and skips receipt replays and plain read marks. Windows, snapshots, history and work pages can load automatically.
- `groups` counts rows by route, item kind, source thread (root, fork or subagent), item age and thread inactivity. Both ages use last update time. Inherited rows count against their source. Tasks delegated from a linked environment count as subagents. If the thread changed after the first read in a group, inactivity is unknown.
- `outputs` counts command and tool rows with output present on detail requests, completed command subscriptions and exports. Completed command subscriptions count the text returned. Results can be clipped. Keep exports separate. Agent rows count after response limits, task result lookups count internal reads, and handoffs count selected rows before delivery.
- Check `droppedRows`, `lostIntervals`, missing time ranges and unknown groups before using a low count. The probe limits each batch to 4,096 distinct counter keys. It cannot see local cache hits, prove a person read an output, or establish that deletion is safe.

### Share links

`vp run --filter @supaterm/web build:share` builds the static share site into `apps/web/dist-share`. It needs the `wasm32-unknown-unknown` Rust target (`mise exec -- rustup target add wasm32-unknown-unknown`), `wasm-bindgen` at the version `native/iroh-guest/Cargo.toml` pins, and an LLVM `clang` and `llvm-ar` (Apple's toolchain has no `llvm-ar`; set `AR_wasm32_unknown_unknown`). Serve that folder with a fallback to `index.html`, and start dev with `SUPATERM_SHARE_SITE_URL=<its origin>` so new links open it. Dev links use the production relays and lookup service.

### Replay provider

`vp run dev` registers `Replay (dev)` ([dev-replay-agent.ts](../../apps/server/scripts/dev-replay-agent.ts)), a local ACP agent that streams recorded transcripts without calling a paid model. Add scenarios under `SCENARIOS` pointing at a generic ACP fixture (`registry_transcript.ndjson`) or a file in `apps/server/scripts/dev-replay`.

A `supaterm/mcp_call` request frame (`{ name, arguments }`) makes the agent call that Supaterm tool itself over its MCP session and report the call like a real agent, and `<var:name>` in any frame is filled from the JSON file at `SUPATERM_DEV_REPLAY_VARS`.

To see a captain, turn on **Captains** in Settings → Labs, start one with the `Captain` model in **Supervised**, and send anything. It starts five threads, one of which needs an approval and one an answer, then asks a question of its own.

Subagents and background shells only exist on ACP v2. To see them, add another local ACP agent in Settings → Providers with command `node` and arguments `apps/server/scripts/dev-replay-agent.ts --acp-v2` (absolute path), then pick its `Subagents` or `Background shell` model.

### Reusable dev credential

Only use this on a hostname where you trust every service (browsers share cookies across ports on the same hostname). Generate one secret once and put it in the main checkout's gitignored `.env` (which the `supaterm.json` Setup Worktree action links into worktrees). A checkout without that link can export the same value instead:

```sh
openssl rand -hex 32
# Add to .env: SUPATERM_DEV_AUTH_TOKEN=<value>
```

Restart `vp run dev --share --home-dir .supaterm` and pair each browser profile once using its own link. Never commit or publish the token or startup URLs. Desktop and non-dev servers ignore it; see [environment auth](../internals/04_environment-auth.md#reusable-dev-credential).

## Icons

Clients draw icons from `@supaterm/icons` (`packages/icons`). iOS and macOS native menus use SF Symbols. To add an icon, map its app name to a Phosphor name without the `Icon` suffix in `packages/icons/icons.json` (for example, `"Activity": "Heartbeat"`, or `{ "icon": "Star", "props": { "weight": "fill" } }` for a weight).

When Phosphor lacks a provider's status glyph, use the provider's published 24×24 SVG path as `path24` and include its license in `packages/icons/LICENSE.md`. Regenerate and commit the manifest with the generated files.

```sh
vp run --filter @supaterm/icons sync
vp run --filter @supaterm/mobile sync:ui-icons
vp run --filter @supaterm/mobile sync:pierre-icons
```

Keep app names in the `project` list stable, because projects persist them.

## Checks

- `vp run check:changed`: CI's fast checks for your branch (format, lint, knip, i18n catalogs, lint and type check of the affected packages and their dependents, nearby tests, and React Compiler coverage). A changed `package.json` or an unrecognized path affects every package.
- Focused iteration: `vp test run <files>`, `vp run check <paths>`, `vp run knip:check`, `vp run lint:mobile`.
- `apps/web` uses real Chromium (`*.browser.test.{ts,tsx}`) for DOM/React tests (no jsdom) and Node for `*.test.ts`. Install the browser once with `node apps/web/node_modules/playwright/cli.js install --only-shell chromium`.
- `vp run check` is the one static check: format, lint, type errors and the Effect rules in Oxlint's type-aware pass. Pass paths to check part of the workspace. It runs `effect-tsgo vp check`, the Effect build of Oxlint; stock `vp lint` and `vp check` reject the config's `effecttsgo` plugin. On Windows, open the workspace through WSL for VS Code's `.vscode/tsdk/tsgo`.
- `apps/docs` and `apps/infra` sit outside the pnpm workspace with their own lockfiles. Install one with `pnpm install --ignore-workspace` in its directory. `vp run lint:standalone` lints both without type information.

### CI timings

[Check](../../.github/workflows/ci.yml) and [Web Scenarios](../../.github/workflows/scenarios.yml) run in parallel. Match successful PR runs by head SHA. Measure from the first workflow's creation to the last required check's completion. Include queue and retry delays. Sum job durations for runner time. All times are in minutes and seconds unless marked otherwise.

| Baseline through (UTC) | PR heads | Runnable Linux web files | Median PR |  p90 | Median per 100 files |
| ---------------------- | -------: | -----------------------: | --------: | ---: | -------------------: |
| 2026-12-31 13:04:31    |       20 |                      378 |    2:19.5 | 3:07 |                  37s |

Web Scenarios finished last on 18 heads (median 2:19, p90 2:49, median runner time 81:58). Check had a median of 2:00.5 and p90 of 2:15. For p90, use the 18th shortest of 20 times. Linux gained five web cases in a week. Recheck after 30 more (around 2027-02-11 at that rate) or if the 20-head median passes 2:30.

Shard 60 finished last on 13 heads. In [52969708438](https://github.com/supabitapp/supaterm/actions/runs/52969708438), two worksheet timeouts took 68s alongside four other cases. The matrix now runs the two timeouts together, the scheduler alone and the remaining cases on 57 numbered shards. Each extra shard costs about 28s of setup plus 4s of server startup.

| Run                                                                                       | Last shard    | Allocation | Setup | Run (offset) | Cleanup + gate | Wall | Runner time |
| ----------------------------------------------------------------------------------------- | ------------- | ---------: | ----: | -----------: | -------------: | ---: | ----------: |
| [Parent](https://github.com/supabitapp/supaterm/actions/runs/52972429982)                 | 41            |        10s |   24s |   98s (+34s) |        3s + 6s | 2:21 |       82:08 |
| [New shards and waits](https://github.com/supabitapp/supaterm/actions/runs/52974523993)   | Sheets and 38 |         4s |   27s |   83s (+31s) |        2s + 5s | 2:01 |       79:28 |
| [Repeat](https://github.com/supabitapp/supaterm/actions/runs/52974847510)                 | 51            |        72s |   24s |   35s (+96s) |        1s + 5s | 2:17 |       75:18 |
| [Parallel history setup](https://github.com/supabitapp/supaterm/actions/runs/52975310455) | Sheets        |         3s |   29s |   82s (+32s) |        2s + 5s | 2:01 |       79:34 |

The branch runs measured Web Scenarios alone. Each ran the parent's 378 files exactly once. The median was 2:01 against a projection of 2:02 to 2:07. On the slower repeat, shard 51 queued for 68s after GitHub created the job.

- The CLI checked for pending input every 15s. Waiting for request events cut the 11 approval and question cases from 302s combined to 152–154s.
- Starting four independent threads at a time cut history setup and assertions from 24.7–26.2s to 14.8s. Shard 38 finished 6s before the worksheets on the final run. The two real worksheet timeouts and the scheduler tick now set the pace.

Before adding runners, compare per-file times in `Run web scenarios` with setup and check for Rust cache misses. Verify [test discovery](../../scripts/lib/changed-packages.ts) for new packages. Split a package out of Test only when it repeatedly delays the final check.

- If Check starts finishing last on PRs, profile the server tests. In [52969708370](https://github.com/supabitapp/supaterm/actions/runs/52969708370), Changes took 12s, Test Server 1 took 112s (84s testing) and Check took 4s, with 7s for scheduling. Vitest spent 98% of its time in tests.
- Measure pushes to main separately. The 13 runs with separate architecture jobs among the last 20 successful CI pushes had a median of 4:17 and p90 of 4:21. In [52970087627](https://github.com/supabitapp/supaterm/actions/runs/52970087627), the arm64-v8a rebuild and comparison alone took 225s. Revisit it if main becomes the priority.

## Desktop artifacts

Unsigned local builds write to `release/`:

```sh
vp run dist:desktop:dmg
vp run dist:desktop:linux
vp run dist:desktop:win
# Linux ARM64: vp run dist:desktop:artifact --platform linux --target AppImage --arch arm64
```

Run `vp run dist:desktop:artifact --help` for `--arch`, `--signed`, `--keep-stage`, and `--without-codex-micro`.

### Linux AppImage prerequisites

Build on Linux (the browser-secret helper links against `libsecret`). Install C/C++ build tools, `libsecret`, `libusb` and `libudev` dev headers, `pkg-config`, ImageMagick, and Electron runtime libs (`gtk3`, `nss`, `alsa`, `gbm`):

```sh
# Ubuntu 24.04 / Debian 13 (on 22.04/Debian 12 use libgtk-3-0 and libasound2)
sudo apt-get install build-essential libsecret-1-dev libusb-1.0-0-dev libudev-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64 libgbm1

# Fedora
sudo dnf install gcc gcc-c++ make libsecret-devel libusb1-devel systemd-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm

# Arch
sudo pacman -S base-devel libsecret libusb systemd-libs pkgconf imagemagick gtk3 nss alsa-lib mesa
```

### macOS DMG prerequisites

Install Xcode 27 or newer and select Xcode with `xcode-select`. The full Xcode provides `actool`, which compiles the adaptive app icon. For cross-arch/universal builds:

```sh
mise exec -- rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Windows installer prerequisites

Install Python 3 and Visual Studio Build Tools (**Desktop development with C++**, Windows SDK, MSVC build tools, Spectre-mitigated libraries), then add the Rust target:

```powershell
mise exec -- rustup target add x86_64-pc-windows-msvc   # or aarch64-pc-windows-msvc
```

An ARM64 installer also needs LLVM `clang` on `PATH` (**C++ Clang tools for Windows** in the Visual Studio installer) for the transport helper's cryptography library.

WSL support also requires passing the Linux CLI archive via `--wsl-runtime`; see [release runbook](./03_release.md#windows-payload-topology-and-update-validation). For signing, see [release](./03_release.md).
