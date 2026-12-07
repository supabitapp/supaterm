# Welcome page

Supaterm shows a Welcome page when you open a new installation. Existing
workspaces skip it. It shows what Supaterm found on the computer you are using,
on one page: your agents and projects from your Claude Code, Codex, and Pi
history. Only an agent is needed to start chatting.

To see the page again, go to **Settings → About → Welcome page** and select
**Open**. Direct links, such as Settings, open normally before setup is done.

To import more projects later, go to **Settings → Projects → Import projects and their threads**
and select **Open**. It scans the environment shown there and opens the full project list. Pick
another environment in Settings to import from it.

The page sets up one computer. In a browser with no computer connected yet, such
as the hosted web app, it first asks for a pairing link.
[Install the CLI](./install.md#command-line) on the computer you want to use,
start Supaterm or run `supaterm serve` there, and turn on
[built-in Tailscale](./remote-access.md#built-in-tailscale) with `supaterm tailscale on`
and `supaterm tailscale login`. Then run `supaterm pair --tailscale` and paste the
link. A browser on HTTPS, such as the hosted web app, needs the HTTPS address
built-in Tailscale provides; see [Hosted web app](./remote-access.md#hosted-web-app)
for other ways to connect. The page then sets up that computer. To add more computers later, use
**Settings → Environments**.

If Supaterm cannot confirm the workspace during startup, it shows
**Still connecting** instead of opening the app. Select **Reload** to try again.

If Supaterm cannot read your saved settings, it shows **Could not read settings**.
Select **Retry** after storage becomes available. Setup does not replace
unreadable settings with defaults.

## Agents

Claude Code, Codex, and Antigravity are always listed first. Other agents Supaterm found
on the computer follow, ready ones on top. **Add more agents** lists every other agent
Supaterm supports, A to Z. When no agent is found, it reads **Set up an agent** and opens
by itself.

**Set up** opens one agent and walks you through numbered steps. Only one agent is
open at a time:

1. **Install** installs the official CLI with the vendor's own installer, which keeps
   **Update now** working in Settings. **Show command** shows what runs. The step is
   skipped when the CLI is already installed.
2. **Sign in**: press **Open** to open the vendor's sign-in page in a new tab. Nothing
   opens until you press it.
3. **Paste the code**: when the page shows a code, paste it and press **Finish**. On
   the same computer the page finishes the sign-in by itself, so there is no third step.

Codex on another device shows a code instead: copy it, then enter it on the page that
**Open** shows. **Other ways to sign in** lists other methods, such as an API key, and
a terminal. **Cancel** stops the agent's install or sign-in.

- **Set up all** installs every agent that is not ready at the same time, then opens
  them one by one. When one is ready, the next one opens.
- **Turn on** enables an agent that is off on this computer, including one only
  some projects use. Supaterm then checks whether it is installed and signed in.
- When the computer's server is too old to install or sign in for you, the step opens
  a terminal with the command typed in.
- When Supaterm knows an installed version does not work with it, **Update** opens
  the agent in **Settings → Providers**, which shows the version to use and updates it
  when it can.
- Other agents, and agents that could not load, open their page in
  **Settings → Providers**.
- **Browse** opens the ACP Registry for more agents.
- In a chat, when an agent is not installed or not signed in, its banner offers
  **Set up**, which opens this page with that agent's setup started.

On the desktop app, when the folder of the `supaterm` command is not on your `PATH`,
**Add to PATH** adds one line to your shell's startup file.

The setup terminal uses the home directory and environment configured for the
provider instance. Sensitive values remain redacted in Settings and
terminal metadata while the terminal process can use them.

Projects open once one agent is ready, and **Start** waits for one ready agent.
Select **Start without an agent** to finish without one. Checked projects are still
imported.

## Projects

Supaterm finds directories that Claude Code, Codex or Pi has used. It reads their history
only after you select **Find my projects**, and only for agents that are turned on. Leave
**Also show my usage stats from these agents** checked to allow them in [Usage](./usage.md)
too, which reads their sign-in to check limits.

Git repositories are listed first, newest activity on top. When the remote is on GitHub, the
group shows the repository as `owner/name`. Clones with the same remote share
one group. Directories that are not git repositories sit under "Other folders".

The page offers git repositories active within the last 30 days with at least
three conversations, already checked. Projects already in Supaterm are not checked
again. Uncheck the box to start without them, or
select **Review all** to pick from everything found, with "Select all" and
"Select none". Linked worktrees of bare repositories
can be offered as separate projects. Conversations in other linked git worktrees
count toward their main checkout, so a repository is offered even if you only
worked in its worktrees. Codex scratch directories under `Documents/Codex`, and
anything under `Downloads` are not offered.

A large or malformed history can reach the scan limit. Supaterm keeps the
projects it found and warns when projects or conversations may be missing.

Imported projects include Claude, Codex and Pi conversations active within the last
30 days. You can continue those conversations in Supaterm. Pi is off by default:
open **Add more agents** and select **Turn on** next to Pi, and the page looks for
its sessions too. Pi sessions
are read from each enabled Pi provider's session directory, which follows
`PI_CODING_AGENT_SESSION_DIR` and `PI_CODING_AGENT_DIR` in its environment. A
Pi conversation imports its active branch, the one Pi reopens.

Conversation import is best effort. Supaterm keeps the first user prompt and the
newest remaining visible user and assistant messages, with 200 messages total.
It omits tool activity and attachments. For Codex, it omits generated setup
context only when a canonical user event and a valid shared turn ID identify the
same user turn. Ambiguous legacy or response-only context stays in the imported
conversation so Supaterm does not remove user text. For Claude, slash commands
and `!` shell commands appear as you typed them; their output, background task
notifications and interruption markers are left out, and a conversation that
only ran commands such as `/clear`, with no reply, is skipped. It reads one
conversation at a time and skips files larger than 4 GiB. It also skips a conversation when the
message text and metadata it keeps need more than 32 MiB of memory. Tool output
does not count toward that limit. It skips a conversation with more than 100,000
records every time, so opening the page again does not import it. It ignores
malformed records and conversations with no messages, such as a session opened
in an editor but never used. It skips unreadable or unparseable conversations.

Each import attempt reads up to 100 conversations and 4 GiB per project.
Conversations with no messages count toward the 4 GiB but not the 100. To
continue a large batch, open the Welcome page again and pick the project in
**Review all**. Completed conversations are not imported again. You can continue
without the remaining history.

You can start without importing. While an import runs, Supaterm stays on the
Welcome page. If you quit, open the Welcome page again from **Settings → About**; the
projects you started stay checked.
