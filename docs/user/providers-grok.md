# Grok Build

Run xAI's [Grok Build CLI](https://x.ai/cli) in Supaterm using your xAI subscription or `XAI_API_KEY`.

## Set up Grok Build

1. Install the Grok Build CLI (`@xai-official/grok`) on the machine running your Supaterm server.
2. Authenticate on that machine:
   - Run `grok login` (or `grok login --device-auth` on a headless or remote host), **or**
   - Set `XAI_API_KEY` in the Grok instance's **Environment variables**.
3. Open **Settings → Providers**, enable **Grok**, and refresh. Set **Binary path** if `grok` isn't on the server's `PATH`.

- **Multiple accounts**: Use a separate `GROK_HOME` environment variable per provider instance to isolate logins and usage.
- **Updates**: In-app updates follow your install method (install script, Homebrew, or mise). Update Nix installs through Nix.

## Capabilities and limits

- **Models & options**: Discovers models and reasoning effort levels from Grok Build. Add unlisted models under **Custom models**.
- **Permission modes**: Supports **Supervised**, **Auto** (Grok reviews routine actions and forwards remaining approvals to you), and **Full access**. **Auto-accept edits** is not supported (runs as Supervised). File approvals offer session-wide allow; command approvals are per-request. See [Permission modes](./permission-modes.md).
- **Steering**: A message sent mid-turn waits for the running tool to finish, then Grok reads it in the same turn.
- **Subagents**: Grok subagents appear as child threads.
- **Skills**: Grok skills appear in the composer's `$` menu.
- **Usage & limits**: Subscription limits in [Usage](./usage.md) require `grok login` (not `XAI_API_KEY` or custom endpoints).

## Troubleshooting

- **Provider check timeouts**: Startup checks in large directories can take 9–14 seconds. If discovery times out, set `SUPATERM_GROK_PROBE_TIMEOUT_MS=60000` in the server's environment and restart ([Provider check timeouts](./install.md#provider-check-timeouts)).
