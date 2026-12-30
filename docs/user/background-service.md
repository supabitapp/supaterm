# Running Supaterm in the background

Run Supaterm as a background user service on Linux, macOS, or Windows so your host stays reachable without keeping a terminal open.

## Set up remote access

Run `supaterm up` to choose [remote access](./remote-access.md) and install or repair the service. Run `supaterm status` or `supaterm status --json` to inspect the configuration. This does not test connectivity. Use `supaterm service status` for service health and the log path, with `--json` for scripts.

- `supaterm up --relay --no-lan` enables Encrypted Relay and disables the LAN listener. `supaterm up --lan --no-relay` chooses direct access on a trusted network. A flag changes only the route it names. Existing services keep their current network behavior on upgrade.
- Changing LAN access restarts the service. Changing only Encrypted Relay applies live when the service is up to date. If setup also needs to update or repair the service, it asks before restarting. Clearing both choices leaves an installed service in place and skips installation on a new machine. Tailscale Serve and explicit host bindings are independent.
- For scripts, use `--no-input` to skip prompts and stop if setup needs a decision. On first setup, enable at least one route or pass `--yes` (`-y`) to accept the defaults. For example, `up --yes --no-lan` installs a relay-only service on a new machine. Passing only `--no-lan` or `--no-relay` leaves the service uninstalled. If a change requires restarting a running service, unattended setup stops before saving changes unless you pass `--yes`. Restarting interrupts running turns.
- For a custom home, pass the same `--base-dir <path>` to setup, status and pairing. If the system cannot run a background service, use the foreground command setup prints.

## Use the desktop app on the same computer

Only one server can use a Supaterm home at a time. If the service is already running when you open the desktop app, choose **Turn off and open**. This turns off **Settings → Environments → Local environment** and leaves the service running.

If your projects don't appear, run `supaterm pair` and add the link in **Settings → Environments**. To go back to the app's own server, run `supaterm service uninstall`, then turn **Local environment** back on.

## Manage the service

