# Welcome page

The Welcome page opens on a new installation to help you set up an agent, import existing projects and conversations, and turn on optional extras. Only one ready agent is required to start.

- Reopen it anytime from **Settings → About → Welcome page → Open**.
- To import more projects later, open **Settings → Projects → Import projects and their threads**. It scans the environment shown there and opens the full project list; pick another environment in Settings to import from it.
- When no computer is connected yet, as in a browser, the page first asks for an invitation. On the computer with your code, start Supaterm or run `supaterm serve`, then run `supaterm pair --tailscale` and paste the link. `--tailscale` sets up an HTTPS address through the Tailscale app on that computer; see [Tailscale HTTPS](./remote-access.md#tailscale-https). In the desktop app, you can type the host's four [pairing words](./remote-access.md#pair-through-the-encrypted-relay) there instead. Add more computers later in **Settings → Environments**.
- If Supaterm cannot confirm the workspace during startup, it shows **Still connecting**; select **Reload** to try again. If it cannot read your saved settings, it shows **Could not read settings** and never replaces them with defaults.

## Agents

Claude Code, Codex, and Antigravity are always listed first. Other agents on the computer follow, then **Add more agents** for everything else.

**Set up** opens one agent and walks you through numbered steps. Only one agent is open at a time.

1. **Install**: Installs the official CLI with the vendor's own installer, which keeps **Update** working. **Show command** shows what runs. Skipped when the CLI is already installed.
2. **Sign in**: Press **Open** to open the vendor's sign-in page in a new tab. Nothing opens until you press it.
3. **Paste the code**: When the page shows a code, paste it and press **Finish**. On the same computer the page finishes the sign-in by itself, so there is no third step.

Codex on another device shows a code instead: copy it, then enter it on the page that **Open** shows. **Other ways to sign in** lists other methods, such as an API key, and a terminal. **Cancel** stops the agent's install or sign-in.

- **Set up all**: Installs every agent that is not ready at the same time, then opens them one by one. When one is ready, the next one opens.
- **Turn on**: Enables an agent that is off on this computer, then checks whether it is installed and signed in.
- **Older servers**: When the computer cannot install or sign in for you, the step opens a terminal with the command typed in.
- **Outdated or other agents**: **Update** or selecting the agent opens its page in **Settings → Providers**. **Browse** opens the ACP Registry.
- **Desktop CLI**: Click **Add to PATH** if the `supaterm` command isn't yet on your shell `PATH`.
- **From a chat**: When an agent is not installed or not signed in, its banner offers **Set up**, which opens this page with that agent's setup started.

Projects open once one agent is ready. Click **Start** then, or **Start without an agent** to enter the app immediately; checked projects are still imported.

## Phone

**Connect your phone** appears with Projects on your primary computer when you can manage access and your organization allows remote devices. Click the download link or scan the first QR code with your phone camera to get Supaterm. Choose **Pair a device** to create a [one-time invitation](./remote-access.md#pair-through-the-encrypted-relay) to scan inside the app. If the Encrypted Relay is off or unavailable, use [direct pairing](./remote-access.md#pair-over-a-lan-or-private-network) in **Settings → Sharing & access**.

After pairing, open Supaterm on your phone and turn on **Device notifications** under **Settings → Notifications**. See [Mobile notifications](./mobile-notifications.md) to test alerts and follow work on the lock screen.

## Extras

Once projects open, **Extras** offers optional features you can turn off later in Settings:

- [**Committee and advisor**](./subagents.md#committee-and-advisor): Installs skills that let your agents ask other agents for a second opinion or a plan.
- **Simulators**: Lets you open iOS Simulators or Android Emulators in Supaterm and lets agents control them. Shown only when this computer can run one. See [Devices](./devices.md).

## Projects and conversation import

Select **Find my projects** to scan directories used by Claude Code, Codex, and Pi (turn on Pi under **Add more agents** to include Pi sessions).

- Git repositories active in the last 30 days with at least three conversations are pre-selected (excluding already-added projects). Use **Review all** to customize the selection.
- Your home directory, the system temporary directory, and `Downloads` are never offered on their own. Add one as a project first, for example `supaterm project add ~`, and it appears in **Review all** with its conversations.
- Codex chats kept in its scratch folder count toward their Codex project.
- Conversations active in the last 30 days are imported so you can continue them in Supaterm. A Pi conversation imports the branch Pi reopens.

### Import limits

Conversation import is best-effort:

- Keeps the first user prompt and the most recent visible user and assistant messages (up to 200 messages total), omitting tool activity and attachments.
- Skips malformed or empty sessions, files over 4 GiB, sessions over 32 MiB of kept text and metadata, or sessions with over 100,000 records.
- Each import pass reads up to 100 conversations and 4 GiB per project. Reopen the Welcome page and select the project in **Review all** to continue importing a larger batch; already-imported conversations are skipped.
