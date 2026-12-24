# Updating Supaterm

Supaterm clients and servers can run on different machines and must share a compatible orchestration protocol. Use the sidebar update button to update them together or update a single server in Settings.

## Update everything at once

On a machine that is always on (up about 22 hours a day for two of the last three days), the desktop app and the Supaterm background service download updates for their current track in advance. On other machines, such as laptops and new installs, updates download when you choose to update. Preparing an update leaves the app and server running. Choose when to install it, since restarting can interrupt work. Nightly builds can download several times a day. The desktop app also waits for you when Windows or NetworkManager marks the connection as metered.
Click the update button at the bottom of the sidebar (web or desktop) to update outdated providers, behind servers, and the desktop app in one step. On Nightly, the number on the button is how many desktop releases you are behind; a `+` means there may be more.

- Hover to preview what will update; click while it runs to view per-machine progress or **Retry** failures.
- The confirmation lists machines it skips (offline or manual-only) and how many running threads the restarts will interrupt and resume.
- Choose **Later** on the desktop restart countdown to restart when ready.
- A server installed with the `supaterm` command stays on its release channel. Run `supaterm update --channel nightly` on its host to switch it.

## Switch between Stable and Nightly

In the desktop app, change **Settings → About → Update track** to switch connected machines together. Threads, settings, and data stay.

- Moving a background service to an older Stable release requires running `supaterm update --channel stable --allow-downgrade` on that host. The target release still has to support your database. Older releases can drop data they don't know, such as linked issues, from threads they open.
- A switch is blocked if the machine's database has schema changes the target track doesn't support yet. macOS desktop apps must switch on that Mac.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is on by default. After an update, crash, or reboot (once Supaterm starts again), supported active threads resume automatically, and threads waiting on subagents or monitors are woken and told that background work stopped.

- Threads waiting for your approval, answer, or secret, and threads that are archived, snoozed, or Done, are not resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.
- Terminal commands may still be interrupted, and threads without saved provider resume state need a new message.

## Update a connected server manually

For a saved server, open **Settings → Environments**. For the primary server, open **Settings → Sharing & access**, select the primary machine, and look for **Version** under **Network & server**. The available action depends on how the server runs.

| Action                    | What happens                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Update**                | Updates a background service remotely. A desktop-hosted server closes and relaunches the desktop app on its host.            |
| **Copy update command**   | Run the copied command on the host to update an installed `supaterm` command or global npm install, then restart the server. |
| **Copy relaunch command** | Stop an `npx` server and relaunch it with the copied command and your usual options.                                         |
| Update the desktop app    | Shown when only the desktop app on that machine can update the server.                                                       |

On the host itself, run `supaterm update <version>`, then `supaterm service restart` if you declined the restart prompt. Restart a server you started by hand with your usual options, such as `--host` or `--tailscale-serve`. Each server checks releases through its own npm, Homebrew, or pnpm, using that machine's registry and proxy settings.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. Enable **Provider update checks** in **Settings → Maintenance** to fetch model catalog updates.

Turn on **Automatically update provider CLIs** in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile; **Check for updates** finds the latest release on that environment's channel. A provider's own page in **Settings → Providers** can also install a recommended version and copy the update command.
- Update the mobile app through the App Store or Google Play. Background updates apply the next time you leave the app and keep drafts and queued messages.
- When a newer store release has been out for about half a day and your device has not installed it, the thread list offers it. Tap **Update** to open the store, or swipe the notice down to hide that release; **Settings → About** keeps the link.

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once, confirm you updated the host machine (not just the client), and check that only one server owns the Supaterm home directory.
- **The app asks you to update on the server machine.** An older background service can roll back an update while the database is still upgrading. Supaterm leaves the server running if it detects that risk. Use a terminal outside Supaterm on the server machine for this update. The server will be offline during the upgrade.
  1. Stop the background service. On Linux, run `systemctl --user stop supaterm`.
  2. Back up the database named in the message and any matching `-wal` and `-shm` files. The local update does not make a backup.
  3. Run the command from the message (`supaterm update --yes --base-dir <Supaterm home>`). You can follow progress in `userdata/logs/boot-service.log` under your Supaterm home. Once the upgrade finishes, you can use the app for future updates.
- **Desktop restarted on the old version**: Supaterm tells you the update did not apply and won't retry on its own. Use the update button on that machine.
- **Desktop won't start**: If the recovery window reports an incompatible migration history, open the build that last wrote to the database or install a compatible update. Select **Update** if available. Use **Copy details** for a bug report.
