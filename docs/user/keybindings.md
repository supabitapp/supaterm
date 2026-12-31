# Keybindings

Customize keyboard shortcuts in **Settings → Keybindings** on web and desktop. That page lists every available command ID and default binding.

To free a default shortcut, choose **Unassign** from its row menu (**Reset to default** restores it).

> Note: `mod` means `Cmd` on macOS and `Ctrl` on Windows and Linux, including GNOME, KDE Plasma, Niri, and Hyprland.

## Common composer shortcuts

| Action                      | Default         | Notes                                                                                                                                                                            |
| --------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start / finish dictation    | `ctrl+m`        | `Esc` discards. See [Voice input](./voice-input.md).                                                                                                                             |
| Opposite queue/steer action | `mod+Enter`     | Uses the non-default follow-up behavior while a turn runs.                                                                                                                       |
| Start thread in background  | `mod+Alt+Enter` | Also `mod+Enter` in a new thread; opens a fresh draft immediately. In an existing thread, sends and starts a new thread.                                                         |
| Send and go to next thread  | `mod+Enter`     | In an idle thread, opens the next thread that is not Done; stays for a draft begun during a turn, queued messages, or background work. Add `Shift` if sending needs `mod+Enter`. |
| Send first queued message   | `Ctrl+Enter`    | Empty or unfocused composer on Windows/Linux, or once stopped; `mod+Shift+Enter` also works while typing. Steers, or starts a turn.                                              |
| Pick model                  | `mod+shift+m`   | `mod+shift+up/down` switches providers inside the picker.                                                                                                                        |
| Pick host / environment     | `mod+shift+h`   | Bind **Composer: Cycle Host** to step without a menu.                                                                                                                            |
| Pick effort                 | `mod+shift+e`   | Use `ctrl+shift+,` to decrease effort or `ctrl+shift+.` to increase it without opening the picker. Use Control on Mac too.                                                       |
| Pick permissions            | `mod+shift+a`   |                                                                                                                                                                                  |
| Pick workspace mode         | `mod+shift+x`   | `mod+shift+l` reuses the previous worktree directly.                                                                                                                             |
| Pick Git branch             | `mod+shift+g`   |                                                                                                                                                                                  |

Configure whether `Enter` sends or requires `mod+Enter` in **Settings → Chat → Send shortcut** (`Shift+Enter` always inserts a newline). These composer bindings take priority over the send shortcut.

In the model picker, type to search across providers. Use `Up` and `Down` to highlight a model, then `Enter` to select it. Press `Shift+Tab` or `Left` from an empty search to focus the providers. Use `Left` and `Right` to move between providers and `Enter` to browse one. To return to search, press `Up` if the search field is above the providers or `Down` if it’s below.

## Copy pull request and thread references

- `mod+shift+c`: Copies the open PR's URL, or copies the thread itself (it pastes into a composer as a thread chip) when no PR is open.
- `mod+shift+k`: Copies the open PR's `#number`.

Remap under **Copy Link or Thread** and **Copy Number** in **Settings → Keybindings**.

## Switch threads and find files

Press `mod+p` to switch threads. The picker follows the sidebar’s order and groups, including the same numbered shortcuts. Type to search across groups, including collapsed ones. The numbers then follow the results. Press `Enter` to open the selected thread. Use `mod+k` to include commands and message matches. While searching, press `mod+s` to switch between **Best match** and **Newest first**. Press `mod+alt+p` to pin or unpin the current thread.

Press `mod+shift+p` to find a file by name or `mod+shift+f` to search file contents.

## Find

- **Current thread** (`chat.find`, default `mod+f` outside terminals and previews): Searches all messages and plans in the thread (requires an up-to-date server). Use `Enter` / `Shift+Enter` to step through matches and `Esc` to close.
- **PDF or Markdown preview** (`preview.find`, default `mod+f`): Searches the loaded document while the preview has focus.
- **Browser page** (`preview.find`, default `mod+f` in a desktop browser tab): Searches the open page. If a page handles `mod+f` itself, use the browser's **⋮** menu or the command palette. Not supported in web clients or streamed browser tabs.

### Find in a diff

Click into a diff or a PR's Code tab and press `mod+f` to search every file in it, including folded files and hidden unchanged lines. A match in a folded file opens it. This shortcut is not configurable. Very large uncommitted diffs only search files loaded so far.

## Hardware keyboards on iPad and Android

Press `Cmd+P` on iPad or `Ctrl+P` on Android to switch threads. Add `Shift` to open the current thread’s files. Add `Option` on iPad or `Alt` on Android to pin or unpin the thread.

- **iPad**: `Cmd+1`–`Cmd+9` open the first nine visible threads. Hold `Cmd` to see each thread's number; the numbers stay put until you let go, even if new activity reorders the list. `Cmd+K` opens the command palette (prefix with `>` for actions only); `Cmd+Shift+H` moves a new thread to the next machine. `Cmd+Option+O` opens **Arrange threads**. `Return` sends (`Shift+Return` for newline; `Cmd+Return` for the opposite follow-up). Change Return behavior in **Settings → Keyboard**.
- **Android**: `Ctrl+K` opens the command palette. `Ctrl+1`–`Ctrl+9` open threads the same way, and holding `Ctrl` shows their numbers. `Ctrl+Alt+O` opens **Arrange threads**. Same composer Return behavior using `Ctrl` instead of `Cmd`. The on-screen keyboard's Return always inserts a newline.

