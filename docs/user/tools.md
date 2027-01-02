# MCP servers and skills

Open **Settings → Tools** on the selected environment to add, edit, disable or remove an MCP
server. You can also ask an agent to set one up and enter any key in a private card.
Supaterm keeps values marked **Secret** in its secret store. New agent sessions pick up changes.

Servers you add here are shared across supported agents on that environment. If you turn off
an agent's own server from a sign-in or startup warning, you can turn it back on under
**Disabled agent servers**. Supaterm leaves the agent's configuration files untouched.

If a sign-in under **Needs attention** says the session has ended, choose **Open thread** and send a message to start a
new one, then sign in again.

On mobile, tap a server to sign in, change it, or add it to more environments. Saved secrets stay on
the environment that has them, so adding a server to another one asks for them again.

You can also edit `<supaterm-home>/userdata/settings.json` (`~/.supaterm/userdata/settings.json`
by default). If the file isn't valid JSON, Supaterm runs on default settings until it is fixed, and the server log
says what it couldn't read.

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

A saved key shows in the file as an empty value with `"valueRedacted": true`. Leave that line as it is to
keep the key, and set the keys again after renaming a server. Supaterm moves OAuth client secrets and
values named like a credential to the secret store when the file loads, but don't rely on that.

Supaterm signs in to HTTP servers that use OAuth through its own MCP gateway, which keeps the sign-in out
of the agent's config. If an agent was already signed in to a server you added here, sign in once
more under **Settings → Tools**. To leave sign-in to an agent, keep the server in that agent's own
config instead.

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

If an administrator turns the gateway off, only Claude and Codex use `oauth`. Other agents connect
without it.

The gateway starts your Supaterm command servers on demand, and each session has its own process. The first
session in a project starts the server and saves its tool list, so later sessions see the tools
immediately. Supaterm refreshes the list as it ages or when the server or its environment changes. If a server
fails to start, choose **Restart agent session** in the command palette or start a new thread.

A server stops soon after the agent that used it disconnects. Changing or switching off a server stops it in open sessions too.
Codex picks up changes to servers in **Settings → Tools** on your next message in the same thread.
If the thread has background work, Codex waits until the first new message after that work finishes.
For other agents, select **Restart agent session** if the change hasn't taken effect.

Servers start with every session instead when they come from an agent's own config, when they return their tools in several
pages, on an OpenCode 2 server set by URL, or when an administrator manages Codex or Claude
settings. For Claude, this also applies if your settings allow or deny specific servers, your project sets `env` in
Claude settings, or launch flags change which servers or settings Claude loads.

If a server must start right away, such as to watch files or open a port, edit it in Settings → Tools
and turn on **Start with every session**. A server only one project uses has its
own choice; select the project first.

A server you change in Settings → Tools reaches an open Claude thread with your next message, which
restarts Claude once its background work finishes and any one-time scheduled wakeup has run. If you
only added servers and a server the agent started is running, such as a dev server, Claude keeps
going and gets them after that server stops.

Set `"enabled": false` on a server to switch it off without removing it. The names `supaterm` and
`supaterm-direct` are taken by Supaterm's own servers.

Claude, Codex, Grok Build, OpenCode, GitHub Copilot, Kiro, Antigravity, fx and ACP Registry agents receive
these servers alongside their native configuration. ACP agents receive command servers and, when
their protocol advertises support, HTTP servers. Pi and Muse Code currently use only their native
MCP configuration.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex, Grok Build, OpenCode and GitHub Copilot apply it; other agents
have no way to hide one skill, so they can still use it.

## Per project

Ask an agent to add a server for one project only, or to switch one off there. Select the project
in **Settings → Tools** to see the servers it adds, edit or remove one, or sign in to or out of it. In the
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
