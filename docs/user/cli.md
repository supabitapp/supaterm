# CLI reference (`supaterm`)

The `supaterm` command runs and manages Supaterm servers, background services, remote access, threads, and diagnostics. Run `supaterm --help` to see every command, or `supaterm help <command>` for one of them. Server options such as `--port` are under `supaterm start --help`. You can also turn on [tab completion](./install.md#tab-completion).

See [Install Supaterm](./install.md#command-line) for installation, or try it without installing with `npx supaterm@latest`.

## Running and connecting

| Command                              | Description                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `supaterm [path]` / `supaterm start` | Start a foreground server and open the web app (optionally in a project directory).                                                                                            |
| `supaterm up`                        | Choose Encrypted Relay and LAN access and set up the background service (`--relay`, `--no-relay`, `--lan`, `--no-lan`, `--no-input`, `--yes`).                                 |
| `supaterm status`                    | Show service installation and remote access settings (`--json`).                                                                                                               |
| `supaterm serve`                     | Start the server without opening a browser and print pairing details (`--lan`, `--no-lan`, `--host`, `--port`, `--base-dir`, `--tailscale-serve`).                             |
| `supaterm app [path]`                | Open a directory as a project in the running desktop app. `supaterm app connection add "<invitation>"` accepts a link or four words.                                           |
| `supaterm pair`                      | Print a QR code, link, and four words when available (`--words` for words only). Uses Encrypted Relay by default (`--no-relay`, `--tailscale`, `--ttl`, `--label`, `--scope`). |
| `supaterm relay-client`              | Serve the browser client locally with an Encrypted Relay companion (`--port`).                                                                                                 |

See [Remote access](./remote-access.md) for pairing, the Encrypted Relay, and Tailscale HTTPS.

Run `supaterm mcp url` on the host to print the running server's MCP URL. The command uses a Tailscale Serve URL when it can verify that the route reaches the selected server. Use `--json` to print a JSON object with a `url` field. See [Outside agents](./outside-agents.md).

## Background service and updates

| Command                     | Description                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supaterm service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `supaterm update [version]` | Update `supaterm` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                              |
| `supaterm install`          | Install this version as the `supaterm` command. Run `supaterm service install` separately to install the background service.                        |
| `supaterm uninstall`        | Remove the launcher, background service, and downloaded versions. Keeps `~/.supaterm/userdata`.                                                     |

## Threads, projects, and workflows

| Command             | Description                                                                                                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supaterm thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `done`, `reopen`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Outside agents](./outside-agents.md). |
| `supaterm project`  | Manage projects on the host (`list [--json]`, `add <path> [--title] [--track <folder>]`, `remove`, `rename`).                                                                                                                      |
| `supaterm workflow` | Run and manage [workflows](./workflows.md) on the host (`start`, `list`, `show`, `questions`, `signal`, `withdraw`, `resume`, `cancel`, `hooks`, `store`).                                                                         |

## Environments, auth, settings, themes, and policy

| Command                | Description                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supaterm environment` | Short form: `supaterm env`. Name this environment on every device (`supaterm environment name "Big Box"`, `--reset`), or link other environments (`link <url> --pairing-code <code> --access <mode>`, `--from <file>`, `list`, `unlink`). |
| `supaterm fleet`       | Share access between your own computers, so each app pairs once ([Fleet](./remote-access.md#fleet)): `create`, `invite` (`--app`, `--label`, `--no-relay`), `join`, `list` (`--json`), `leave`, `remove`, `allow`, `forget`.              |
| `supaterm auth`        | Manage pairing tokens and bearer sessions for headless deployments (`pairing create/list/revoke`, `session issue/list/revoke`).                                                                                                           |
| `supaterm settings`    | Read and change server settings from the host (`list`, `list --json` for their values, `get <setting>`, `set <setting> <value>`).                                                                                                         |
| `supaterm theme`       | Manage server-published themes (`set`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                                                                            |
| `supaterm policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                                                                   |

## Diagnostics and maintenance

| Command                  | Description                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supaterm doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read.                                                                             |
| `supaterm browser setup` | One-time Linux host setup (Chrome sandbox, libraries, fonts) for Supaterm's headless browser.                                                                                          |
| `supaterm browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.                                                                               |
| `supaterm trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`). See [Diagnostics](./diagnostics.md).                                                                    |
| `supaterm triage`        | Launch Claude Code, Codex, or Antigravity in your terminal to investigate a Supaterm problem and draft an issue (`--agent`, `--model`, `--print`). See [Triage an issue](./triage.md). |

Run `supaterm usage limits` for cached quotas, `supaterm usage tokens` for daily token totals, or `supaterm usage cost` for estimated API-equivalent costs. Each command prints one JSON object for the running local server. See [Usage and limits](./usage.md#read-usage-from-the-cli) for date filters and report fields.