## Edit the configuration file

Keybindings are stored on the environment's machine at `~/.supaterm/userdata/keybindings.json` as a JSON array:

```json
[
  { "key": "mod+g", "command": "terminal.toggle" },
  { "key": "mod+shift+g", "command": "terminal.new", "when": "terminalFocus" }
]
```

New default bindings are added on startup without overwriting customized commands. Invalid rules are ignored and listed at the top of **Settings → Keybindings**, where you can see what is wrong and remove them. An unparseable file falls back to defaults.

### Rule shape and key syntax

Each rule requires `key` and `command`, plus an optional `when` condition. Project scripts use `script.{id}.run` (e.g. `script.test.run`).

Join modifiers and keys with `+` (`mod`, `cmd`/`meta`, `ctrl`/`control`, `alt`/`option`, `shift`).

### When conditions

Available context keys: `terminalFocus`, `terminalOpen`, `previewFocus`, `previewOpen`, `rightPanelOpen`, `modelPickerOpen`, `projectPickerOpen`, `hostPickerOpen`, `branchPickerOpen`, `usagePageOpen`, `composerFocus`, `draftThreadRoute`, `turnRunning`, `composerEmpty`, `editableFocus`, `textSelected`, `paneClosable` (threads side by side and the focused pane has no right panel open), `isMac`, `isWeb`, `isDesktop`. Unknown keys evaluate to `false`.

Combine with `!`, `&&`, `||`, and parentheses:

```json
{ "key": "mod+j", "command": "terminal.toggle", "when": "terminalOpen && !terminalFocus" }
```

> Tip: `mod+1`–`mod+9` jump to threads, or to choices in an open model, project, host, or branch picker (`mod+0` picks **No project**). They default to `isDesktop` so they don't hijack browser tabs. Remove that condition in Settings if you want them on web.

## Precedence

The last matching rule in `keybindings.json` wins, even across different commands. Place more specific rules after general ones.

## Commands with special behavior

- `thread.stop` interrupts the running turn with `ctrl+c` (including on macOS) or `Escape`. Both skip terminals and previews. When text is selected, `ctrl+c` still copies. `Escape` dismisses open menus, dialogs and Find first, and leaves text inputs alone unless the composer is empty.
- `thread.popout` opens a thread in its own desktop window or brings it back. Enable **Settings → Labs → Thread pop-out windows** and assign a shortcut to use it.
- `thread.sideChat`: Opens an empty side chat beside the focused thread (unbound by default).
- `chat.citeSelection` cites selected text in an assistant reply. Assign a shortcut in **Settings → Keybindings** to use it.
- `thread.regenerateTitle`: Regenerates the focused thread's title (unbound by default).
- `thread.toggleRead` (unbound by default): Marks the focused thread's latest result read or unread.
- `thread.undo` (`mod+z`): Undoes recent sidebar actions (unpin, mark Done, snooze, archive, discard draft) within 5 seconds, including consecutive actions of the same kind.
- `navigation.back` (`mod+[`) / `navigation.forward` (`mod+]`): Moves through visited pages.
- `conversation.previousTurn` (`alt+arrowup`) / `conversation.nextTurn` (`alt+arrowdown`): Jump to the previous or next prompt in the open thread, like the minimap arrows, when focus is outside a text field.
- `pane.focus.1`–`pane.focus.4` (`mod+alt+1`–`mod+alt+4`) and `pane.close` (`mod+w`): Work when [threads are side by side](./thread-sidebar.md#open-threads-side-by-side).
- `thread.approve`, `thread.decline`, `composer.submit`, `composer.toggleFastMode`, and `conversation.scroll*`: Unbound by default; a [Codex Micro](./codex-micro.md) uses them.
- On desktop, `Ctrl+Tab` (`thread.next`) and `Ctrl+Shift+Tab` (`thread.previous`) cycle through the sidebar in the same order as `mod+1` through `mod+9`. Browsers reserve these shortcuts for tabs.
- To switch by visit history, assign shortcuts to `thread.recent.next` and `thread.recent.previous` in **Settings → Keybindings**. With a Ctrl shortcut, hold Ctrl to see the list, press Tab to move, then release Ctrl to open the selected thread. Press Escape to cancel.
- `chat.new` / `chat.newLocal` / `chat.newWithoutProject` (`mod+alt+n`): Start new threads using your [new-thread defaults](./thread-sidebar.md#start-a-thread) or [without a project](./thread-sidebar.md#start-without-a-project).

## Reserved and platform shortcuts

- `mod+w` (desktop) closes the focused terminal, the selected range of right-panel tabs, or the active tab, then the focused side-by-side pane. It never closes the window. On web, browsers intercept `mod+w`. Rebind `rightPanel.close` and `terminal.close` to a shortcut such as `alt+w`.
- `mod+shift+t` reopens the most recently closed tab or side-by-side pane that fits. If a pane won't fit, widen the window or make room and try again. Browser tabs reopen as fresh sessions. Rebind on web if your browser intercepts it.
- Keep `!terminalFocus` when remapping shortcuts that shouldn't intercept terminal input. `sidebar.toggle` ignores `Ctrl+B` inside terminals so `tmux` keeps its prefix (`Cmd+B` still works on macOS).
