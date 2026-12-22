# MCP servers and skills

Turn on **Settings → Labs → MCP gateway** on the selected environment. Then open
**Settings → Tools** to add, edit, disable or remove an MCP server. You can also ask an agent
to set one up and enter any key in a private card.
Supaterm keeps values marked **Secret** in its secret store. New agent sessions pick up changes.

Servers you add here are shared across supported agents on that environment. If you turn off
an agent's own server from a sign-in or startup warning, you can turn it back on under
**Disabled agent servers**. Supaterm leaves the agent's configuration files untouched.

**Needs attention** and **Disabled agent servers** appear in
**Settings → Providers** when the gateway is off and **Settings → Tools** when it is on.
On mobile, an agent's own server asks you to sign in at the end of the conversation. If the session
has ended, send a message in that thread to start a new session and get a fresh sign-in prompt.

The mobile app's **Settings → Tools** lists the environment's servers. Sign in or out, turn a server
back on, or remove it there. Add or edit a server, and manage one project's servers, on web or
desktop.

You can also edit `<supaterm-home>/userdata/settings.json` (`~/.supaterm/userdata/settings.json`
by default). Supaterm reads the file as soon as it's saved.

If the file isn't valid JSON or holds a value Supaterm can't read, Supaterm runs on default settings
until the file is fixed. The server log says what it couldn't read.

## MCP servers

Servers go under `mcpServers`, keyed by name. A name starts with a lowercase letter and uses only
lowercase letters, digits, `-` and `_`, up to 48 characters. Otherwise the JSON from a server's docs
works as written. Never put a key or token in this file. Name an environment variable instead, as
`${NAME}`, `${NAME:-default}` or `${env:NAME}`:

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

Supaterm fills in variables when an agent session starts, from the environment Supaterm runs in. On
macOS and Linux it also reads them from your login shell, so an `export` in your shell profile works
for the desktop app too. A server that names a variable that isn't set is left out of the session,
and the server log says which variable.

A key an agent saved shows in the file as an empty value with `"valueRedacted": true`. Leave that
line as it is to keep the key. Keys are stored under the server's name, so after renaming a server,
ask an agent to set its keys again. If a key does end up in the file, Supaterm moves OAuth client
secrets, and values named like a credential (such as `Authorization` or `API_KEY`) that aren't variable
references, to the secret store when the file loads. Don't rely on that.

Turn on **Settings → Labs → MCP gateway** to let Supaterm handle OAuth for HTTP servers.
The gateway starts off. After enabling it, sign in under **Settings → Tools** even if you
already signed in through an agent. Restart existing agent sessions to switch them over.
On mobile, the switch is under **Settings → Threads → Labs**.
Turning off the gateway hides Tools. Agents still load your configured servers directly.
To edit a server or sign out, turn the gateway back on and open Tools.

If a server needs a client you registered yourself, edit it in Tools and choose **Manual**
under **Client registration**. You can also supply the client ID and secret under `oauth`
in the file. Use a `${NAME}` variable for the secret.

```json
{
  "mcpServers": {
    "gmail": {
      "url": "https://gmailmcp.googleapis.com/mcp/v1",
      "oauth": {
        "clientId": "1234-abc.apps.googleusercontent.com",
        "clientSecret": "${GMAIL_CLIENT_SECRET}"
      }
    }
  }
}
```

With the gateway off, only Claude and Codex use `oauth`. Other agents connect without it.

Set `"enabled": false` on a server to switch it off without removing it. The names `supaterm` and
`supaterm-direct` are taken by Supaterm's own servers.

Claude, Codex, Cursor, OpenCode, Grok, Kiro, Antigravity, fx and ACP Registry agents receive
these servers alongside their native configuration. ACP agents receive command servers and, when
their protocol advertises support, HTTP servers. Pi and Muse Code currently use only their native
MCP configuration.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex and OpenCode apply it; other agents have no way to hide one skill, so they
can still use it.

## Per project

Ask an agent to add a server for one project only, or to switch one off there. Select the project
in **Settings → Tools** to see the servers it adds, sign in to or out of one, or remove it. In the
file, `projectSettingsOverrides`, keyed by project id, changes these for one project:

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": {
        "linear": { "enabled": false },
        "tracker": { "command": "tracker-mcp" }
      },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```

A server with a command or URL is added to the project, replacing an environment server of the same
name. One with only `"enabled"` switches an environment server off or on for the project. Under
`disabledSkills`, `true` hides a skill in the project and `false` brings back one the environment
hides.
