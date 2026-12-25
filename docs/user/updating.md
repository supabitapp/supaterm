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

Turn on **Automatically update provider CLIs** (**Automatic updates** on mobile) in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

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

### Update refused: old service launcher

An app update replaces the server process, but an older background service launcher keeps running until the service restarts. Launchers from before `0.1.17-nightly.20261217.6373` (or launchers whose version cannot be verified) can damage the database if an update rolls back, so Supaterm refuses the remote update and leaves everything running unchanged.

#### If the error gives a `supaterm service restart` command

Your service definition already points to a safe launcher, and only the old launcher process is still running. Run the `supaterm service restart` command from the error on the server machine (keeping its `--base-dir` flag if shown), wait for the server to reconnect, and update from the app again. You do not need the manual steps below.

#### Manual update on the server

Use these steps when a restart is not enough or the running launcher could not be verified.

> **Warning:** This manual update path makes **no automatic database backup**. Do not skip the backup step below.

First, identify the Supaterm home directory (`<Supaterm home>`) and database path for the service:

- The default Supaterm home is `~/.supaterm` on Linux/macOS and `%USERPROFILE%\.supaterm` on Windows (`$HOME\.supaterm` in PowerShell).
- If the service uses a custom home, run `supaterm service status` or inspect the installed service definition:
  - **Linux**: Check `SUPATERM_HOME` in `systemctl --user cat supaterm.service` (`~/.config/systemd/user/supaterm.service`).
  - **macOS**: Check `SUPATERM_HOME` in `~/Library/LaunchAgents/com.supaterm.supaterm.service.plist`.
  - **Windows**: Check the `--base-dir` argument in the `supaterm-<domain>-<user>` task's action in Task Scheduler.
- The database is `<Supaterm home>/userdata/statev2.sqlite` (versions before `0.1.0` use `state.sqlite`).

Then follow these steps in order:

1. **Disconnect all Supaterm SSH environments for this home** on every desktop before stopping the service. Keep them disconnected on every desktop until recovery is complete, so a desktop SSH environment does not reconnect and start another server against the same database while the service is stopped. Regular SSH terminals can stay open.
2. **Stop the running service** while keeping its service definition installed:
   - If you started `__service-launcher` in the foreground, press `Ctrl-C` in its terminal.
   - **Linux**: Run `systemctl --user stop supaterm.service`. Keep the unit installed.
   - **macOS**: Run `launchctl bootout gui/$(id -u)/com.supaterm.supaterm.service`. Keep the plist (`~/Library/LaunchAgents/com.supaterm.supaterm.service.plist`).
   - **Windows**: Open Task Scheduler, find the `supaterm-<domain>-<user>` task (for `%USERDOMAIN%` and `%USERNAME%`), **disable** it, and then **End** it. Keep the task.
3. **Wait for both the launcher and server processes to exit completely** before touching the database:
   - **Linux**: Confirm `systemctl --user status supaterm.service` shows the service is inactive with no running processes.
   - **macOS**: Confirm `launchctl print gui/$(id -u)/com.supaterm.supaterm.service` reports that the service could not be found (plain `bootout` can return before shutdown finishes).
   - **Windows**: Confirm the task shows Ready/Disabled in Task Scheduler and no `supaterm.exe` process for this home is still running.
4. **Copy the database with its `-wal` and `-shm` files** (this path makes no automatic backup):
   - **Linux / macOS** (replace `~/.supaterm` with your `<Supaterm home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```sh
     mkdir -m 700 ~/supaterm-backup && cp ~/.supaterm/userdata/statev2.sqlite* ~/supaterm-backup/
     ```
   - **Windows (PowerShell)** (replace `$HOME\.supaterm` with your `<Supaterm home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```powershell
     New-Item -ItemType Directory "$HOME\t3-backup" -ErrorAction Stop | Out-Null
     Copy-Item "$HOME\.supaterm\userdata\statev2.sqlite*" "$HOME\t3-backup\" -ErrorAction Stop
     ```
   Use a new backup directory name if `supaterm-backup` already exists so you never overwrite an earlier backup or mix `-wal` files from different runs. Verify that the main database file and any `-wal` and `-shm` files beside it were copied.
5. **Run the update in a fresh terminal outside Supaterm** (a fresh PowerShell window on Windows):
   - **Linux / macOS**:
     ```sh
     supaterm update --yes --base-dir ~/.supaterm
     ```
   - **Windows (PowerShell)**:
     ```powershell
     supaterm update --yes --base-dir "$HOME\.supaterm"
     ```
   Replace `~/.supaterm` / `$HOME\.supaterm` with your `<Supaterm home>` so an outside shell's `SUPATERM_HOME` cannot redirect the update. Pass `--channel nightly` if this host tracks Nightly, or pass an exact release (`supaterm update <version> --yes --base-dir <Supaterm home>`).
6. **Check and repair the service**: With the updated `supaterm` CLI and the same `--base-dir`, check `supaterm service status --base-dir <Supaterm home>`. If the service is stopped, disabled, or missing (including on Windows after disabling the Task Scheduler task), run `supaterm service install --base-dir <Supaterm home>`. Once the service is running again, you can reconnect the Supaterm SSH environments from step 1.
