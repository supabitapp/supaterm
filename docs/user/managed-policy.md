# Managed policy

A managed policy lets an administrator set defaults, lock settings, and restrict capabilities (such as maximum permission mode, allowed providers, or remote access) for every user on a machine. The Supaterm server enforces the policy for all connected clients (desktop, web, and mobile).

## Roll out a policy

1. Author a JSON policy (see [Write a policy](#write-a-policy)). Do **not** include secrets—all local users can read the policy.
2. Validate it with the same Supaterm version: `supaterm policy check policy.json`.
3. Deploy via MDM/GPO or a file to [one supported location](#where-the-policy-goes).
4. Restart Supaterm on the machine (policies load at startup only).
5. Verify with `supaterm policy show`.

## Write a policy

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "supportUrl": "https://it.example.com/supaterm",
  "settings": {
    "defaultRuntimeMode": { "value": "approval-required", "locked": false },
    "enableAgentBrowserAccess": { "value": false, "locked": true }
  },
  "limits": {
    "maxRuntimeMode": "auto-accept-edits",
    "clients": ["desktop", "local-browser"]
  }
}
```

`schemaVersion` and `organization` are required. Locked controls display your organization name and optional `supportUrl` in Settings. Supaterm refuses a policy with a key it does not know, because that key might be a restriction this version cannot enforce.

## Where the policy goes

Use **one** source per machine (having both a native policy and a policy file prevents Supaterm from starting):

| OS          | Native policy                                                                       | Policy file (admin-writable only)                   |
| ----------- | ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| **macOS**   | Device configuration profile for `com.supaterm.desktop`                             | `/Library/Application Support/Supaterm/policy.json` |
| **Windows** | GPO template or `Policy` (`REG_SZ`) under `HKLM\SOFTWARE\Policies\Supabit\Supaterm` | `C:\Program Files\Supaterm\policy.json`             |
| **Linux**   | —                                                                                   | `/etc/supaterm/policy.json`                         |

- **macOS profile**: Generate `macos/supaterm.mobileconfig` with `supaterm policy templates <dir> --policy policy.json` (or `plutil -convert xml1 -o com.supaterm.desktop.plist policy.json`). Deploy as a single device profile (profiles cannot represent `null`; use a policy file if needed).
- **Windows GPO**: Generate `windows/supaterm.admx` and `windows/en-US/supaterm.adml` with `supaterm policy templates <dir>`, import into `PolicyDefinitions`/Intune under **Computer Configuration → Administrative Templates → Supaterm**, set **Organization**, run `gpupdate /target:computer /force`, and restart Supaterm.
- **Windows registry**: Set `Policy` (`REG_SZ`) to single-line JSON (do not mix with GPO template values).

## Host the policy remotely

Deploy a pointer once, then change the policy by replacing one file on a web server:

1. Create a signing key: `openssl genpkey -algorithm ed25519 -out key.pem`, then `openssl pkey -in key.pem -pubout`. Keep `key.pem` private.
2. Sign the policy and publish the result at an `https` URL that needs no sign-in and does not redirect: `supaterm policy sign policy.json --key key.pem --url https://it.example.com/supaterm.jwt > supaterm.jwt`.
3. Deploy this pointer in any location above, except the Windows GPO template: use the registry `Policy` value or the policy file there. It cannot hold `settings` or `limits` of its own. `supaterm policy check` on the pointer confirms that the published policy works.

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "remote": {
    "url": "https://it.example.com/supaterm.jwt",
    "publicKeys": ["-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"]
  }
}
```

Supaterm downloads the policy every time it starts. If it cannot download or use it, it applies the last copy that worked. With no such copy, it **refuses to start**, so make sure each machine can reach the URL the first time.

To start without restrictions in that case instead, add `"required": false` to `remote`. Do not use this when the policy is a security control: the saved copy is in the user's home folder, so a user who deletes it and blocks the URL gets around the policy.

Supaterm also accepts any earlier policy you signed for the same URL, including an old saved copy that a user puts back while blocking the URL. To retire one, sign with a new key and remove the old key from the pointer.

To change the signing key, deploy both public keys in `publicKeys`, publish a policy signed with the new key, then remove the old one. Versions without remote policy support refuse to start with a pointer, so update Supaterm first.

## Check what the server loaded

Run `supaterm policy show` as the user running Supaterm to inspect the installed policy, fingerprint, and whether the running server has loaded it. In a script, use `supaterm policy show --json` and check `server.status`: `current`, `outdated` (restart to apply the policy), `not-running`, or `not-reported` (a server too old to say). After any policy change or removal, restart the desktop app, run `supaterm service restart`, or restart a server you run with `supaterm serve`. Removing a policy restores the user's own saved settings.

> Note: Supaterm **refuses to start** if a policy is unreadable, invalid, uses unknown keys from a newer version, or conflicts with another policy source. The desktop app then shows the server's error for users to send you. Always validate with `supaterm policy check` and upgrade Supaterm before deploying newer keys.

## Settings

Run `supaterm policy settings` to list every manageable path from `settings.json` and its default.

- `"locked": false` sets a default (users can override).
- `"locked": true` enforces the value across Settings, project overrides, and the command line. `supaterm settings set` with the locked value succeeds without changing anything, so boot scripts that set the same values keep working.

Key constraints:

- Lock `worktreeCleanup` together with `storageCleanup` worktree rules.
- Locking `defaultProjectScripts` also turns off the actions repositories declare in `supaterm.json`. Lock it to `[]` to allow no project actions.
- `observability` (OTLP endpoints) cannot be managed by policy.
- `defaultRuntimeMode` cannot be broader than `limits.maxRuntimeMode`.
- Lock `providerInstances.<id>` as a whole, or pin per-driver fields under [`limits.providers.instances`](#providers).
- A locked object also locks the fields you leave out, at their defaults. This includes fields a later version adds.

## Limits

Limits are restrictions users cannot change anywhere. Each is optional.

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "limits": {
    "maxRuntimeMode": "auto-accept-edits",
    "clients": ["desktop", "local-browser", "remote"],
    "relay": false,
    "browserCookieImport": false,
    "previewTunnel": false,
    "webhookTasks": false,
    "worktreeLayoutCommands": false,
    "providers": {
      "allowedDrivers": ["claudeAgent", "codex"],
      "instances": {
        "claudeAgent": {
          "locked": true,
          "environment": [{ "name": "CLAUDE_CODE_USE_BEDROCK", "value": "1" }]
        }
      }
    },
    "updates": { "mode": "auto", "feedUrl": "https://updates.example.com/supaterm/" }
  }
}
```

### Permission modes

`maxRuntimeMode` caps all threads (`approval-required`, `auto-accept-edits`, `auto`, or `full-access`; see [Permission modes](./permission-modes.md)). Threads above the cap cannot run until lowered; side chats, scheduled tasks, and agent-started threads stay within the same cap.

When `maxRuntimeMode` is set, users cannot modify provider launch settings (binary path, launch arguments, home, plugin and command paths, server URL, or environment variables)—pin required values (including absolute `binaryPath`s so user `PATH` entries can't shadow them) in `providers.instances`. Leave `acpRegistry` out of `allowedDrivers` if you don't want users adding arbitrary ACP Registry agents.

### Clients and the Encrypted Relay

`clients` allows any subset of `desktop`, `local-browser`, and `remote` (keep `desktop` on desktop machines). A headless server on loopback reached through the relay needs `["local-browser", "remote"]`.

- Omitting `remote` revokes paired devices, refuses relay pairing, turns off the Encrypted Relay, and keeps the server on this machine. The desktop app turns off **Network access** and **Tailscale HTTPS** and brings back each user's choice once the policy allows it. At startup the server turns off Tailscale Serve routes that forward to it, and it refuses to start on a network address, with `--tailscale-serve`, or while such a route remains.
- Set `"relay": false` to disable the Encrypted Relay while allowing network and Tailscale access.
- To keep everyone on your own relay, run an iroh relay and lock `irohRelayUrls` (and `publicRelayEnabled`) in `settings`:

```json
"settings": {
  "irohRelayUrls": { "value": ["https://relay.example.com/"], "locked": true },
  "irohLookupUrl": { "value": "https://lookup.example.com/pkarr", "locked": true },
  "publicRelayEnabled": { "value": true, "locked": true }
}
```

Include `irohLookupUrl` if you also run [your own pairing lookup service](./remote-access.md#use-your-own-pairing-lookup-service). Otherwise omit it to keep using Supaterm's service for pairing words.

The older `ws://` and `wss://` relays are gone. A policy that locks `publicRelayUrl` to its own relay and sets no `irohRelayUrls` still loads, but the Encrypted Relay stays off, so its machines never move to Supaterm's relays.

Built-in Tailscale is gone. A policy that still manages `tailnet.*` settings loads, those entries are skipped, and the rest of the policy applies.

See [Remote access](./remote-access.md) for the relay and Tailscale.

### Worktree layout commands

`worktreeLayoutCommands: false` disables `supaterm.json` `worktreeLayout` `create`/`remove` commands, including ones a person approved before. Missing thread folders are restored as plain checkouts, and new worktrees that need a layout command fail.

### Other capabilities

- Set `webhookTasks` to `false` to block incoming webhooks for [automations](./automations.md) and [workflows](./workflows.md). The server rejects deliveries with HTTP 403 even when Workflows is enabled in Labs.
- `browserCookieImport: false`: Disables importing cookies from other browsers ([Import browser sessions](./browser-import.md)). Cookies imported earlier stay until cleared.
- `previewTunnel: false`: Disables remote `localhost` tunneling and port forwarding (streams tabs instead).
- `linkedEnvironments: false`: Disables [linked environments](./remote-access.md), including existing links: Supaterm stops reading, waiting on, or interrupting threads through them and stops checking whether linked machines are reachable. Users can still unlink and revoke access. Policies that lock the older `linkedEnvironmentsEnabled` setting to `false` keep working and mean the same.
- `mcpGateway: false`: Leaves [MCP](./tools.md) sign-in to the agents, and starts Supaterm's command servers with every Claude session. Policies that lock the older `mcpGatewayEnabled` setting to `false` keep working and mean the same.

### Providers

- `providers.allowedDrivers`: Allowlist of driver IDs (`codex`, `claudeAgent`, `cursor` (Grok Build), `opencode`, `githubCopilot`, `antigravity`, `fx`, `kiro`, `pi`, `muse`, `acpRegistry`). Others disappear from the model picker.
- `providers.instances`: Sets (`"locked": false`, fills only empty fields) or locks (`"locked": true`) `binaryPath`, `launchArgs`, and `environment` across all instances of a driver (for example Bedrock or gateway variables). Locking `codex` disables **Connect with ChatGPT**; locking `opencode` disables an external **Server URL**.

### Updates

- `mode`: `"auto"` or `"off"` (when updates are managed externally).
- `feedUrl`: Set the URL of your update mirror. Keep channel manifests, installers and Mac update ZIPs at its root. Put CLI archives and `SHA256SUMS` under `v<version>/`. The desktop app, `supaterm update`, and remote server updates use this mirror.
- `allowNightly: false`: Disables the nightly channel.

For Mac mirrors, use `latest` for stable and `nightly` for nightly. Before mirroring a release with two Mac manifests, serve the last release on that channel with only one. Every Mac must first run a version that accepts both signing teams. The first compatible versions are stable 27.1.1 and nightly `26.12.5-nightly.20261223.437`.

Then publish `<channel>-mac-48P5P2982K.yml` as `<channel>-mac.yml` alongside the files it lists. The plain Mac manifest in a release with both files points outside the mirror to an older release.

Provider CLI updates follow the `enableProviderUpdateChecks` setting, not `updates`; lock it to `false` to stop them (this also stops model catalog updates).

## What a policy does not cover

- **Provider CLIs**: Restrict underlying CLIs with their own managed settings (e.g., Claude Code managed settings).
- **WSL**: Managed Windows desktop disables its WSL environment; a server started manually inside WSL reads `/etc/supaterm/policy.json` in that distro.
- **Local admins / port forwarding**: Administrators can modify policies or Supaterm binaries, and users can still port-forward loopback sockets with external tools. Use OS/MDM controls for binary integrity and network isolation.
