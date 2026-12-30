# OpenCode

Run **OpenCode 2.0.18+** in Supaterm. Install and authenticate OpenCode on the server machine, then enable it in **Settings → Providers** (see [provider setup](./install.md#providers)).

## Move from OpenCode 1.x

Supaterm no longer runs OpenCode 1.x. The provider reports that 1.x is unsupported, and OpenCode threads cannot run until you move to OpenCode 2.

- OpenCode 2 ships as a separate package. Run `npm uninstall -g opencode-ai`, then `npm install -g @opencode/cli`, and refresh provider status. If Supaterm still finds 1.x, set **Command** to the OpenCode 2 executable.
- When you steer an active turn in OpenCode 2, Supaterm asks OpenCode to move blocking shell commands and eligible Code Mode scripts to the background. OpenCode can then read your message while the work continues. Queuing a message leaves the work in the foreground.
- Do not run 1.x and 2.x side by side on the same machine. OpenCode 2 converts the shared database on first run. Existing 1.x threads continue on 2.x.

## Local or external server

- **Managed local server** (default): Leave **Server URL** empty. Supaterm starts OpenCode and secures it with its own generated password.
- **External server**: Set **Server URL** and **Server password** in provider settings. Supaterm uses only that configured password and does not read one from the environment.
- **Updating a local service**: When **Server URL** points to this machine's OpenCode background service (using its exact protocol, host, and port: `127.0.0.1` for `0.0.0.0`, `[::1]` for `[::]`, not `localhost`), Supaterm upgrades the CLI and restarts the service. Restarting interrupts running turns; set the service's variables with `opencode service set env <name> <value>`. Restart other servers yourself.

If a local server Supaterm started loses its connection, Supaterm waits for it to recover. If it cannot, send another prompt to resume the same OpenCode session.

## Compaction, approvals, and catalog refresh

- **Compaction**: Send `/compact` manually, or configure `compaction` (`auto`, `buffer`, `keep.tokens`) in `opencode.json`.
- **Background compaction**: Turn on **Settings → Labs → Background compaction** to have OpenCode 2.3.1+ prepare a summary before the context fills up. Preparing a summary uses tokens even if you never need it. The switch takes effect the next time Supaterm starts the OpenCode server. It leaves running sessions alone and respects `compaction.background: false` and `compaction.auto: false`. If you set **Server URL**, configure background compaction on that server instead.
  - If Supaterm can't parse `OPENCODE_CONFIG_CONTENT`, for example because it contains an unquoted `{env:CONFIG}` substitution, it passes the value to OpenCode unchanged. Background compaction can stay on even with Labs off. To disable it, set `compaction.background` to `false` in OpenCode's configuration.
  - On OpenCode 2.1.4 through 2.3.0, only OpenCode's experimental `background_compaction` flag controls this feature. Earlier versions lack it. Upgrade to 2.3.1 or later to use the Labs switch.
- **Approvals**: Follows [permission modes](./permission-modes.md); **Auto** behaves like **Supervised**. Allowing a request for the session covers matching requests for the rest of that OpenCode session only, not other threads.
- **Refreshing config**: Click **Refresh provider status** (web/desktop), or pull down on **Settings → Providers** (mobile), after upgrading OpenCode outside Supaterm or changing auth or config. A local OpenCode server stops after 30 seconds without use, which clears its cached config; external servers may need a restart. Project-specific models in `opencode.json` load when you open that project's model picker.
