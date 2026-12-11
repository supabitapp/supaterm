# OpenCode

Run **OpenCode 2.0.18+** in Supaterm. Install and authenticate OpenCode on the server machine, then enable it in **Settings → Providers** (see [provider setup](./install.md#providers)).

## Move from OpenCode 1.x

Supaterm no longer runs OpenCode 1.x. The provider reports that 1.x is unsupported, and OpenCode threads cannot run until you move to OpenCode 2.

- OpenCode 2 ships as a separate package. Run `npm uninstall -g opencode-ai`, then `npm install -g @opencode/cli`, and refresh provider status. If Supaterm still finds 1.x, set **Binary path** to the OpenCode 2 executable.
- Do not run 1.x and 2.x side by side on the same machine. OpenCode 2 converts the shared database on first run. Existing 1.x threads continue on 2.x.

## Local or external server

- **Managed local server** (default): Leave **Server URL** empty. Supaterm starts OpenCode and secures it with its own generated password.
- **External server**: Set **Server URL** and **Server password** in provider settings. Supaterm uses only that configured password and does not read one from the environment.
- **Updating a local service**: When **Server URL** points to this machine's OpenCode background service (using its exact protocol, host, and port: `127.0.0.1` for `0.0.0.0`, `[::1]` for `[::]`, not `localhost`), Supaterm upgrades the CLI and restarts the service. Restarting interrupts running turns; set the service's variables with `opencode service set env <name> <value>`. Restart other servers yourself.

If a local server Supaterm started loses its connection, Supaterm waits for it to recover. If it cannot, send another prompt to resume the same OpenCode session.

## Compaction, approvals, and catalog refresh

- **Compaction**: Send `/compact` manually, or configure `compaction` (`auto`, `buffer`, `keep.tokens`) in `opencode.json`.
- **Approvals**: Follows [permission modes](./permission-modes.md); **Auto** behaves like **Supervised**. Allowing a request for the session covers matching requests for the rest of that OpenCode session only, not other threads. Plan mode uses OpenCode's `plan` agent.
- **Refreshing config**: Click **Refresh provider status** (web/desktop), or pull down the model list in thread settings (mobile), after auth or config changes. A local OpenCode server stops after 30 seconds without use, which clears its cached config; external servers may need a restart. Project-specific models in `opencode.json` load when you open that project's model picker.
