# Development

## First checkout

Install [Mise](https://mise.jdx.dev/). It provides the pinned Node, pnpm and `vp` from `mise.toml`:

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
- Pass flags directly after the task name (e.g. `vp run dev --home-dir /tmp/supaterm-dev`, `--browser`).
- **State:** Linked worktrees default to `<worktree>/.supaterm/userdata`, even when `SUPATERM_HOME` is set, so a worktree cannot land on shared state by accident. An explicit `--home-dir` wins. Plain clones and the main checkout use `SUPATERM_HOME` when set and otherwise `~/.supaterm/dev`. Checkouts on `~/.supaterm/dev` share one database, settings and secrets, and only one of their servers can run at a time. `--home-dir` and `SUPATERM_HOME` store state in `<home>/userdata`, except that a home of `~/.supaterm` still selects `~/.supaterm/dev`. Never point a dev server at the live `~/.supaterm/userdata`.
- **Seeding:** The first start in a worktree seeds its empty database from a read-only snapshot of `~/.supaterm/userdata/statev2.sqlite` when the source is at most 500 MiB. A larger source warns and dev starts with an empty database. `--no-seed` or `SUPATERM_DEV_SEED=0` skips seeding. To refresh, stop the dev server and run `vp run migrate-dev-db`; it also accepts larger sources, using substantial disk space before pruning. It keeps recent projects and their stopped threads (raise `--projects` and `--threads-per-project` for more) and drops scheduled tasks, pending work and auth sessions, so the dev server never resumes the live install's work. Seeding targets only a worktree's own `.supaterm`, so a plain clone or a `--home-dir` outside the worktree starts empty. To isolate a clone, run `vp run migrate-dev-db --base-dir <clone>/.supaterm`, then `vp run dev --home-dir <clone>/.supaterm`. Copy `secrets` or `settings.json` in only when the flow under test needs them, and never symlink live state.
- **Ports:** Worktrees derive stable ports from their path, but occupied ports shift them, so read the real ones from the `[dev-runner]` line. `SUPATERM_PORT_OFFSET` or `SUPATERM_DEV_INSTANCE` selects another offset.
- **Native helpers:** First start builds `native/resource-monitor` and the `native/iroh` transport helper with Cargo when missing. Without Rust, dev starts without process telemetry and without the remote transport; install Rust and run `vp run build:resource-monitor` and `vp run build:iroh`.
- **Blood modules:** `native/blood` compiles to WebAssembly that is committed, so only changing it needs the toolchain. `vp run line-diff:build` rebuilds the diff module with the compiler, Clang and linker pinned in `native/blood/mise.toml`; `--check` fails when the committed module is stale. The same sources give different bytes under another Clang, so never build with the system one.
- **Resource limits:** On Linux the dev runner stops itself when its process tree uses more than `--memory-limit-gb` of RAM plus swap. Outside `dev:desktop` and Windows, it also stops after 30 minutes with no client connected (`--idle-stop-minutes`). `0` turns either off.
- **Sharing:** `vp run dev --share` publishes the web port over the machine's tailnet and prints a `pairingUrl:` line. Give that full URL to an unpaired browser; a browser holding the [reusable dev credential](#reusable-dev-credential) cookie can use the bare origin. If the one-time token was consumed, mint another with `node apps/server/src/bin.ts pair --no-relay`, which carries the same default scopes as the startup URL. Outside a linked worktree, pass `--base-dir` with the dev server's home: without it, pair looks in `~/.supaterm/userdata` first and pairs the live install if it is running. The runner removes its tailnet mapping on exit. Add `--built` to serve `apps/web/dist` via `vp build --watch` (no HMR, faster over slow links). Never set `VITE_HTTP_URL` or `VITE_WS_URL` in dev: Vite proxies `/api` and `/ws` single-origin.
- **Startup profiling:** `vp run profile:startup` captures the first 20 s of Node processes under `.supaterm/startup-profiles/<timestamp>`.

### Measure history reads locally

Set `SUPATERM_DEBUG_HISTORY_READS=1` in the **server process** environment and restart that server. For a managed service, put the line in `service.env` under its Supaterm home. Only the exact value `1` enables the probe. Unset it and restart to stop. Existing files remain on disk.

Each minute and on clean shutdown, the server appends one aggregate to `debug/history-reads.ndjson` next to the database, with up to three numbered backups at 4 MiB per file. The probe has no upload path. It keeps source thread IDs in memory for a batched read-only lookup. It writes no IDs, titles, search terms, commands, tool names or content.

- `requests` counts calls by route. `open` counts accepted client open signals and skips receipt replays and plain read marks. Windows, snapshots, history and work pages can load automatically.
- `groups` counts rows by route, item kind, source thread (root, fork or subagent), item age and thread inactivity. Both ages use last update time. Inherited rows count against their source. Tasks delegated from a linked environment count as subagents. If the thread changed after the first read in a group, inactivity is unknown.
- `outputs` counts command and tool rows with output present on detail requests, completed command subscriptions and exports. Completed command subscriptions count the text returned. Results can be clipped. Keep exports separate. Agent rows count after response limits, task result lookups count internal reads, and handoffs count selected rows before delivery.
- Check `droppedRows`, `lostIntervals`, missing time ranges and unknown groups before using a low count. The probe limits each batch to 4,096 distinct counter keys. It cannot see local cache hits, prove a person read an output, or establish that deletion is safe.

### Share links

`vp run --filter @supaterm/web build:share` builds the static share site into `apps/web/dist-share`. It needs the `wasm32-unknown-unknown` Rust target, `wasm-bindgen` at the version `native/iroh-guest/Cargo.toml` pins, and an LLVM `clang` and `llvm-ar` (Apple's toolchain has no `llvm-ar`; set `AR_wasm32_unknown_unknown`). Serve that folder with a fallback to `index.html`, and start dev with `SUPATERM_SHARE_SITE_URL=<its origin>` so new links open it. Dev links use the production relays and lookup service.

### Replay provider

`vp run dev` registers `Replay (dev)` ([dev-replay-agent.ts](../../apps/server/scripts/dev-replay-agent.ts)), a local ACP agent that streams recorded transcripts without calling a paid model. Add scenarios under `SCENARIOS` pointing at a generic ACP fixture (`registry_transcript.ndjson`) or a file in `apps/server/scripts/dev-replay`.

A `supaterm/mcp_call` request frame (`{ name, arguments }`) makes the agent call that Supaterm tool itself over its MCP session, and `<var:name>` in any frame is filled from the JSON file at `SUPATERM_DEV_REPLAY_VARS`.

Subagents and background shells only exist on ACP v2. To see them, add another local ACP agent in Settings → Providers with command `node` and arguments `apps/server/scripts/dev-replay-agent.ts --acp-v2` (absolute path), then pick its `Subagents` or `Background shell` model.

### Reusable dev credential

Only use this on a hostname where you trust every service (browsers share cookies across ports on the same hostname). Generate one secret once and put it in the main checkout's gitignored `.env` (which the `supaterm.json` Setup Worktree action links into worktrees). A checkout without that link can export the same value instead:

```sh
openssl rand -hex 32
# Add to .env: SUPATERM_DEV_AUTH_TOKEN=<value>
```

Restart `vp run dev --share` and open its printed pairing URL once per browser profile. Never commit or publish the token or startup URLs. Desktop and non-dev servers ignore it; see [environment auth](../internals/04_environment-auth.md#reusable-dev-credential).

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

Build on Linux (the browser-secret helper links against `libsecret`). Install Rust, C/C++ build tools, `libsecret`, `libusb` and `libudev` dev headers, `pkg-config`, ImageMagick, and Electron runtime libs (`gtk3`, `nss`, `alsa`, `gbm`):

```sh
# Ubuntu 24.04 / Debian 13 (on 22.04/Debian 12 use libgtk-3-0 and libasound2)
sudo apt-get install cargo rustc build-essential libsecret-1-dev libusb-1.0-0-dev libudev-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64 libgbm1

# Fedora
sudo dnf install rust cargo gcc gcc-c++ make libsecret-devel libusb1-devel systemd-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm

# Arch
sudo pacman -S rust base-devel libsecret libusb systemd-libs pkgconf imagemagick gtk3 nss alsa-lib mesa
```

### macOS DMG prerequisites

Install Xcode 27 or newer and Rust, and select Xcode with `xcode-select`. The full Xcode provides `actool`, which compiles the adaptive app icon. For cross-arch/universal builds:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Windows installer prerequisites

Install Rust, Python 3, and Visual Studio Build Tools (**Desktop development with C++**, Windows SDK, MSVC build tools, Spectre-mitigated libraries), then add the Rust target:

```powershell
rustup target add x86_64-pc-windows-msvc   # or aarch64-pc-windows-msvc
```

An ARM64 installer also needs LLVM `clang` on `PATH` (**C++ Clang tools for Windows** in the Visual Studio installer) for the transport helper's cryptography library.

WSL support also requires passing the Linux CLI archive via `--wsl-runtime`; see [release runbook](./03_release.md#windows-payload-topology-and-update-validation). For signing, see [release](./03_release.md).
