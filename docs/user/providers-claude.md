# Claude

Supaterm drives your Claude Code installation, login, skills, and plugins.

## Set up Claude Code

Click **Set up** next to Claude Code on the Welcome page, or open Claude Code in **Settings → Providers**. Supaterm installs Claude Code with Anthropic's installer if it is missing, then starts Claude Code's own sign-in.

- Sign-in happens at claude.ai in your browser. Supaterm never asks for your Claude password.
- **Another device**: claude.ai shows a code after you sign in. Paste it into Supaterm.
- **Sign-in method**: Choose **Claude subscription** or **Anthropic Console**.
- You can still run `claude auth login` yourself on the environment's machine. See [provider setup](./install.md#providers).

## Multiple accounts and presets

Isolate separate Claude accounts or router presets with distinct `CLAUDE_CONFIG_DIR` directories:

```bash
mkdir -p ~/.claude_personal
CLAUDE_CONFIG_DIR=~/.claude_personal claude auth login
```

Add a second Claude instance with **Add provider** in **Settings → Providers**, pointing **Config folder** to `~/.claude_personal` (leave empty for the default directory). Always use `CLAUDE_CONFIG_DIR` rather than `HOME` so system keychain paths stay intact.

- To share installed plugins and marketplaces with your default account, set **Shared plugins folder** on the second account to `~/.claude/plugins`. Use the plugins folder on the server. Updates and plugin data are shared. Enable plugins in each account and sign in to connected services separately if prompted. Clear the field to use the environment variable or the account's own plugins folder.
- Existing threads can only switch between Claude instances sharing the same config directory.
- Put API keys and endpoint overrides in **Environment variables** (not **Launch arguments**).
- Paths in `--settings` and `--append-system-prompt-file` expand `~` to the server's home directory; other relative paths resolve from the thread's workspace.

## Compact long conversations

- **Auto-compact threshold**: Set **Auto-compact after** (`100000`–`1000000` tokens) in the Claude instance settings to trigger summarization earlier without changing the model's context window.
- **Background compaction** in **Settings → Labs** lets Supaterm prepare a summary on a copy of the conversation. Each summary [counts toward Claude usage](https://code.claude.com/docs/en/settings-reference#precomputecompactionenabled), even if you never use it. Set `"precomputeCompactionEnabled": false` in Claude's settings to skip background summaries while keeping automatic and manual compaction. While a server the agent started is running, such as a dev server or a database, Claude compacts the conversation in place, because switching to the copy would stop that server.
- **Manual compaction**: Send `/compact` in chat, or choose **Compact context** from the context meter on web and desktop.
- **Idle compaction (200k+ tokens)**: Choose **Compact idle Claude threads** in **Settings → Providers → Advanced** on web and desktop, or **Settings → Threads** on mobile. A Claude instance can override it.
  - **When you return** (default): Keeps Claude's usual resume prompt.
  - **Before the cache expires (beta)**: Sends `/compact` shortly before Claude's prompt cache expires while the thread is idle and history is still cached. If the server misses the window, Claude can still ask when you return.
  - **Never**: Keeps the full history on resume.
  - **Automations**: An [automation](./automations.md) that posts into the same thread sends `/compact` right after its run when neither it nor another automation continues the thread before the cache expires. **Never** turns this off.

## Steering, usage limits, and tasks

- **Steering**: When you steer, Supaterm immediately asks Claude to move eligible shell commands and subagents to the background. Claude can then read your message while the work continues. The thread keeps waiting for the moved work. Other tools may need to finish first. If Claude exits or drops the message, Supaterm queues it for the next turn.
- **Usage limits**: Mid-turn limit hits display the window and reset time; Claude holds the turn until reset, or you can stop and resume later.
- **Task lists**: Add `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in the instance's **Environment variables variables** to show Claude's task list progress in web and desktop threads.
- **Auto mode**: Uses Claude Code's native auto mode (disabled if `disableAutoMode` is set in Claude's managed, user, or project settings). See [Permission modes](./permission-modes.md).

## Skills and MCP sign-in

- **Skills**: Loaded from `<CLAUDE_CONFIG_DIR>/skills`, the project's `.claude/skills` (config dir wins on name collisions), and enabled Claude plugins (e.g. `plugin:review`). Invoke via `$`. Send `disable-model-invocation` skills one per message.
- **MCP OAuth**: When a Claude MCP server needs sign-in, open **Settings → Tools**, select **Sign in** next to the server, approve in your browser, and paste the final redirect URL into Supaterm (**Finish sign-in**). Connectors added on `claude.ai` authenticate there instead.

## Claude in Chrome

[Agent browser access](./browser.md#agent-browser-access) is on by default. When Supaterm finds [Claude in Chrome](https://code.claude.com/docs/en/chrome) in a standard Chromium browser profile, new Claude sessions automatically request a connection, even if you've never configured `/chrome`.

Ask for the extension by name, for example, “Use Claude in Chrome to check my dashboard.” Supaterm's built-in browser remains the default for ordinary previews.

Supaterm checks the machine running Claude, which may be a remote host. Enable the extension there and use the same account and organization in both the extension and Claude Code. Sign in to Claude Code with `/login` on a direct Anthropic plan. Claude Code handles browser selection, site permissions and organization policy. API keys, `setup-token`, Bedrock, Vertex and WSL don't support this integration.

- If Supaterm misses your profile, add `--chrome` to **Launch arguments** in the Claude instance settings.
- To keep using the built-in browser without connecting to Chrome, add `--no-chrome` to **Launch arguments** or set `CLAUDE_CODE_ENABLE_CFC=0` in the instance's environment variables.
- Turning off **Agent browser access** stops Supaterm from requesting the connection automatically. Explicit Claude settings still apply. A project's Claude settings cannot turn the extension on.

## OpenRouter and local routers

Create a separate Claude instance with its own config directory (e.g. `~/.claude_openrouter`, after running `/logout` if it had a cached Anthropic login) and set **Environment variables**:

| Variable               | Value                                    |
| ---------------------- | ---------------------------------------- |
| `ANTHROPIC_BASE_URL`   | `https://openrouter.ai/api`              |
| `ANTHROPIC_AUTH_TOKEN` | Your OpenRouter API key (mark Sensitive) |
| `ANTHROPIC_API_KEY`    | Explicitly empty                         |

Add unlisted OpenRouter models via **Add custom model** in the instance settings. See the [OpenRouter Claude Code guide](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) or [Claude Code Router](https://github.com/musistudio/claude-code-router) for local router setup.

**CLIProxyAPI**: To keep Claude's prompt cache working through a [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) hub:

1. Add `supaterm` to `upstream.claude.header-defaults.native-entrypoints` in the hub's config. Without it, the hub rewrites Supaterm's requests, and a thread can write most of its conversation to the cache again.
2. Then add `ENABLE_PROMPT_CACHING_1H=1` to the Claude instance's **Environment variables**. Without it, the cache lasts 5 minutes instead of 1 hour.
