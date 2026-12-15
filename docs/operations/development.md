# Development

## First checkout

Install Mise on macOS or Linux:

```sh
curl https://mise.run | sh
```

On Windows:

```powershell
winget install jdx.mise
```

Then, from the repository root:

```sh
export PATH="$HOME/.local/bin:$PATH"
mise install
mise exec -- vp i
mise exec -- vp run dev
```

The commands below use bare `vp`; activate Mise in your shell, or prefix each
command with `mise exec --`.

Open the pairing URL printed by the dev runner. The bare origin does not authenticate
a new browser.

Prefer a container? See [Dev container](../internals/devcontainer.md) for VS Code and Codespaces setup.

## Choosing a dev process

Use `vp run dev` for server and web, or `vp run dev:desktop` for the Electron client.
`dev:server` and `dev:web` start those processes separately.
See the [mobile README](../../apps/mobile/README.md) for native builds and Metro.

macOS desktop development and iOS builds require full Xcode 27 or newer. Select its developer
directory with `DEVELOPER_DIR` or `xcode-select`; the Command Line Tools alone cannot compile the
layered app icon. Native CI builds select Xcode 27.1 on the `xcode-27` preview runner image,
preserving the iOS 27.1 SDK required for Duo support.

Flags go directly after the task name, for example `vp run dev --home-dir /tmp/supaterm-dev`.
Add `--browser` to open a browser automatically.

To stop a worktree's dev stack when its thread is marked Done, import the **Start Development**
action from `supaterm.json` in Settings > Projects > Actions and start it through the action menu
or its keybinding. Its `stopOnDone` option lets Supaterm stop the terminal and its child processes.
Running `vp run dev` through an agent's own shell tool does not attach it to this lifecycle.

### State and ports

