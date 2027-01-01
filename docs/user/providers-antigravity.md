# Antigravity

Supaterm runs Google's official Antigravity ACP agent on your selected environment, with a Supaterm-managed CLI installation and sign-in separate from your terminal or IDE.

## Set up Antigravity

Click **Set up** next to Antigravity on the Welcome page. It turns Antigravity on, installs Google's Antigravity CLI, then starts Google sign-in. If Google's installer fails or your platform has none, Supaterm downloads its managed runtime instead.

To set it up from Settings:

1. Open **Settings → Providers**, choose your environment, and enable **Antigravity**.
2. If you do not already have a compatible `agy` on `PATH`, install the managed runtime (requires 1.25 GiB free disk space; supports macOS Apple Silicon/Intel, Linux x64/ARM64 glibc/musl, and Windows x64/ARM64).
3. Click **Sign in** and complete browser sign-in. Wait for Supaterm to confirm access and load models. (Once installed, you can also sign in from **Settings → Providers** on mobile.)

- **Remote sign-in**: Paste the temporary code (or full URL) from Google's completion page into Supaterm's code field.
- **Manual binary**: Supaterm prefers a compatible `agy` on `PATH` and falls back to the managed runtime. To pin a specific executable, install [Antigravity CLI](https://antigravity.google/docs/getting-started) and set **Command**.
- **Updates**: Standalone `agy` installs and managed runtimes update with your other providers (see [Updating](./updating.md)). Update package-managed, wrapped, read-only, or custom-path installs yourself. Supaterm requires Antigravity **1.5.1+** (1.5.22+ recommended).

### Sign-in methods

Choose **Sign-in method** in the Antigravity instance settings:

| Method                         | Credentials                                                             |
| ------------------------------ | ----------------------------------------------------------------------- |
| **Google account**             | Personal Google browser sign-in                                         |
| **Gemini Enterprise**          | Browser sign-in, GCP project, and GCP location                          |
| **Gemini API key**             | API key (no browser required)                                           |
| **Agent Platform (Vertex AI)** | API key, or GCP project + location with Application Default Credentials |

API keys are stored outside `settings.json`, and ambient `GEMINI_API_KEY` / Google env vars do not override the instance's configured method.

## Models, planning, and goals

- Models (including Claude and GPT when included in your plan) and thinking levels come from your Antigravity account.
- Use `/plan` for planning, `/compact` to summarize (if supported by your runtime), or `/clear` for a fresh session.
- [Edit from here](./composer.md#edit-an-earlier-prompt) starts a fresh Antigravity session with the kept conversation history.
- **Native goals**: Send `/goal <objective>` when supported by your runtime. Use **Stop** to interrupt, then tell Antigravity to stop pursuing it before starting new work (`pause`/`resume`/`clear` are not supported).
- **Subagents**: Batched subagent activity is inspectable read-only via **Subagent work** (**Work** on mobile).
- **Process per thread**: Each thread runs its own Antigravity process, which keeps workspaces and tools apart. To save memory on macOS or Linux, set `SUPATERM_ANTIGRAVITY_SHARED_PROCESS=1` in the instance's **Environment variables** so its threads share one. This requires Antigravity **1.6.1+** without a custom **Command**. Agent Platform / Vertex AI and threads with a [command MCP server](./tools.md#mcp-servers) that starts with every session keep their own process. In a shared process, threads can affect each other, and programs a thread leaves running can keep running until the last open thread closes.
- Antigravity creates empty `.gemini/skills` and `.agents/skills` directories in workspaces on start (untracked by Git).

### Skills and attachments

- **Project skills**: Loaded in priority order from `.gemini/skills`, `.agents/skills`, then `.agent/skills`.
- **Global skills**: Loaded from `~/.gemini/config/skills` or `~/.gemini/antigravity-cli/skills` (list `~/.agents/skills` in `~/.gemini/config/skills.json` or `.agents/skills.json` to include it).
- **Global rules**: `~/.gemini/AGENTS.md`, `~/.gemini/GEMINI.md` and the rule files in `~/.gemini/config/rules` apply to every Antigravity thread.
- **Global MCP servers**: Servers in `~/.gemini/config/mcp_config.json` are available in Antigravity threads. While that file lists servers, Supaterm uses another ready provider for titles and commit messages.
- **Attachments**: Images go directly to the model; PDFs and text files load as documents; videos and other files pass a saved file path. Common audio formats go directly when your Antigravity version accepts them, up to 20 MiB per file. Images, audio, and documents in one message share a 50 MiB limit. Anything over these limits passes a saved file path.

## Multiple accounts and removal

Add a separate Antigravity instance in **Settings → Providers** for each Google account (runtimes are shared on disk).

| Action                              | Effect                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------- |
| **Disable**                         | Stops sessions; keeps saved login and history.                          |
| **Sign out** (or `/logout` in chat) | Stops sessions and removes saved login; keeps history.                  |
| **Remove downloaded runtime**       | Deletes shared runtime after instances are disabled; keeps credentials. |

Sending `/logout` needs a client allowed to manage providers.

## Usage and troubleshooting

- With a Google sign-in, Antigravity 1.5.22+, and [usage access](./usage.md) allowed, **Usage → Limits** shows your Gemini and Claude/GPT allowances, read with `agy usage` from the instance's sign-in. **Usage** shows tokens and cost from Antigravity's local history.
- Use **Refresh provider status** (web/desktop), or pull down in the model picker (mobile), to reload models and access.
- For `SUBSCRIPTION_REQUIRED` or account restriction errors, see [Google's account plans](https://antigravity.google/docs/plans).
