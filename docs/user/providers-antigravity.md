# Antigravity

Supaterm runs Google's official Antigravity ACP agent on your selected environment.
Supaterm manages its own CLI installation and sign-in, separate from your terminal or IDE. Google controls
which models and account access are available through this agent.

## Set up Antigravity

Click **Set up** next to Antigravity on the Welcome page. It turns Antigravity on,
installs Google's Antigravity CLI, then starts Google sign-in. If Google's installer
fails or your platform has none, Supaterm downloads its managed runtime instead.

To set it up from settings on web or desktop, open **Settings > Providers**, choose
the environment that runs your project, and enable Antigravity. Install its runtime
there unless a compatible `agy` is already on that environment's `PATH`. Then choose
**Sign in** and complete the browser sign-in. Wait for Supaterm to confirm
account access and load models before starting a thread. Once the runtime is installed,
you can also sign in from **Settings > Providers** in the mobile app.

Installation continues if you leave settings or reconnect. Setup requires
permission to operate the environment; update an older server if it does not offer
Antigravity setup.

### Sign in from a remote device

Google finishes on an Antigravity page that shows a code. Paste that code, or the
page's full address, into the code field in the client where you started sign-in.
This works the same from any device.

The code is temporary. Paste it only into the setup field. The page alone does not
confirm account access; wait for Supaterm's confirmation.

### Other sign-in methods

Choose **Sign-in method** in the Antigravity provider settings:

| Method                     | Credentials                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| Google account             | Personal Google sign-in in the browser                                                       |
| Gemini Enterprise          | Browser sign-in, GCP project, and GCP location                                               |
| Gemini API key             | API key; choose Connect without a browser                                                    |
| Agent Platform / Vertex AI | API key, or GCP project and location with Application Default Credentials on the environment |

The environment stores the Antigravity API key outside its settings file, and
clients only see whether one is saved. The agent uses the method and credentials selected for this instance;
ambient `GEMINI_API_KEY` and Google credential variables do not override them.
Changing the method stops the instance's sessions. Sign out before replacing an
account.

## Runtime installation

Managed installation supports Apple Silicon and Intel macOS, Linux x64 or ARM64
with glibc or musl, and Windows x64 or ARM64. Allow at least 1.25 GiB of free disk
space for downloading and staging an update.

### Use a manual installation

