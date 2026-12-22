# Project configuration (`supaterm.json`) and actions

Check a `supaterm.json` file into your repository root to share project actions, worktree defaults, an icon, and multi-repo settings with everyone who opens the repository in Supaterm.

## Inheritance order

Settings that `supaterm.json` can declare resolve in this order, and the first value that is not **Inherit** wins:

1. **Project override** in Settings
2. **Environment setting** in Settings
3. **`supaterm.json`** in the repository
4. **Built-in default**

See [Settings and project overrides](./project-settings.md) for choosing the project and environment you edit.

## Schema reference

Add `"$schema": "https://supaterm.com/schema/supaterm.json"` for editor autocomplete and validation:

```json
{
  "$schema": "https://supaterm.com/schema/supaterm.json",
  "iconPath": "assets/logo.svg",
  "defaultThreadEnvMode": "worktree",
  "worktreeSubmodules": "top-level",
  "worktreeSparsePatternsPath": ".supaterm/sparse-checkout",
  "ignoreRepositories": ["vendor/big"],
  "scripts": [
    {
      "name": "Setup",
      "command": "pnpm install",
      "icon": "configure",
      "runOnWorktreeCreate": true,
      "async": false
    },
    {
      "name": "Dev",
      "command": "pnpm dev",
      "icon": "play",
      "previewUrl": "http://localhost:3000",
      "autoOpenPreview": true,
      "stopOnDone": true
    },
    {
      "name": "Clean",
      "command": "cargo clean",
      "icon": "build",
      "runOnDone": true
    }
  ]
}
```

### Top-level fields

| Field                        | Values / Description                                                                                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iconPath`                   | Workspace-relative path to a project icon, checked before the icons Supaterm finds on its own.                                                                                                 |
| `defaultThreadEnvMode`       | `"local"` or `"worktree"`: where new threads start.                                                                                                                                            |
| `worktreeSubmodules`         | `"recursive"` (default), `"top-level"`, or `"none"`.                                                                                                                                           |
| `worktreeSparsePatternsPath` | Repository-relative path to a Git sparse-checkout pattern file in non-cone syntax (Git 2.35+). A missing pattern file fails the worktree instead of checking out everything.                   |
| `ignoreRepositories`         | Paths, relative to the project folder, of repositories to leave out of a [multi-repo project](./multi-repo-projects.md).                                                                       |
| `worktreeLayout`             | `{ "create": "...", "remove": "..." }` commands that build a worktree thread's folder. They need your approval; see [Custom worktree layout](./multi-repo-projects.md#custom-worktree-layout). |
| `scripts`                    | Up to 50 project actions (see below).                                                                                                                                                          |

## Project actions (`scripts`)

Actions in the file work in every client as soon as the project is open, and an edit applies to the next run. Run them from the thread details panel, or bind one with `script.<id>.run` in [keybindings](./keybindings.md).

> **These commands run without asking you first.** Actions with `runOnWorktreeCreate` or `runOnDone` run with your account's permissions on the machine that holds the project. Read `supaterm.json` before you add a repository you don't trust, and turn off its setup action before you check out a pull request you don't trust.

Supaterm reads the file in the project's main checkout, including changes you haven't committed. A copy on a thread's branch or worktree has no effect until it reaches that checkout. The command itself runs in the worktree, so `node scripts/setup.ts` runs that branch's `scripts/setup.ts`.

### Change or turn off an action

In **Settings → Projects → Actions**, actions from the file carry a **supaterm.json** badge:

- **Turn one off** with its switch. This applies to the project on that environment, for everyone who uses it.
- **Edit one** to save your own copy, which stops following the file. **Use supaterm.json** drops the copy again.
- **Add your own** next to them. A saved action replaces one in the file with the same name or command, so actions you imported in an earlier version appear once and keep your version.

A project has one setup action and one done action. When a saved action, or a default action of the environment, has that role, the file's action stays available to run by hand.

| Field                 | Description                                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                | Display name in the actions menu.                                                                                                                                                                                                     |
| `command`             | Shell command run in a Supaterm terminal at the project root.                                                                                                                                                                         |
| `icon`                | `"play"` (default), `"test"`, `"lint"`, `"configure"`, `"build"`, or `"debug"`.                                                                                                                                                       |
| `runOnWorktreeCreate` | Runs automatically when a new worktree is created. Skipped for worktrees an agent asks for below **Full access**.                                                                                                                     |
| `async`               | For `runOnWorktreeCreate` only: `true` (default) starts the agent while the script runs; `false` waits for the script to finish first.                                                                                                |
| `stopOnDone`          | Stops this action's terminal and child processes when its thread is marked Done.                                                                                                                                                      |
| `runOnDone`           | Runs in the thread's worktree each time the thread is marked Done; threads in the main checkout skip it. Done scripts run one at a time across the server. The terminal closes when the script succeeds and stays open when it fails. |
| `previewUrl`          | Opens this URL in the in-app browser when the script runs (desktop only).                                                                                                                                                             |
| `autoOpenPreview`     | Opens the browser panel at `previewUrl` as soon as the script starts.                                                                                                                                                                 |

If the file fails to parse, Settings says so and Supaterm ignores every action and icon it declares.

In multi-repo projects, only the project folder's `supaterm.json` is read. A `supaterm.json` inside one of its repositories is ignored.