Linked worktrees default to their own `.supaterm/userdata`, even when `SUPATERM_HOME` is set.
Any other checkout, including the main checkout and every plain `git clone`, uses
`SUPATERM_HOME` when it is set and otherwise `~/.supaterm/dev`, with default ports. Checkouts on
`~/.supaterm/dev` share one database, settings, and secrets, and only one of their servers can run
at a time. An explicit `--home-dir` wins in both cases. It and `SUPATERM_HOME` store state in
`<home>/userdata`.
A home of `~/.supaterm`, from either source, still selects `~/.supaterm/dev`, because `~/.supaterm/userdata` is
the live install.
Seeding targets only a worktree's own `.supaterm`, so a plain clone or a `--home-dir` outside the
worktree starts empty. To give a clone its own seeded state, run
`vp run migrate-dev-db --base-dir <clone>/.supaterm` and then `vp run dev --home-dir <clone>/.supaterm`.
The first start in any checkout also builds two native helpers with Cargo when their `target`
directories have no binary: the resource monitor (`native/resource-monitor`) and the transport
helper (`native/iroh`), which takes about a minute. Without Rust, dev starts with a warning for
each and runs without process telemetry and without the remote transport; install Rust and run
`vp run build:resource-monitor` and `vp run build:iroh`.
Never run a development server against the live `~/.supaterm/userdata`.
See [test data](../../AGENTS.md#test-data) for copying a consistent database snapshot.

Read ports from the `[dev-runner]` output. Worktrees derive stable preferences from their paths,
but occupied ports can shift them. `SUPATERM_PORT_OFFSET` or `SUPATERM_DEV_INSTANCE` can select a
different preference when needed.

### Measure history reads locally

Set `SUPATERM_DEBUG_HISTORY_READS=1` in the **server process** environment and restart that server. For a managed service, put the line in `service.env` under its Supaterm home. Only the exact value `1` enables the probe. Unset it and restart to stop. Existing files remain on disk.

Each minute and on clean shutdown, the server appends one aggregate to `debug/history-reads.ndjson` next to the database, with up to three numbered backups at 4 MiB per file. The probe has no upload path. It keeps source thread IDs in memory for a batched read-only lookup. It writes no IDs, titles, search terms, commands, tool names or content.

- `requests` counts calls by route. `open` counts accepted client open signals and skips receipt replays and plain read marks. Windows, snapshots, history and work pages can load automatically.
- `groups` counts rows by route, item kind, source thread (root, fork or subagent), item age and thread inactivity. Both ages use last update time. Inherited rows count against their source. Tasks delegated from a linked environment count as subagents. If the thread changed after the first read in a group, inactivity is unknown.
- `outputs` counts command and tool rows with output present on detail requests, completed command subscriptions and exports. Completed command subscriptions include guest reads and count the text returned. Results can be clipped. Keep exports separate. Agent rows count after response limits, task result lookups count internal reads, and handoffs count selected rows before delivery.
- Check `droppedRows`, `lostIntervals`, missing time ranges and unknown groups before using a low count. The probe limits each batch to 4,096 distinct counter keys. It cannot see local cache hits, prove a person read an output, or establish that deletion is safe.

### Replay provider

`vp run dev` registers `Replay (dev)`, a local ACP agent at
[dev-replay-agent.ts](../../apps/server/scripts/dev-replay-agent.ts). It plays recorded
ACP transcripts with simulated streaming, so the real adapter, orchestration, and UI run
without a paid model. Each scenario is a model, and each prompt plays the next recorded turn.
Bundled servers, including desktop dev, skip it because they have no agent script.
Dev servers add it back on start, so turn it off in Settings instead of removing it.
To add a scenario, point a `SCENARIOS` entry at a generic ACP replay fixture
(`registry_transcript.ndjson`) or a file in [dev-replay](../../apps/server/scripts/dev-replay).
The agent replays session updates, permission requests, and questions. It drops session setup
and vendor frames, so Grok and fx recordings lose their vendor-only behavior. A `supaterm/mcp_call`
request frame (`{ name, arguments }`) makes the agent call that Supaterm tool itself over its MCP
session, and `<var:name>` in any frame is filled from the JSON file at `SUPATERM_DEV_REPLAY_VARS`.

### Profiling dev startup

Run `vp run profile:startup` to capture the first 20 seconds of inherited Node processes under
`.supaterm/startup-profiles/<timestamp>`. Workers that execute the preload get separate profiles.
It starts the normal dev runner and accepts its flags.
Stop it with Ctrl+C after the capture. Set `SUPATERM_STARTUP_PROFILE_DIR` to choose another output
directory. Profiling adds overhead, so compare readiness with an ordinary `vp run dev` run.

Open a `.cpuprofile` in Chrome DevTools' Performance panel for sampled function stacks and source
lines. Each `.modules.json` is a Chrome trace containing timed module resolution, loading,
synchronous subprocess calls, and startup measures. Per-file records include importer URLs,
source loading, preparation, recursive dependency linking, and top-level evaluation. Preparation
uses synchronous loader boundaries; linking includes dependencies, and CommonJS evaluation can
include nested `require` calls. Some ESM/CommonJS interop reports a combined stage. `.process.json` records the process, Node version, and capture window.
The server's nested Effect and SQL spans remain in `.supaterm/userdata/logs/server.trace.ndjson`.

The preload temporarily adds module-body timing markers and uses one automatic debugger pause
to instrument the live Node loader. The launcher adds `--no-node-snapshot` to inherited
`NODE_OPTIONS` because Node 26's snapshotted loader cannot accept that breakpoint. Include the
same flag when using the preload directly. This disables Node's built-in startup snapshot,
can change compilation-cache hits, and adds overhead.
Treat per-file captures as diagnostic runs; use uninstrumented runs for baseline startup latency.
The first entry module can compile before loader instrumentation is installed.

A fresh process still uses filesystem, Node compilation, provider, and Vite dependency caches.
Measure a missing Vite dependency cache separately from a restart with an existing database.
Neither the Vite ready message nor the HTTP listener proves that a browser has rendered the app.

### Sharing and remote debugging

`vp run dev --share` publishes the web port over the machine's tailnet and prints a pairing URL
for that origin. Give the tester the complete URL, including its token. The dev runner removes
its mapping on exit.

Leave `VITE_HTTP_URL` and `VITE_WS_URL` unset. Vite proxies the backend through the browser's
origin so the same build works over localhost and remote connections.

Shared runs enable bundled dev to avoid a network round trip for each import level.
`SUPATERM_BUNDLED_DEV=0` opts out when debugging bundler differences. These traps matter
when changing this setup:

- The web entry must dynamically import the app so React refresh initializes before application
  chunks. Static imports can work on first load and fail after a route split.
- Bundled dev rebuilds Tailwind through watched files. Its ordinary Vite hot-update hook expects
  a server/module graph that Rolldown does not provide.
- The app and its routes are lazy chunks, built on first request. A plugin pre-bundles the
  startup chain when the server starts. Renaming or moving a startup route or the app entry
  silently drops it from that list.
- Bundled dev and `--built` hand Rolldown its own watcher, which skips Vite's default
  `node_modules` ignore. Those files are pnpm-store hardlinks, so another worktree's install or
  removal rebuilds every long-running server and leaks memory. Keep `node_modules` excluded.

The workarounds live in the [web entry](../../apps/web/src/bootstrap.ts),
[Tailwind plugin](../../apps/web/vite/tailwind.ts), and
[startup warmup](../../apps/web/vite/warmBundledDev.ts).

`vp run dev --share --built` skips the Vite dev server. It runs `vp build --watch` for the web
app, and the backend serves `apps/web/dist` on the same tailnet URL and pairing flow. Use it when
someone tests over a slow link or only needs to use the app: loads are production size, and the
first load does not wait for dev bundling. There is no HMR. After an edit, wait for the
`built in` line (about 6 s), then reload. Until the first build exists, the URL shows a page that
reloads by itself. The license manifest is not generated in this mode. `--built` requires
`--share` and the `dev` mode.

#### Reusable dev credential

Use this only on a hostname where you trust every service. Browsers send cookies to all ports
on that hostname. Any service you visit there can receive the reusable admin credential,
including services unrelated to Supaterm. If you run untrusted services on that hostname, keep
normal per-environment pairing instead.

To use one browser profile across web dev worktrees on the same hostname, generate one fixed
value once:

```sh
openssl rand -hex 32
```

Put that value in the main checkout's gitignored `.env`:

```dotenv
SUPATERM_DEV_AUTH_TOKEN=<the value generated above>
```

The `supaterm.json` Setup Worktree action links that file to each worktree's `.env`. The dev runner reads repository env files at startup. `.env.local` and inherited process
environment values override `.env`, so no per-worktree export is needed after setup.

For a manual worktree or launcher without that link, export the same fixed value instead:

```sh
export SUPATERM_DEV_AUTH_TOKEN="<the value generated above>"
```

Do not generate a new value at startup. Start or restart `vp run dev --share` after configuration,
then open its printed startup pairing URL once per browser profile on that hostname. Later web dev
servers on the same hostname accept the shared cookie across ports. The cookie expires after 30
days. Reload an old tab if its URL now serves a replacement environment.

The token and startup pairing URLs are reusable administrative secrets. Never put them in a
commit, pull request, or public output. Every server still seeds its own auth database record at
startup and keeps its own SQLite data, signing key, and revocation state. Desktop and non-dev
servers ignore the value. See [environment authentication](../internals/environment-auth.md#reusable-dev-credential)
for the security model.

## Icons

Web, desktop, Android, the marketing site, and the project icon picker draw icons from
`@supaterm/icons` (`packages/icons`). iOS and macOS native menus use SF Symbols. Surfaces outside
React (sprites, injected pages, canvas, rasterized assets) render the same glyphs with
`iconSvgElements` from `@supaterm/icons/nodes`. React components come from the official
[Phosphor package](https://github.com/phosphor-icons/react); generated SVG data serves the other
surfaces. Both are MIT licensed; see `packages/icons/LICENSE.md`.

To add an icon, map its app name to a Phosphor name without the `Icon` suffix in
`packages/icons/icons.json` (for example, `"Activity": "Heartbeat"`). To choose a weight or
mirror a glyph, use `{ "icon": "Star", "props": { "weight": "fill", "mirrored": false } }`. Then run:

```sh
vp run --filter @supaterm/icons sync
vp run --filter @supaterm/mobile sync:ui-icons
vp run --filter @supaterm/mobile sync:pierre-icons
```

The `project` list controls the project picker. Keep its app names stable because projects persist
those names. Commit the manifest with the regenerated `src/generated/` files.

## Checks

`vp run check:changed` checks formatting on changed files, lints and typechecks the affected
packages and their dependents, and runs test files beside the changes. It also runs `knip:check`
when code or a manifest changes, checks generated GraphQL operations, and checks i18n catalogs
when web, desktop, or mobile is affected. It checks the agent context budget when the server is
affected and React Compiler coverage for changed web and mobile files. It maps files to packages with
[changed-packages.ts](../../scripts/lib/changed-packages.ts) and compares against the merge base
with `origin/main`, or with a ref you pass. A changed `package.json` or a path the mapping does not
recognize affects every package. PR CI runs the full suites selected by that same mapping.
Lint, the desktop launch check and the built web boot check run on every PR. Pushes to `main`
run all CI jobs. If CI cannot read the diff, it runs all jobs as well.

The steps run side by side, as many at once as the machine allows: one per two cores and per 6 GiB
of available memory. The combined lint and type check reserves the full budget.
Pass `--concurrency <n>` or set `CHECK_CHANGED_CONCURRENCY` to change the limit (`1` runs the steps one by one). A step that runs past `--timeout <seconds>` or
`CHECK_CHANGED_TIMEOUT` (default 900) is killed with every process it started and reported as
`TIMEOUT`, not as a failing check. When the files are exactly those of the last passing run, it prints that
run's summary instead of running again. Any change to a file, the install, or a generated file runs
the checks again.

While you iterate, run single checks:

```sh
vp test run <files>
vp run check <paths>
```

In `apps/web`, a test that renders React or touches the DOM is named `*.browser.test.{ts,tsx}`
and runs in headless Chromium with the React Compiler on, like the app. There is no jsdom; other
`*.test.ts` files run in Node. Install the browser once with
`node apps/web/node_modules/playwright/cli.js install --only-shell chromium`.

`vp run check <paths>` uses the Effect build of Oxlint to check formatting, lint rules and
TypeScript diagnostics together. Plain `vp lint` and `vp check` cannot load the `effecttsgo`
plugin. Marketing keeps `astro check` for Astro files. The docs and infrastructure apps install
their dependencies separately, so `vp run lint:standalone` lints those apps without type information.

VS Code's TypeScript 7 extension starts the Effect checker through `.vscode/tsdk/tsgo`
(`js/ts.tsdk.path`). This launcher uses a POSIX shell, so open the workspace through WSL on Windows.

Use `vp run lint:mobile` for native mobile changes. CI owns the full suite; see
[ci.yml](../../.github/workflows/ci.yml) for its current jobs.
The [manual Windows lane](../../.github/workflows/windows-tests.yml) is available for focused
Windows investigation while that suite is not a required gate.

### Unused code

`vp run knip:check` checks unused files, dependencies, and runtime exports in every workspace. CI
enforces it.
Exported types and Effect schemas are allowed without consumers. The schema preprocessor
recognizes schema types, including aliases and schema classes; functions that create or decode
schemas remain checked. Canonical Effect service construction APIs stay exported with an explicit
`@public` annotation, which Knip recognizes. Completely unused files remain checked too.
Named exports in web UI component modules are kept as complete component sets. Knip ignores
unused exports in `apps/web/src/components/ui/*.tsx`, while still reporting an entire unused file.
Use `vp run knip --workspace apps/web` to audit one workspace with every issue type,
or `vp run knip:production --workspace apps/web` to find code kept alive only by tests.
Review callers before deleting code; production mode can also report development scripts and test
fixtures.
Runtime-discovered entrypoints and dependency exceptions belong in [knip.jsonc](../../knip.jsonc).

## Desktop artifacts

Local artifact builds are unsigned by default and write to `release/`:

```sh
vp run dist:desktop:dmg
vp run dist:desktop:linux
vp run dist:desktop:win
```

`dist:desktop:linux` targets x64. For a native Linux ARM64 build, run:

```sh
vp run dist:desktop:artifact --platform linux --target AppImage --arch arm64
```

DMGs default to the host architecture. Use `--arch` to choose another target and `--keep-stage`
to retain packaging files for inspection. `--without-codex-micro` leaves out the Codex Micro
keyboard and its native HID library; the app then hides that settings section. Run `vp run dist:desktop:artifact --help` for other
options.

### Prepared server bytecode

Native macOS and Windows desktop artifact builds, and native Linux x64 and ARM64 builds, generate
server bytecode with the packaged Electron executable, after ASAR creation and before signing.
Generation imports the CLI and server module declarations without launching server services;
worker-only modules compile normally. AppImage backends use temporary links for each mount and
remove them on normal exit. Later launches reclaim abandoned cache directories whose links point to
gone mounts; AppImage main-process caching stays disabled. Cross-platform and cross-architecture builds skip
generation explicitly. CLI, SEA and WSL runtimes keep their existing behavior.

Electron's Node 24 cache has no read-only option and includes the producer UID in its directory
name. The backend links individual prepared files into its writable cache with keys for the
installed module paths. Node replaces files atomically, so regeneration cannot write through those
links into signed resources. Windows uses hard links and falls back to normal caching when volumes
differ or resource permissions prevent linking. Protected installations therefore may not reuse
prepared bytecode. No cache bytes are copied during startup.

The key calculation follows Node's internal portable ESM format. Generation checks that the
packaged engine produced the expected CLI and server entries and fails the build if that format changes.
The manifest also checks Electron, Node, OS, architecture and V8's flags-sensitive version tag.
Missing or rejected entries compile from the shipped JavaScript. Prepared backends skip the
explicit startup flush; Node can persist missing entries on normal exit. The writable fallback
keeps the explicit flush needed when Windows force-kills the backend.

### Linux AppImage prerequisites

Build on Linux because the browser-secret helper links against the host's libsecret. Install
Rust, C/C++ build tools, libsecret, libusb, and libudev development headers, pkg-config, and
ImageMagick. Bytecode preparation also runs packaged Electron and requires GTK, NSS, ALSA, and GBM
runtime libraries.
The packaged ELF compatibility check uses binutils’ `readelf`, included by the C/C++ toolchain.

Ubuntu 24.04 and Debian 13:

```sh
sudo apt-get update
sudo apt-get install cargo rustc build-essential libsecret-1-dev libusb-1.0-0-dev libudev-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64 libgbm1
```

On Ubuntu 22.04 and Debian 12, use `libgtk-3-0` and `libasound2` instead of the `t64` packages.

Fedora:

```sh
sudo dnf install rust cargo gcc gcc-c++ make libsecret-devel libusb1-devel systemd-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm
```

Arch Linux:

```sh
sudo pacman -S rust base-devel libsecret libusb systemd-libs pkgconf imagemagick gtk3 nss alsa-lib mesa
```

The C toolchain, pkg-config, and libsecret headers are also needed for Linux desktop development.

### macOS DMG prerequisites

Install Xcode 27 or newer and Rust. Select Xcode's developer directory with `xcode-select`.
The full Xcode installation provides `actool`, which compiles the adaptive macOS app icon for
release bundles and the local desktop launcher.
For a cross-architecture or universal build, add the requested Rust targets:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Windows installer prerequisites

Install Rust, Python 3, and Visual Studio Build Tools with **Desktop development with C++**.
Include the Windows SDK and the MSVC build tools and Spectre-mitigated libraries for the target
architecture. Add its Rust target:

```powershell
rustup target add x86_64-pc-windows-msvc
# For an ARM64 installer:
rustup target add aarch64-pc-windows-msvc
```

An ARM64 installer also needs LLVM `clang` on `PATH`: the transport helper's cryptography
library compiles its ARM64 sources with clang, not MSVC. The Visual Studio installer offers it as
**C++ Clang tools for Windows**.

NSIS is downloaded by electron-builder. WSL support additionally needs the Linux CLI archive
passed as `--wsl-runtime`; see the
[release runbook](./release.md#windows-payload-topology-and-update-validation).

### Signing

Add `--signed` after configuring the platform credentials in the
[release runbook](./release.md).
