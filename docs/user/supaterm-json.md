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
| `iconPath`                   | Workspace-relative path to a project icon, checked before the icons Supaterm finds on its own. A version beside it, such as `logo-dark.svg` for `logo.svg`, is used in that theme.             |
| `defaultThreadEnvMode`       | `"local"` or `"worktree"`: where new threads start.                                                                                                                                            |
| `worktreeSubmodules`         | `"recursive"` (default), `"top-level"`, or `"none"`.                                                                                                                                           |
| `worktreeSparsePatternsPath` | Repository-relative path to a Git sparse-checkout pattern file in non-cone syntax (Git 2.35+). A missing pattern file fails the worktree instead of checking out everything.                   |
| `ignoreRepositories`         | Paths, relative to the project folder, of repositories to leave out of a [multi-repo project](./multi-repo-projects.md).                                                                       |
| `worktreeLayout`             | `{ "create": "...", "remove": "..." }` commands that build a worktree thread's folder. They need your approval; see [Custom worktree layout](./multi-repo-projects.md#custom-worktree-layout). |
| `scripts`                    | Up to 50 project actions (see below).                                                                                                                                                          |

## Project actions (`scripts`)

Actions in the file show up in every client without an import, and an edit applies to the next run. Run them from the thread details panel, or bind one with `script.<id>.run` in [keybindings](./keybindings.md).

### Approve actions that run by themselves

Only one action can run when a worktree is created and only one can run when a thread is marked Done. To run multiple commands at either point, put them in the same action.

Actions with `runOnWorktreeCreate` or `runOnDone` run with your account's permissions on the machine that holds the project, so Supaterm asks once per project, about all of them together, before the first one runs. It asks on web and desktop when you start a worktree thread, check out a pull request in a worktree, or mark a worktree thread Done:

- **Always run** lets them run from then on, for everyone who uses the project on that environment. When the text of one changes, Supaterm asks about them all once more and marks that one **Changed**.
- **Never run** turns them off for the project. Choose **Undo** in the message that follows, or turn them back on in Settings.
- **Not now** goes on without them and asks again next time.

You can also choose **Approve…** under **Settings → Projects → Actions from supaterm.json**. Approving needs a client that can use the terminal (`terminal:operate`). Until then, threads started from mobile, by an automation or by an agent start without the setup action. Actions you run yourself, and actions you saved in Settings, need no approval.

An approval covers the command, not the files it runs. With `node scripts/setup.ts`, a pull request's worktree runs the pull request's `scripts/setup.ts`, so turn the setup action off before you check out one you don't trust.

Supaterm runs them with `bash -c` (PowerShell on Windows), whichever shell you use, and they end with that process. They get the `PATH` from your login shell, but no aliases, functions or other variables from your shell's startup files, so set anything else a script needs in the script. A process it leaves in the background stops with it unless it detaches itself.

With `async` set to `false`, the chat offers **Skip script** once setup has taken a while. It stops the script and starts the agent in the same worktree, so whatever the script had left to do is not done.

While setup runs, and after it finishes, select a step to open its details, such as the branch and folder, or the setup command and its output. Select **Worktree ready** in the conversation to review the finished steps and how long each took. You can reopen the summary after leaving the thread.

A setup action that fails doesn't stop the thread. The agent starts anyway, and the chat shows **Worktree ready, setup script failed** with the script’s output when you expand the row. Supaterm doesn't try again, so once you fix the cause, run the action yourself or ask the agent to.

### Which file counts

Supaterm reads the file in the project's main checkout, including changes you haven't committed. A copy on a thread's branch or worktree has no effect until it reaches that checkout.

### Change or turn off an action

Open the project in **Settings → Projects**. The file's actions are under **Actions from supaterm.json**, and the ones saved in Supaterm under **Your actions**:

- **Turn one off** with its switch, or with **Turn off** in its editor while it still needs approval. This applies to the project on that environment, for everyone who uses it.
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
