# FAQ

Short answers to common questions about what Supaterm is, what it costs, where your code goes, and how to fix common setup problems.

## Is Supaterm a harness?

No. A harness turns a model into an agent with tools, an execution loop, and results. Supaterm drives the harnesses you already have through one fast interface, and it does not work without at least one installed agent.

Bring your own: Codex, Claude Code, Cursor, Grok, OpenCode, Antigravity, Kiro, Pi, Muse Code, fx, [GitHub Copilot](./providers-copilot.md), or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use Supaterm instead of a single agent's own app?

- **Bring your own subscription**: Use every agent you already have installed in one place, and switch providers or models mid-thread.
- **Remote-first**: Run Supaterm on any machine and drive it from anywhere over the Encrypted Relay, your network, Tailscale, or SSH.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source**: The source code is under the [MIT License](https://github.com/supabitapp/supaterm/blob/main/LICENSE).

## Can I use Supaterm with my Claude Code subscription?

Yes. Sign in to Claude Code on the machine running Supaterm. See [Claude](./providers-claude.md).

## How much does Supaterm cost?

Nothing. Supaterm is free and open source; you pay your own model and agent providers.

## How do I use Supaterm remotely?

Your agents run wherever the Supaterm server runs, such as your desktop, a server, or a VPS. For unattended access, run `supaterm up` on the host to choose how to connect and start the background service. Choose **Settings → Sharing & access → Pair a device** on that machine or run `supaterm pair`. Scan the QR code in the mobile app or enter the four words from the desktop invitation in **Connect an environment**. You can also connect over your local network, Tailscale, or SSH. See [Remote access](./remote-access.md).

## How do I use Supaterm on my phone?

Install the [iOS](https://apps.apple.com/app/supaterm/id6823077549) or [Android](https://play.google.com/store/apps/details?id=com.supaterm.mobile) app and pair it with your computer by scanning a pairing QR code in the app or entering four pairing words. The phone is a remote control: your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Can I add more than one account for a provider?

Yes. Add a separate provider instance for each account, such as work and personal. See [Codex](./providers-codex.md#use-multiple-accounts) and [Claude](./providers-claude.md#multiple-accounts-and-presets).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint; your subscription setup stays untouched. See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Supaterm support local models?

Supaterm focuses on frontier coding agents. It runs whatever models your providers support and has no local coding model of its own.

## Does my code go to Supaterm servers?

No. Code and prompts go directly from your machine to your chosen provider. When you connect through the Encrypted Relay, your devices encrypt the connection end to end and the relay only forwards encrypted bytes.

Supaterm does not collect product usage data. See [Telemetry](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Configure automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes. Transcribe on-device on iOS, Android, and macOS 26+ desktop, on a connected environment, or with a cloud provider. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three, with both the desktop app and the `supaterm` command. There is no standalone `supaterm` command for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (for example `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
