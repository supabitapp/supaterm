# Projects with several repositories

A single Supaterm project can span several Git repositories, so one thread can read and change all of them. The project folder itself does not need to be a Git repository.

This fits three common setups:

- A plain folder that holds several repositories, such as `shop/api` and `shop/web`.
- A repository that works alongside others it depends on, anywhere on the machine.
- A repository with Git submodules.

## Discovery and configuration

A project covers every Git repository inside its folder. Supaterm looks one level down, plus one level deeper inside folders that are not repositories themselves, such as `src` or `packages`. It reads the disk each time, so a repository you clone there joins the project straight away and one you delete leaves it. Worktrees of other repositories are left out. **Settings → Projects → Repositories** shows what the project covers on each machine.

- **Add folders outside the project**: Use **Add folder** under **Repositories** on web and desktop, pick the folders a `.code-workspace` file in the project lists (web, desktop, and mobile), or run `supaterm project add <path> --track <folder>`. Added folders belong to one machine, and a project covers at most 128 folders. **Remove** never deletes files.
- **Leave a repository out**: Name it in the project folder's `supaterm.json`, relative to that folder. The file is checked in, so this applies on every machine.

```json
{
  "ignoreRepositories": ["vendor/big"]
}
```

- **Submodules**: Checked out when a worktree is created. If that fails, run `git submodule update --init` in the thread's folder. A changed submodule appears as its own repository with its own diff and Git actions, while the repository that holds it shows the updated pin.

## Review, commit, and open pull requests

- **Turn diffs**: A turn's diff covers every repository it changed. On web and desktop, the Diff pane's **Uncommitted**, **Changes**, and **Commits** sources read one repository at a time; pick it from the repository picker, which also lists repositories no turn has touched. See [Review turn changes](./source-control.md#review-turn-changes).
- To commit, push, or open a PR on web and desktop, [turn on Git actions](./source-control.md#show-git-actions) and expand a repository. If the list is hidden, turn on **Repositories** too. On mobile, open **Git controls**. Use **Other repositories…** to include untouched repos. PRs link under their own repository.

## Worktree threads

**New worktree** gives the thread its own folder laid out like the project, with a worktree on the thread's branch for each repository you choose.

- Choose repositories with the repositories control next to the workspace picker before you send. Every repository is included when the project covers eight or fewer; with more, none is until you choose. Repositories with no commits are left out.
- Bring another repository into a running thread from **Other repositories...** in the thread details panel or the mobile Git sheet.
- Each repository branches from the thread's base branch when it has a branch of that name, and from its own default branch otherwise. A plain folder has no branch picker, so on web and desktop you name the base branch at the bottom of the repositories control.
- In a plain folder, files outside your repositories are shared links to the originals, not copies. Editing one changes it for every thread.

### Custom worktree layout

If the default layout does not suit your project, for example because build output must be per thread or submodules need preparing, declare `worktreeLayout` in the project folder's `supaterm.json`:

```json
{
  "worktreeLayout": {
    "create": "./scripts/new-workspace.sh",
    "remove": "./scripts/remove-workspace.sh"
  }
}
```

`create` runs in the project folder with these environment variables:

| Variable                         | Value                                                      |
| -------------------------------- | ---------------------------------------------------------- |
| `SUPATERM_PROJECT_ROOT`          | The project folder.                                        |
| `SUPATERM_WORKTREE_ROOT`         | The empty folder to fill for this thread.                  |
| `SUPATERM_WORKTREE_PROJECT_PATH` | Where the project folder goes inside it.                   |
| `SUPATERM_WORKTREE_BRANCH`       | The thread's branch name.                                  |
| `SUPATERM_WORKTREE_BASE`         | The base branch, or empty when the thread has none.        |
| `SUPATERM_WORKTREE_REPOSITORIES` | The repositories chosen for the thread, one path per line. |

Requirements for layout commands:

- Create each checkout with `git worktree add` from its repository, on `SUPATERM_WORKTREE_BRANCH`. Supaterm refuses a clone or a checkout on another branch, and the thread does not start.
- `create` must cope with running again: it reruns when a thread's folder goes missing, when the branch already exists. A failed `create` is rolled back.
- `remove` is optional and runs before Supaterm removes what is left. It can run on a partly missing folder and should delete what `create` generated.
- One command runs at a time per project, and each has ten minutes.

This `sh` example gives a single-repository project a worktree with its submodules checked out. Commands run in `cmd.exe` on Windows, so write them for the shell of the machine the project is on.

```json
{
  "worktreeLayout": {
    "create": "(git worktree add \"$SUPATERM_WORKTREE_PROJECT_PATH\" \"$SUPATERM_WORKTREE_BRANCH\" 2>/dev/null || git worktree add -b \"$SUPATERM_WORKTREE_BRANCH\" \"$SUPATERM_WORKTREE_PROJECT_PATH\" ${SUPATERM_WORKTREE_BASE:-HEAD}) && git -C \"$SUPATERM_WORKTREE_PROJECT_PATH\" submodule update --init"
  }
}
```

#### Command approval and security

The first time you start a worktree thread in the project from web or desktop, Supaterm shows both commands in full, together with any [setup and done actions](./supaterm-json.md#approve-actions-that-run-by-themselves), and asks you to approve them all at once. Review, approve, or revoke each command under **Worktree layout** in the project's settings; approving needs a client that can use the terminal (`terminal:operate`). Approvals are stored on the environment and cover the exact command text, so a changed command in `supaterm.json` waits for a new approval. Changes to a script file the command runs do not ask again.

- Until a command is approved, worktree threads started from mobile, by an automation, or by an agent fail with a message that says so.
- Clients paired without `orchestration:operate` and `terminal:operate`, and threads started through a [linked environment](./remote-access.md#link-another-environment) below full access, get no worktree in a project that declares a layout.
- Agents never approve commands. A layout runs for an agent only when its thread is in **Full access**, and actions set to run on worktree creation are skipped for worktrees an agent asks for below Full access.
- Administrators can turn layout commands off with [`worktreeLayoutCommands`](./managed-policy.md#worktree-layout-commands).

## Rewind and limits

- **Rewind**: Restores the project folder and every repository with an earlier snapshot. Files in a plain project folder outside every repository, and repositories with no earlier snapshot, keep their current contents; the rewind names the repositories it skipped.
- **Limits**: Git actions run in one repository at a time. Only the project folder's `supaterm.json` is read, so setup scripts and actions inside its repositories are not picked up. The Diff pane's repository picker and the plain-folder base branch field are web and desktop only.