Supaterm prefers a compatible `agy` on the environment's `PATH` and falls back to
the managed runtime. To pin a specific executable, install
[Antigravity CLI](https://antigravity.google/docs/getting-started) on the environment
and set **Binary path** to its `agy` executable.

## Update the managed runtime

An outdated managed runtime updates with your other providers from the sidebar **Update**
button (see [Updating](updating.md)). So does an outdated standalone `PATH` install that
`agy update` can update in place: a writable native `~/.local/bin/agy` or
`%LOCALAPPDATA%\agy\bin\agy.exe`. Update package-managed, wrapped, read-only, or
custom-path installs yourself. In web or desktop provider settings, you can also choose
**Update Antigravity** when an update is available. Supaterm checks Google's CLI release channel while provider update checks
are enabled. Installing or reinstalling also checks that channel. Updates keep
your profile and existing runtime available if the new release fails validation.

Supaterm needs Antigravity 1.5.1 or newer and recommends 1.5.22 or newer. Sessions do not
start on an older runtime: update the managed runtime here, or update the executable
a custom binary path or `PATH` points at. You may need to sign in again after
updating from a runtime older than 1.5. Threads already running on a managed runtime
finish with their original runtime; new sessions use the updated release. Custom
binary paths keep using the executable you selected.

## Models and threads

The model list comes from your Antigravity account, including Claude and GPT models
when your plan has them. Pick a thinking level in the composer's effort menu; it
shows only the levels the selected model supports. A resumed thread keeps its
selected model. If access to that model ends, select another available model
before continuing.

Antigravity creates empty `.gemini/skills` and `.agents/skills` folders in the
workspace when a session starts. Git does not track empty folders, so they never
appear in commits.

Use Antigravity's native `/plan` command for planning. Supaterm's separate Plan mode
is unavailable. Tool approvals follow [Permission modes](./permission-modes.md).
Questions with fixed choices still need one of the offered answers, even in
**Full access**.

On web and desktop, [Edit from here](./composer.md#edit-an-earlier-prompt) works with
Antigravity. Antigravity cannot rewind its own conversation, so the next turn
starts a fresh Antigravity session and Supaterm sends it the kept conversation,
without the turns you removed.

Use `/compact` to summarize a long conversation when your Antigravity runtime
offers that command. If it is unavailable, update Antigravity in provider settings
or send `/clear` when you need a fresh context.

### Skills and attachments

Put project skills in `.agents/skills`. Supaterm also reads `.gemini/skills` and the
legacy `.agent/skills` directory. Among these project locations, the first copy
wins in this order: `.gemini/skills`, `.agents/skills`, `.agent/skills`. See
[commands and skills](./composer.md#commands-and-skills) for invoking them.

Skills for every project go in `~/.gemini/config/skills` or
`~/.gemini/antigravity-cli/skills`. Antigravity does not read `~/.agents/skills`
on its own; to share a folder like that one, list it in `~/.gemini/config/skills.json`
(or a project's `.agents/skills.json`), and Supaterm shows the skills it declares,
honoring `inherits`, `include_only`, and `exclude`.

MCP servers in `~/.gemini/config/mcp_config.json` are available in Antigravity threads.
A new session waits up to 5 seconds for them to start before the first turn, so a broken
server delays it. While that file lists servers,
Antigravity does not write titles or commit messages, so Supaterm uses another provider
for them when one is ready.

Antigravity receives images and audio directly, and reads PDFs and text files as
documents. Other attachments, including videos, are passed as a saved file path for
the agent to inspect with its tools.

### Subagents

Antigravity groups subagent activity into batches. Open a batch and select
**Subagent work** (**Work** on mobile) to read each child's role, prompt, and recent steps. This view
is read only: you cannot message or control individual subagents, and an idle
batch does not confirm that every child succeeded. If Antigravity did not record
which children a batch started, the view says so. See
[agent work](./thread-sidebar.md#inspect-agent-work) for where to inspect
activity.

## Accounts and removal

Add an Antigravity provider instance for each Google account in
**Settings > Providers** on web or desktop. Each has its own sign-in; downloaded
runtimes are shared on the environment.

| Action                    | Effect                                                            |
| ------------------------- | ----------------------------------------------------------------- |
| Disable                   | Stops the instance's sessions and keeps its Google sign-in.       |
| Sign out                  | Stops the instance's sessions and removes its saved Google login. |
| Remove downloaded runtime | Removes the shared installation and keeps Google credentials.     |

All three keep thread history and workspace files. Sending `/logout` by itself in
a thread signs out its instance, including stopping that instance's other sessions.
That needs a client allowed to manage providers, and it has to be your own message:
`/logout` from an agent or a scheduled task is refused.
Sign out, then sign in again to replace an account.

Before removing a managed runtime, disable its instances and cancel any active
installation. Clear any explicit binary path pointing into that runtime. Removal
is refused while the runtime is in use.

## Run a native goal

When your Antigravity runtime offers `/goal`, send `/goal` followed by a verifiable
objective. Antigravity keeps working until it completes the goal or you cancel it.

Use Stop to interrupt a running goal, then ask Antigravity to stop pursuing it
before starting more work. Ordinary follow-ups wait until the running turn ends.
Supaterm does not support Antigravity goal status, pause, resume, or clear commands.

## Check access and troubleshoot

Open **Usage > Limits** to see the remaining Gemini and shared Claude/GPT allowances
for Google sign-ins once [usage access](./usage.md) is allowed. Supaterm reads them with
`agy usage` from the instance's sign-in, which needs Antigravity 1.5.22 or newer. Each
group has separate five-hour and weekly limits and reset times. Limits refresh with
provider status, at most every five minutes, and include usage outside Supaterm.

A server restart keeps your Google sign-in. The provider shows the saved account
until a session, a refresh, or a sign-out reports something new.

To check access and reload models, use **Refresh provider status** in web or desktop
provider settings, or **Refresh models** in mobile thread settings. If asked to
sign in again, use provider settings on web or desktop, or **Settings > Providers** on mobile.

If Google reports `SUBSCRIPTION_REQUIRED`, an account restriction, or a usage limit,
follow the provider's message and any retry time. See [Google's account plans][plans]
for eligibility.

[plans]: https://antigravity.google/docs/plans
