# Install Supaterm

Supaterm runs coding agents on your computer and lets you control them from its
desktop, web, or mobile app. Set up the machine where the agents will work first.

## Requirements

You need an installed, authenticated provider before starting a thread. You can
launch Supaterm and configure providers afterwards.

## From source

Use Node.js 24 and the Mise-managed project tools. Get the source from
[supabitapp/supaterm](https://github.com/supabitapp/supaterm), install Mise using the
[development runbook](https://github.com/supabitapp/supaterm/blob/main/docs/operations/development.md#first-checkout),
and run these commands from the repository root:

```bash
export PATH="$HOME/.local/bin:$PATH"
mise install
mise exec -- vp i
mise exec -- vp run dev
```

Open the pairing URL printed by the dev runner to connect the web app.
See [development](https://github.com/supabitapp/supaterm/blob/main/docs/operations/development.md) for desktop and mobile builds.

On Windows, in PowerShell, install the packaged command line with:

```powershell
irm https://supaterm.com/install.ps1 | iex
```

This installs the `supaterm` command to `~/.local/bin`. If that folder is not on your
`PATH` yet, the installer says so and, for zsh, bash on Linux, and fish, prints
a command to add it. On Windows, `supaterm` works in the same PowerShell window right
away; add the folder to your `PATH` for new windows. If a `supaterm` that the
installer or the desktop app did not create is already there, it leaves that
one alone and stops. Set `SUPATERM_CHANNEL=nightly` to install the nightly train, or
`SUPATERM_VERSION` to pin an exact version.

### Intel Macs

The pre-commit hook tool is not available for Intel macOS. Install the project tools and run the
server without installing hooks:

```bash
export PATH="$HOME/.local/bin:$PATH"
mise install
mise exec -- vp i
mise exec -- vp run dev
```

## Command line

If you have a packaged `supaterm` executable installed, these commands are available:

| Task                                  | Command                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| Start the server and open the web app | `supaterm`                                                                    |
| Start the server without a browser    | `supaterm serve`                                                              |
| Keep it running in the background     | `supaterm service install` ([details](./background-service.md))               |
| Move to the newest release            | `supaterm update`                                                             |
| Reclaim database space                | `supaterm doctor` ([details](./background-service.md#reclaim-database-space)) |
| Remove it again                       | `supaterm uninstall`                                                          |
| List supported server settings        | `supaterm settings list`                                                      |

Run `supaterm --help` for the full reference.

To try Supaterm without installing it, run `npx supaterm@latest` (needs Node.js
for `npx`). It offers to install the `supaterm` command first. If you say no, it
asks again at the next minor release, and `npx supaterm install` installs it
later. `npx supaterm` always runs the version npm picked, even when a `supaterm`
is installed.

## Desktop app

Build the desktop client from this repository. Distribution artifacts belong to
Supaterm's [GitHub Releases](https://github.com/supabitapp/supaterm/releases).

On macOS, download the installer from [supaterm.com/download](https://supaterm.com/download),
open it, and double-click **Install Supaterm**. It downloads the latest stable release for your
Mac's chip, installs it in Applications, and opens it. If your account cannot write to
Applications, it installs in the Applications folder in your home folder instead. If Supaterm is
already open, the installer asks you to quit it first. To install with Homebrew instead, run
`brew install supaterm`. Nightly builds and the full disk images for Apple Silicon and Intel are on
the releases page.

### The `supaterm` command

The desktop app installs its bundled `supaterm` command on startup when possible.
It preserves an existing `supaterm` command from a separate installation. On macOS
and Linux it creates a link in a writable command folder; on Windows it adds the
app's command folder to your `PATH`. Open a new terminal afterwards. If the command
folder is not on your `PATH`, **Add to PATH** on the Welcome page or in **Settings →
About** adds one line to your shell's startup file.

**Settings → About → supaterm command** lets you retry installation or
remove the command. **Remove** also disables automatic installation until you
choose **Install** again. The bundled command follows desktop app updates.

### Windows Subsystem for Linux

Choose a WSL distro in **Settings → Sharing & access** to run agents and projects
there. Install the provider CLIs inside that distro. Supaterm installs its own
server runtime there automatically; the first launch after an app update can
take longer.

### Open a project from a terminal

With the desktop app already running on the same machine:

```bash
supaterm app
```

This opens a new thread for the current directory, adding the project if needed.
Pass a path, such as `supaterm app ../my-project`, to open another directory. It requires
the desktop app, so a standalone server or an SSH session is not enough. If the
command cannot reach the app, start or update the desktop app and try again.

### Drop a folder on the sidebar

Drag one or more folders from Finder, Explorer, or your file manager onto the
sidebar. Each one opens as a project on this computer, the same as `supaterm app`.
Files dropped on a thread still attach to that thread. Browsers do not share
folder paths, so in the web app use **Add project** instead.

## Mobile app

Get Supaterm from the [App Store](https://apps.apple.com/app/supaterm/id6823077549) on iPhone
and iPad, or from [Google Play](https://play.google.com/store/apps/details?id=com.supaterm.mobile)
on Android. To try builds before they reach the stores,
[join the beta on TestFlight](https://testflight.apple.com/join/VUJkRPwq); the link and a QR code
are also in **Settings → About → Mobile app** on web and desktop. The phone connects to a server on another machine. Follow
[remote access](./remote-access.md) to pair it with a pairing URL or QR code.

If the app crashes during launch, open Settings → Diagnostics on the next launch
that succeeds. It lists startup crashes from the last 7 days with the error and
component stack that store crash reports leave out. Copy the report and paste it
into a GitHub issue. Error messages can quote values from the app, so read it over
before sharing.

## Providers

Open **Settings → Providers** in the web or desktop app, select the environment,
and enable the provider you want. Installation, login, and configuration belong
to that environment's machine, even when you connect from a phone or another
computer.

| Provider            | Install and authenticate                                                                                                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex               | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`. You can also [connect a ChatGPT account](./providers-codex.md#connect-a-chatgpt-account). |
| Claude              | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`.                                                                                    |
| Cursor              | Install [Cursor CLI](https://cursor.com/cli), then run `agent login`.                                                                                                                                                      |
| Grok Build          | Install [Grok Build CLI](https://x.ai/cli), then run `grok login`.                                                                                                                                                         |
| Kiro                | Install [Kiro CLI](https://kiro.dev/docs/cli/), then run `kiro-cli login`.                                                                                                                                                 |
| OpenCode            | Install [OpenCode](https://opencode.ai) 2 with `npm install -g @opencode/cli`, then run `opencode auth login`.                                                                                                             |
| Antigravity         | **Set up** on the Welcome page installs Google's CLI, or Supaterm's managed runtime, and signs in with Google.                                                                                                             |
| Pi                  | Install [Pi](./providers-pi.md#set-up-pi) with Node.js 22.19 or newer, then run `pi` and `/login`.                                                                                                                         |
| Muse Code           | Install [Muse Code](https://dev.meta.ai/docs/muse-code) on the server, run `muse login`, then enable it in Settings → Providers.                                                                                           |
| fx                  | Install [fx](https://fx.sh) with `curl -fsSL https://fx.sh/setup.sh \| bash`, then run `fx login`.                                                                                                                         |
| ACP Registry agents | Add GitHub Copilot and other [ACP agents](./providers-acp.md#add-an-agent) from **Settings → Providers → Add provider → Show more**.                                                                                       |

Provider CLIs must be on the server's `PATH`. If Supaterm cannot find one, set its
**Binary path** in provider settings, especially when using a version manager.
Cursor's executable is `cursor-agent`, although its login command is
`agent login`. Codex connected through ChatGPT and Antigravity can use their
managed runtimes without a `PATH` entry.

Supaterm warns when a provider version has known compatibility problems with your
release. Check **Settings → Providers** on that environment for the recommended
version or range. When its package manager supports installing a specific version,
you can install the recommendation there. Otherwise use the provider's installer
on the environment's machine. An unlisted version is unverified.

When a provider CLI is behind its latest release, its provider card shows the
available version. **Update now** runs the installer that owns the CLI
(Homebrew, mise, or a global npm, pnpm, Yarn, Bun, Volta, or Vite+ install), or
the CLI's own update command when Supaterm cannot tell. Claude, Codex, and
OpenCode installs Supaterm cannot identify stay manual: update them through the
installer you used. Supaterm runs `mise upgrade`
only for a tool your mise config requests as `latest` when the provider's binary
path is a mise shim or under the tool's `installs/<tool>/latest` link; update a
pinned version, or a path into one version's directory, through mise yourself.
Update a CLI installed with Nix through Nix.
Cursor and Antigravity update with Supaterm. Homebrew and Chocolatey installs
compare against the version their package manager offers, which can trail the
npm release; update Claude installed with Chocolatey through Chocolatey.

The managed runtimes for Antigravity and for Codex connected through ChatGPT
first install the release Supaterm tested. When Supaterm finds a newer compatible
release, their setup in **Settings → Providers** offers an update.

Add another provider instance for a separate account or configuration. Each
instance can have its own environment variables, such as API keys or a custom
base URL. Mark secret values as sensitive; after saving, Supaterm does not display
their original values.

For provider-specific setup and accounts, see [Codex](./providers-codex.md),
[Claude](./providers-claude.md), [OpenCode](./providers-opencode.md),
[Antigravity](./providers-antigravity.md), [Kiro](./providers-kiro.md),
[Pi](./providers-pi.md), [Muse Code](./providers-muse.md), [fx](./providers-fx.md), and
[ACP Registry agents](./providers-acp.md).

### Provider check timeouts

If a provider works in its CLI but Supaterm reports a timeout while checking it,
allow more time in the Supaterm server's environment. For example, give Codex and
Claude readiness checks 60 seconds:

```bash
SUPATERM_CODEX_PROBE_TIMEOUT_MS=60000 SUPATERM_CLAUDE_PROBE_TIMEOUT_MS=60000 supaterm serve
```

For a remote environment, set these on the machine running the Supaterm server.
Keep them in your launcher or service configuration to retain them across
updates, then restart the server. For systemd, add
`Environment=SUPATERM_CODEX_PROBE_TIMEOUT_MS=60000` under `[Service]` in a service
override, reload systemd, and restart the service. Provider instances can also
set their own overrides in Settings → Providers.

Each variable extends that provider's readiness-probe deadlines; a phase whose
default is already longer keeps its default. Providers with several phases can
take longer than one deadline in total. Values must be whole milliseconds no
greater than 2147483647; unset or invalid values keep the defaults.

| Provider            | Environment variable                     |
| ------------------- | ---------------------------------------- |
| Codex               | `SUPATERM_CODEX_PROBE_TIMEOUT_MS`        |
| Claude              | `SUPATERM_CLAUDE_PROBE_TIMEOUT_MS`       |
| Cursor              | `SUPATERM_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity         | `SUPATERM_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Grok                | `SUPATERM_GROK_PROBE_TIMEOUT_MS`         |
| Kiro                | `SUPATERM_KIRO_PROBE_TIMEOUT_MS`         |
| fx                  | `SUPATERM_FX_PROBE_TIMEOUT_MS`           |
| Pi                  | `SUPATERM_PI_PROBE_TIMEOUT_MS`           |
| Muse Code           | `SUPATERM_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode            | `SUPATERM_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry agents | `SUPATERM_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

Longer deadlines also take longer to report a stalled check. These overrides
cover readiness and discovery, including OpenCode server startup. Usage and
config enrichment retain their own shorter limits. Turn execution, package
installation, update checks, and shutdown limits keep their existing behavior.

## Next steps

- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): choose when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Running in the background](./background-service.md): keep a host available.
- [Updating Supaterm](./updating.md): update the app and connected servers.
- [Managed policy](./managed-policy.md): configure Supaterm for everyone on a machine.
