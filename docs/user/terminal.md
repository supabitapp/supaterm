# Terminal

Supaterm includes integrated terminals that run on the environment's host machine, with scrollback that persists across reconnects.

## Choose a shell

Set `SUPATERM_TERMINAL_SHELL` in the Supaterm server's environment to an executable name or full path (no quotes or arguments) to override the platform default shell for new terminals. If it cannot start, Supaterm tries its usual fallback shells. The setting belongs to the machine hosting the server, even when you connect from another device, and it does not affect agent commands or project setup and done scripts.

Example for Git Bash on Windows (run in PowerShell, then fully quit and reopen Supaterm):

```powershell
[Environment]::SetEnvironmentVariable('SUPATERM_TERMINAL_SHELL', 'C:\Program Files\Git\bin\bash.exe', 'User')
```

> Note: Use `bin\bash.exe`, not `git-bash.exe`, which opens a separate window. If the app still inherits the old environment, sign out of Windows and back in. Run the same command with `$null` to restore the default.

## Links that open a browser

When a command in a terminal on a Linux host opens a web page, such as `gh auth login --web` or a dev server's `--open`:

- **Desktop app on that host**: the page follows **Open links in** (**Settings → Browser**), which picks your default browser (the default) or a new tab in the thread's built-in browser.
- **Other hosts**, such as a server started with `supaterm` on a headless or remote machine: the page opens as a new tab in the thread's built-in browser, so you see it on web and mobile.

Pages that aren't `http` or `https`, such as local files, open in the host's default browser. Supaterm also prints the URL in the terminal, unless the command hides that output, so you can open it yourself if no page appears.

A `BROWSER` you set is kept, even an empty one. You can set it in your shell profile, in the environment that launches Supaterm, or in a provider instance's environment. If a provider instance removes `BROWSER`, it stays removed. Not available on Windows or macOS, or when the Supaterm data folder path has spaces or quotes. There, commands open pages as before.

## Scrollback and navigation

Each terminal retains up to **5,000 lines** and **8 MiB** of scrollback on the server, dropping the oldest output first. A client can show less than the server keeps.

| Action                     | macOS                              | Windows / Linux                              |
| -------------------------- | ---------------------------------- | -------------------------------------------- |
| Find in terminal           | `Cmd+F`                            | `Ctrl+Shift+F`                               |
| Scroll page up/down        | `Shift+PageUp` / `Shift+PageDown`  | `Shift+PageUp` / `Shift+PageDown`            |
| Jump to start / latest     | `Cmd+Shift+Home` / `Cmd+Shift+End` | `Ctrl+Shift+Home` / `Ctrl+Shift+End`         |
| Select all retained output | `Cmd+A`                            | `Ctrl+Shift+A` (`Ctrl+A` stays shell home)   |
| Paste                      | `Cmd+V`                            | `Ctrl+V` on Windows, `Ctrl+Shift+V` on Linux |
| Next / previous terminal   | `Cmd+Shift+]` / `Cmd+Shift+[`      | `Ctrl+Alt+]` / `Ctrl+Alt+[`                  |

Find starts at the newest match. Press `Enter` or `Shift+Enter` to move between matches and `Escape` to close Find.

The terminal's context menu also offers **Select all** and **Jump to latest**. Terminal cycling wraps through tabs and split panes, and **Next terminal** and **Previous terminal** are in the command palette and **Settings → Keybindings**.

On iPhone and iPad, long-press the terminal to paste or choose **Select Text**.

## Terminals the agent uses

In a full-access thread, the agent can open a terminal in the thread's terminal drawer for work you should see or keep using, such as a dev server, a test watcher or a REPL. The drawer opens to show it without moving your keyboard focus. Ask for it in your own words, for example "start the dev server so I can watch it."

You and the agent see the same session. Typing in a terminal the agent is driving takes control: the agent can still read it, but it cannot type there until you choose **Give agent control**. When a command asks for a password, the agent hands the terminal to you instead of asking in chat.

Terminals you open stay private to the agent. To let it read and type in one, choose **Give agent control** from that terminal's context menu, and type in it again to take control back.

## fish shell

Supaterm launches `fish` with `no-query-term` to avoid startup delays, which overrides universal `fish_features`. To keep custom flags or re-enable `query-term`, export `fish_features` in the environment that launches Supaterm. A shell export doesn't reach a desktop app opened from the Dock or Finder, and re-enabling queries can bring back the startup wait.