Install the `supaterm` CLI first ([Command line](./install.md#command-line)), then run these commands on the host machine:

| Task                                    | Command                                                               |
| --------------------------------------- | --------------------------------------------------------------------- |
| Install and start (or repair)           | `supaterm service install`                                            |
| Check status and log path               | `supaterm service status`                                             |
| Update to a newer release               | `supaterm update`                                                     |
| Restart                                 | `supaterm service restart`                                            |
| Stop and remove from startup            | `supaterm service uninstall`                                          |
| Remove service, launcher, and downloads | `supaterm uninstall` (keeps `~/.supaterm/userdata` and `service.env`) |

- Pairing codes are never written to logs. Run `supaterm pair` on the host to connect a device ([Remote access](./remote-access.md)).
- `supaterm update` asks before restarting, because a restart interrupts running turns, terminals, and remote clients. Pass `--yes` in scripts. If you answer no, the service keeps the old version until `supaterm service restart`. A server you started by hand keeps running; restart it yourself.
- Pin a version with `supaterm update 0.0.42`, switch tracks with `--channel nightly`, or downgrade with `--allow-downgrade`. `preview` is a maintainers' test track whose builds can be broken, so installing one asks for confirmation.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Supaterm home directory (`~/.supaterm/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
SUPATERM_PORT=3773
SUPATERM_HOST=127.0.0.1
```

- `supaterm up` saves the LAN choice as `SUPATERM_LAN`. An explicit `SUPATERM_HOST` takes precedence even with `--no-lan`. Remove that override and restart the service to use the LAN setting.
- `PATH`, `SUPATERM_HOME`, `SUPATERM_BOOT_SERVICE_UNIT`, and `SUPATERM_SERVICE_LAUNCHER_CONTEXT` cannot be overridden here.
- Run `supaterm service restart` after editing (and `chmod 600 ~/.supaterm/service.env` if it holds secrets). A missing file is ignored; any other read failure stops the service from starting.

## Platform support

- **Linux**: Requires systemd user services. Setup enables lingering so Supaterm starts at boot and survives logout, and prints a recovery command if that needs administrator rights. Agents and terminals run in their own systemd scopes, so when one exhausts memory only that agent is killed and its turn fails with "Killed: out of memory."
- **macOS**: Starts at login, stops at logout. Keep the Mac logged in and awake for unattended access. If agents or terminals can't read Desktop, Documents, or Downloads, [check Full Disk Access](#restore-full-disk-access-on-macos).
- **Windows**: Runs windowless via Task Scheduler (`supaterm-<domain>-<user>`) while signed in and restarts within a minute if it exits. Lock the screen instead of signing out for unattended access.

On macOS and Windows, installing over SSH while nobody is logged in can fail at the final start step; the service is still installed and starts at the next login.

## Restore Full Disk Access on macOS

The Mac signing identity changed in Supaterm 27.1.8. If you granted the background service Full Disk Access before this update, grant it again on the Mac running the service. The switch can still look on. Turning it off and back on won't restore access.

If you update on the Mac itself and restart the service, it loses access right away. If you postpone the restart or update remotely from the app, access can keep working until the service restarts or the Mac reboots. Grant access again before restarting, even if you didn't see a warning on an older installation.

Wait until no agent or terminal on that Mac needs access to protected folders. The service loses access while its entry is missing.

1. Open **System Settings → Privacy & Security → Full Disk Access**.
2. Select the old `supaterm` entry, click **−**, and confirm removal. Skip this step if there's no entry.
3. In a terminal on that Mac, run this command and copy the path it prints.

   ```sh
   plutil -extract ProgramArguments.0 raw ~/Library/LaunchAgents/com.supaterm.desktop.service.plist
   ```

4. In **Full Disk Access**, click **+**. Press **Command-Shift-G** in the file picker, paste the path, and press **Return**. Add `supaterm`. macOS may warn that the command-line program can bypass system protections. Read and acknowledge each risk, scroll down if needed, turn on access, and authenticate when prompted.

If the service hasn't restarted since the update, wait for running turns and terminals to finish, then run `supaterm service restart` on the Mac. If it already restarted, retry the command that failed. You don't need to restart it again.

The [desktop app](./browser-import.md#restore-full-disk-access-for-the-mac-app) has its own Full Disk Access entry.

## Keep the server responsive under memory pressure (Linux)

On Linux, agents run at lower priority than the server, but heavy memory use can still slow or stop it. Run as your normal user:

```sh
supaterm service protect
```

It previews the system changes, asks for confirmation and `sudo`, and optionally protects Tailscale and SSH too. Memory protection applies at once; run `supaterm service restart` for out-of-memory killer protection to take effect. `supaterm service status` reports whether protection is in place, and `supaterm service protect --undo` removes it.

When the host is in trouble, the sidebar (or a pill at the bottom of the thread
list on mobile) says so: **Low on memory** (this can happen before
memory runs out), **Almost out of disk space** (where Supaterm keeps its data and
worktrees), **Machine overloaded** (work waiting for a CPU), or **Disk I/O waits**
(some tasks are waiting for disk reads or writes).
A machine that is merely busy shows nothing. With several machines in trouble,
one notice covers them all. On Linux the warning names the agents using the most
memory or CPU, and you can force stop one there to free the machine for the
rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow
(on mobile, swipe the pill away to hide it until the problem clears). Hiding
lasts only on that device, and a different problem always shows. A notice hidden
until the problem clears also shows again if the problem comes back later, or if
no device was connected to that machine for a while. The thread warning icons
stay. If the environment cannot report when a problem started, the notice offers
only the timed choices and a swipe hides the pill for an hour.

To see CPU, memory, and disk readings for a thread's environment on web or desktop, enable **Machine load** under **Settings → Appearance → Thread details**.

## Troubleshooting

Run `supaterm service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Supaterm as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                            |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                                 |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status supaterm.service`, then run `supaterm service install`.                                               |
| `restart-pending`                      | Run `supaterm service restart` to switch to the newly installed version.                                                                         |

Without administrator access on Linux, run `supaterm serve` in a terminal and keep that session open. On macOS, check **System Settings → General → Login Items** if the service no longer starts at login.

## Reclaim database space

Supaterm removes old internal history on its own while it runs; conversations, diffs, and checkpoints are kept. Once history has been removed, an older Supaterm cannot use the database, so do not downgrade past that point.

To keep a large database small, turn on **Settings → Labs → Delete old tool calls** on each machine. Once the database passes 1 GiB, Supaterm permanently deletes tool calls, their output, and reasoning that nobody has needed for a while:

- **Subagents**: after 2 days without activity. The parent thread keeps the prompt and the answer.
- **Other threads**: after 30 days without activity.
- **Compacted threads**: 2 days after a compaction, long tool input and output from before it goes. The calls stay with the start and end of a long input, and commands keep the last 2,000 characters of their output.

Messages, answers, failed steps, checkpoints, rendered pages, side chats, and anything a live fork still shows stay. Turning it off stops the deletion but does not bring anything back. The provider's own session files are separate and are not changed.

With or without this setting, Supaterm shortens very long tool input and output when it saves them.

Supaterm automatically rebuilds older databases once so they can return unused space to disk. This happens the next time the server starts. If the background service is testing an update, cleanup waits until the next regular start. Keep Supaterm open while it shows progress. Opening another window or reconnecting to a running server won’t interrupt your agents.

If there isn’t enough free space, Supaterm skips the update and starts normally. If the database was rebuilt but search didn’t finish indexing, Supaterm retries indexing once at the next start. Use `supaterm doctor` to retry a failed repair.

Supaterm returns freed space to the disk in the background while you keep working. With 1 GiB or more to return, that takes minutes to a few hours. To get it back at once, use **Reclaim** in **Settings → Maintenance** on any client. It appears for a machine managed by the desktop app or background service. Supaterm on that machine goes offline for a few minutes, and running agents stop, so wait until your agents are idle.

For a server you started by hand, quit it (or the desktop app) and run on the host:

```sh
supaterm doctor          # Interactive repair (stops and restarts a background service)
supaterm doctor --dry-run
supaterm doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of about twice the data in use, both in the system temporary directory (`TMPDIR`, or `/var/tmp`) and beside the database. Large databases can take over an hour.
- `supaterm doctor` also names a settings file it cannot read. Use `--base-dir` for a non-default data directory.
