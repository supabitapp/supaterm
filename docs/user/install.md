# Install Supaterm

Supaterm runs coding agents on your computer (or server) and lets you control them from the desktop, web, or mobile app. Install Supaterm on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Supaterm first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `supaterm` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://supaterm.com/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://supaterm.com/install.ps1 | iex
```

The installer tells you if `~/.local/bin` is not on your `PATH` yet, and stops rather than replace a `supaterm` command it did not create. Set `SUPATERM_CHANNEL=nightly` for nightly builds or `SUPATERM_VERSION=<version>` to pin a version. On macOS and Linux, if the desktop app already set up a newer `supaterm`, the script keeps it unless you set one of these. To try Supaterm without installing, run `npx supaterm@latest` with Node.js 24.24 or later in the 24.x series, or Node.js 26.15 or newer.

| Task                          | Command                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------- |
| Start server and open web app | `supaterm` (or `supaterm ./my-project`)                                       |
| Start server without browser  | `supaterm serve`                                                              |
| Pair another device           | `supaterm pair` ([Remote access](./remote-access.md))                         |
| Set up remote access          | `supaterm up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `supaterm service install` ([Background service](./background-service.md))    |
| Update                        | `supaterm update`                                                             |
| Reclaim database space        | `supaterm doctor` ([Details](./background-service.md#reclaim-database-space)) |
| List server settings          | `supaterm settings list`                                                      |
| Uninstall                     | `supaterm uninstall`                                                          |

If `supaterm` reports a server is already running, connect with `supaterm pair` or pass a separate `--base-dir`. Run `supaterm --help` for all commands.

### Tab completion

Set this up once to complete commands and flags with Tab. Open a new terminal when you're done. After you update Supaterm, run the `supaterm --completions` line again to pick up new commands.

**zsh** (the macOS default)

```bash
mkdir -p ~/.zsh/completions
supaterm --completions zsh > ~/.zsh/completions/_supaterm
```

Then add this near the top of `~/.zshrc`. Leave out the second line if the file already runs `compinit` or loads a framework such as Oh My Zsh.

```bash
fpath=(~/.zsh/completions $fpath)
autoload -Uz compinit && compinit
```

**bash** (needs [bash-completion](https://github.com/scop/bash-completion) 2, which is `bash-completion@2` in Homebrew)

```bash
mkdir -p ~/.local/share/bash-completion/completions
supaterm --completions bash > ~/.local/share/bash-completion/completions/supaterm
```

**fish**

```bash
mkdir -p ~/.config/fish/completions
supaterm --completions fish > ~/.config/fish/completions/supaterm.fish
```

If you set `XDG_DATA_HOME` (bash) or `XDG_CONFIG_HOME` (fish), use that folder instead of `~/.local/share` or `~/.config`.

For PowerShell, run `supaterm --completions powershell` and follow the steps at the top of its output.

### Intel Macs

There is no standalone `supaterm` command for Intel Macs. Use the Intel build of the desktop app, or build a server from source with the [development runbook](https://github.com/supabitapp/supaterm/blob/main/docs/operations/00_development.md#first-checkout) tools:

```bash
git clone https://github.com/supabitapp/supaterm
cd supaterm
mise install && mise exec -- vp i && mise exec -- vp run build:desktop
mise exec -- node apps/server/dist/bin.mjs
```

## Desktop app

Download the desktop app from [supaterm.com/download](https://supaterm.com/download) or [GitHub Releases](https://github.com/supabitapp/supaterm/releases).

- **macOS**: Download the `.dmg` for your Mac's chip (Apple Silicon or Intel), open it, and drag Supaterm into Applications. Homebrew also works: `brew install supaterm`.
- **Windows**: Run the `.exe` installer.
- **Linux**: On Ubuntu or Debian, install the `.deb` package. Elsewhere, make the AppImage executable and run it directly (x86_64 and ARM64). Both update from inside the app, and the `.deb` asks for your password when it installs an update. An extracted AppImage cannot update itself: point your shortcut to the original AppImage, or install the `.deb` and use its launcher.

### The `supaterm` command

The desktop app bundles `supaterm` and sets it up on first launch, keeping any `supaterm` from a separate installation. Manage it anytime under **Settings → About → supaterm command**, and use **Add to PATH** if your shell can't find it, then open a new terminal.

- **Open a folder in the running desktop app**: Run `supaterm app` (or `supaterm app ../my-project`) from a terminal on the same machine, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access → Network & server** to run agents and projects inside WSL (install provider CLIs inside that distro). Supaterm manages its server runtime inside WSL. The first launch after an app update can take longer. With **WSL only** on, the `supaterm` command installs in that distro and uses the same server and data as the desktop app.

## Mobile app

Install from the [App Store](https://apps.apple.com/app/supaterm/id6823077549) or [Google Play](https://play.google.com/store/apps/details?id=com.supaterm.mobile). To try iOS builds before they reach the store, [join the TestFlight beta](https://testflight.apple.com/join/9YcaJjua); its link and QR code are also in **Settings → About → Mobile app**. The mobile app connects to a server on another machine via [remote access](./remote-access.md). On first launch, tap **Pair a computer** to scan a pairing QR code or enter its four words.

If the mobile app crashes on launch, open **Settings → Diagnostics** on the next successful launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Supaterm can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Cursor**         | Install [Cursor CLI](https://cursor.com/cli) and run `agent login`.                                                                     | [Cursor](./cursor.md)                     |
| **Grok**           | Install [Grok Build CLI](https://x.ai/cli) and run `grok login`.                                                                        | [Grok](./providers-grok.md)               |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the Copilot CLI with `npm install -g @github/copilot`, then enable it and sign in under **Settings → Providers**.               | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the server's `PATH` (common with version managers), set **Command** in the provider's settings. Cursor's executable is `cursor-agent`, although it signs in with `agent login`.
- **Updates**: Select an outdated provider and click **Update**. It runs the installer that owns the CLI (Homebrew, mise `latest`, npm, pnpm, Yarn, Bun, Volta, or Vite+) or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs yourself.
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret environment variables as sensitive).

### Provider check timeouts

If a working CLI times out during Supaterm's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or a systemd override or `service.env`) and restart:

```bash
SUPATERM_CODEX_PROBE_TIMEOUT_MS=60000 SUPATERM_CLAUDE_PROBE_TIMEOUT_MS=60000 supaterm serve
```

| Provider     | Environment variable                     |
| ------------ | ---------------------------------------- |
| Codex        | `SUPATERM_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `SUPATERM_CLAUDE_PROBE_TIMEOUT_MS`       |
| Cursor       | `SUPATERM_CURSOR_PROBE_TIMEOUT_MS`       |
| Grok         | `SUPATERM_GROK_PROBE_TIMEOUT_MS`         |
| Antigravity  | `SUPATERM_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `SUPATERM_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `SUPATERM_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `SUPATERM_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `SUPATERM_MUSE_PROBE_TIMEOUT_MS`         |
| Copilot      | `SUPATERM_COPILOT_PROBE_TIMEOUT_MS`      |
| OpenCode     | `SUPATERM_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `SUPATERM_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

Values only extend the default deadlines, up to 2147483647; invalid values keep the defaults.

## Next steps

- [FAQ](./faq.md): common questions about cost, privacy, and setup.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Supaterm](./updating.md): keep apps, servers, and providers up to date.
