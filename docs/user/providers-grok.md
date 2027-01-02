# Grok Build

Run Grok Build locally in Supaterm through the bundled Cursor SDK.

## Prerequisites and sign-in

- A **paid Grok Build plan** via browser sign-in or an API key.
- Open **Settings → Providers → Grok Build** and choose **Sign in** (works on remote environments and configured mobile instances too), or **Use API key**.

Each Grok Build instance keeps its own login separate from the desktop app and CLI. An API key replaces browser sign-in until you remove it. Switching accounts or signing out stops running threads for that instance while keeping history (to revoke a key early, delete it in your account dashboard).

## Upgrading

Existing Cursor SDK threads, provider settings, and sign-in carry over. If you configure Supaterm with provider IDs, Grok Build still uses `cursor`. The SDK still uses `CURSOR_API_KEY` and the CLI still accepts `agent` commands.

Threads from the retired Grok Build ACP integration remain readable. To continue one, choose Grok Build or another provider, which starts a new session with the conversation context carried forward. Set up Grok Build sign-in if you previously used the Grok CLI or `XAI_API_KEY` with the ACP integration.

## Capabilities and limits

- Supports streaming text, reasoning, tool activity, task lists, [goals](./composer.md#goals), multiple-choice questions, image attachments, and **Edit from here** / checkpoint rewind (rewinding to the first message starts a fresh session). Messages with text, images, or files steer a running turn. Changing the permission mode restarts it.
- **Background shells**: Commands the agent leaves running keep going after the turn and wake the agent when they exit. Stop, rewinding, or restarting the agent session ends them.
- **Subagents**: Grok Build delegates through Supaterm, so you can open each subagent's thread and message it. See [Subagents](./subagents.md).
- **Forking**: A fork keeps the full conversation up to the turn you fork from. If Grok Build cannot copy it, Supaterm uses a [portable handoff](./portable-handoffs.md).
- **Cloud agents**: Not yet supported—runs operate locally in your Supaterm workspace.
- **Proxies**: If your proxy lacks HTTP/2, set `network.useHttp1ForAgent` to `true` in the Cursor CLI's `cli-config.json` (in `CURSOR_CONFIG_DIR`, else `$XDG_CONFIG_HOME/cursor`, else `~/.cursor`).

## Permission modes

- **Supervised** and **Auto** behave the same. Commands run in the SDK's sandbox. Grok Build's Auto-review approves routine commands and MCP calls and leaves the rest to you.
- **Auto-accept edits** keeps the sandbox without Auto-review. Grok Build asks before a command leaves the sandbox and before MCP calls. Supaterm's own tools, such as delegation, run without asking and stay within the thread's permissions.
- **Full access** runs without the sandbox or approval prompts.

Below **Full access**, edits inside the workspace run without asking. Grok Build asks before it deletes a file, and before it edits a protected configuration file or a file outside the workspace, where it also shows the change. Temporary folders such as `/tmp` need no approval.

Each approval covers one action. If you decline, the agent continues without it. Replying during an approval declines it with your feedback. **Cancel** stops the turn.

A repository's rules, such as `AGENTS.md` and `.cursor/rules`, load in every mode. Its hooks, MCP servers, skills, and plugins load only in **Full access**.

Windows has no filesystem sandbox. **Supervised** and **Auto** rely on Auto-review alone there, and **Auto-accept edits** cannot start.

## Sandbox blocked on Ubuntu

Ubuntu 23.10 and later use AppArmor to block the sandbox that restricted modes need, so turns fail with "Grok Build could not start its command sandbox on this host". Allow it once on the machine that runs Supaterm:

1. Save this as `/etc/apparmor.d/supaterm-cursor-sandbox`:

   ```text
   abi <abi/4.0>,
   include <tunables/global>

   profile supaterm-cursor-sandbox /**/node_modules/@cursor/sdk-linux-*/bin/cursorsandbox flags=(unconfined) {
     userns,
   }
   ```

2. Load it: `sudo apparmor_parser -r /etc/apparmor.d/supaterm-cursor-sandbox`
3. Restart Supaterm. Until then, turns keep failing.

The profile keeps working after Supaterm updates and leaves Ubuntu's restriction on for other programs. It matches by path, so any program saved at a matching path is allowed too. To avoid the setup, use **Full access**, which runs without the sandbox.

## MCP servers and plugins

To use an MCP server that needs OAuth sign-in, add it in Supaterm's settings. You sign in once, and that sign-in works in every project and worktree on the environment.

1. Open **Settings → Tools** and select the environment and **All projects**.
2. Choose **Add server**, enter a name, select **URL**, and enter the server's URL.
3. If the server requires your own OAuth client, set **Client registration** to **Manual** and enter the client ID, plus the client secret if it has one. Choose **Add server** to save.
4. Supaterm opens the sign-in. If it doesn't, choose **Sign in** next to the server. Choose **Open sign-in page** and approve access in your browser.
5. Copy the address of the page your browser opens next, even if that page doesn't load. Paste it into Supaterm and choose **Finish sign-in**.

Other agents on the environment get this server too. See [MCP servers and skills](./tools.md) for per-project servers and supported agents.

The SDK also loads MCP servers and plugins from `~/.cursor/mcp.json`, `~/.cursor/plugins`, and (in **Full access** only) the project's `.cursor/mcp.json`.

If Supaterm can't sign in to a server, you can use the [Cursor Agent CLI](https://cursor.com/install) as a fallback. Its login applies to one folder, so repeat it in each worktree. Remove the server from **Settings → Tools** if you added it there, because Supaterm's copy replaces the one with the same name in `mcp.json`. Then add the server to an `mcp.json` above and run this on the host from the root of the project or worktree. `<server>` is the server's name in `mcp.json`:

```bash
agent mcp login <server>
```

The Grok CLI also installs a command named `agent`, which has no `mcp login`. If both are installed, run `which -a agent` and call the Cursor Agent CLI by its full path (the installer puts it in `~/.local/bin`), for example `~/.local/bin/agent mcp login <server>`.

A session reuses its MCP connections across messages. After adding or changing skills, plugins, or MCP logins, run **Restart agent session** from the command palette. Do the same to reconnect an MCP server that failed, or to load tools a server added during the session.
