# Settings and project overrides

Supaterm separates device preferences, saved on each browser or device (such as Appearance, Confirmations, and browser profiles), from server settings, stored on each environment (such as Threads, Worktrees, and Source control & issues). Projects can override most server settings.

## Scope and inheritance

Use the **"Applying settings for …"** sentence at the top of Settings on web and desktop, or the filter in the Settings header on mobile, to choose which environments and project you are editing. Pages that only hold device preferences don't show it.

- **All environments**: Edits every connected environment at once. Offline environments keep their values, and a control shows **Mixed** where environments disagree until you pick one value. A model is saved only on the environments that have it.
- **Project scope**: Choosing a project edits its overrides on the selected environments without changing their defaults. Settings that cannot be overridden appear read-only. On mobile, **Use defaults** in a page removes that page's project overrides.
- **Inheritance order**: Project override → environment setting → [`supaterm.json`](./supaterm-json.md) in the repository → built-in default. Leave a setting on **Inherit** to defer to the next tier.
- **Layers icon**: Click it beside a server setting to see its inheritance chain on each selected environment, jump to projects that override it, or **Reset all** so they follow the environment again. Where environments disagree, the same menu groups them by value. **Apply to all** copies a group's value to every other connected environment.
- **Per-machine settings**: Providers and diagnostics show one environment at a time.
- **Per-project providers**: With a project selected in **Settings → Providers**, a provider's switch turns it on or off for that project only, in either direction. Running turns finish; no new turn there starts on a provider it turned off, including queued messages. Every other provider setting stays per machine.

## Pin and archive projects

- **Pin**: Pinned projects come first in the project pickers, the command palette, the sidebar's project filter, and mobile. Pin from a project's row in those lists, with **Pin project** in the command palette or **Settings → Projects**, or press `mod+alt+p` on a highlighted row.
- **Archive**: Archive a finished project in **Settings → Projects** (mobile: **Settings → Projects → Organize**). It leaves the pickers while its threads, settings, and files stay. Select **Unarchive** there, or add its folder again, to bring it back.
- Pinning or archiving a project that exists on several machines needs all of them connected.

## Project icons, actions, and repositories

- **Icons**: In **Settings → Projects**, choose an icon, emoji, monogram, or image for every checkout of the project, or **Automatic** to let Supaterm detect one again. A detected icon follows your theme when the project ships a version for each, such as `favicon.svg` and `favicon-dark.svg`. An image you choose here stays the same in both. Without an image, web and desktop show a two-character monogram from the project name, or its first character when the name starts with Chinese, Japanese, or Korean.
- **Actions**: Actions in the repository's [`supaterm.json`](./supaterm-json.md#project-actions-scripts) show up without an import. Add your own, or turn off one from the file, in **Settings → Projects → Actions**. When a project has several checkouts on one environment, pick one in the scope line to change only that checkout.
- **Multiple repositories**: See [Projects with several repositories](./multi-repo-projects.md).

## Worktree settings

Configure worktrees in **Settings → Worktrees**, as an environment default or a project override:

- **Branch naming**: Choose a static prefix (default `supaterm/`), the repository name as a prefix, a model-selected semantic prefix such as `feat/` or `fix/`, or custom instructions for the whole name. With a static or repository prefix, a thread or task that already has a title gets its branch name from that title. If generation fails, or the name is invalid or taken, the temporary branch name stays.
- **Start from remote**: On by default; new worktrees are based on the remote branch instead of your local one.
- **Submodules**: New worktrees initialize submodules recursively. Choose **Top level only** or **Skip** (or set `"worktreeSubmodules"` in `supaterm.json`) for repositories with heavy nested submodules.
- **Sparse checkout**: Set `"worktreeSparsePatternsPath"` in `supaterm.json` to a repository-relative file of Git sparse-checkout patterns (non-cone syntax, Git 2.35+). New worktrees check out only the matching files, and the first one turns on Git's `extensions.worktreeConfig`. Set **Submodules** to **Skip** if you don't want submodules initialized under excluded paths.
- **Worktree location** (per machine): Set an absolute path such as `D:\worktrees` or `~/worktrees` to store new worktrees outside the Supaterm home directory. Existing worktrees stay where they are, and cleanup covers both folders.
- **Fast worktree checkout** (per machine, off by default) prepares a worktree while you type on Windows and Linux. If you don’t send a message, Supaterm deletes the worktree after five minutes. On a Mac with Git 2.42 or later, Supaterm creates the first worktree with Git, then builds a cache in the background. Later worktrees can use APFS copy-on-write clones. If your worktrees are on a different volume from your Supaterm home folder, Supaterm keeps the cache in a hidden folder in your worktrees directory. Sparse checkouts and repositories with filters such as Git LFS still use Git. Keep external drives connected when you turn this off so Supaterm can delete their caches.
- **Projects inside another repository**: A project folder that sits inside a repository without being committed to it cannot start a worktree. Add the repository root as the project, or run `git init` in the folder and create an initial commit.

### Storage cleanup

Configure automatic worktree cleanup in **Settings → Worktrees → Cleanup**. Removing worktrees that are merged, unchanged, or left by deleted threads is on by default; inactive and Done cleanup stay off until you choose a number of days. Cleanup runs on the server at startup, when settings change, and hourly. Projects can set **Automatic worktree cleanup** to **Inherit**, **Off**, or **Custom**.

- **Triggers**: Days of inactivity, days after the thread is marked Done (`0` removes it at the next cleanup), merged pull requests (including GitHub squash and rebase merges into the default branch), or no commits beyond the default branch.
- **Safety**: Only Supaterm-managed worktrees are eligible, and active sessions prevent removal. When independent threads share a worktree, it is removed only once all of them qualify, and stays if they belong to different projects or branches. **Keep worktrees with local changes** defaults to **Uncommitted changes**, which protects tracked edits and untracked files but lets cleanup delete ignored files such as `.env` and build output when it removes the checkout. **Any local files** also protects ignored files except `node_modules`; **Edited tracked files** protects only tracked edits. Branches and thread history stay.
- **Kept worktrees**: When a worktree is due but stays for its local changes, cleanup still deletes what can be reinstalled or rebuilt: Git-ignored `node_modules` folders, and Git-ignored folders that the tool that made them tagged as a cache with `CACHEDIR.TAG` (such as Cargo's `target`). Every other file stays, including `.env`. With **Any local files**, only `node_modules` goes. An ignore rule must name the folder itself: a rule for its contents, such as `node_modules/*`, does not count. Folders that contain a Git repository stay, and so do installs that would free under 50 MB, such as pnpm packages that share disk space with the pnpm store. The thread shows a notice. Your setup script does not run again, so reinstall before you continue.
- **Delete worktrees with deleted threads**: Removes safe worktrees once their last thread is deleted. Turn it off to keep them.
- **Scratch folders**: The inactive and Done rules also apply to [threads without a project](./thread-sidebar.md#start-without-a-project). A folder is kept when it contains a Git repository or its thread has an enabled automation. Scratch files are not in Git, so deleted files cannot be recovered.
- **Continuing after cleanup**. Supaterm recreates each worktree on the branch or commit it last used when you send a message or [move the thread to another machine](./remote-access.md#continue-a-thread-on-another-machine). A [custom worktree layout](./multi-repo-projects.md#custom-worktree-layout) recreates all its worktrees on the thread’s branch.
- **Manual run**: Choose **Delete now** in **Settings → Maintenance**, then click again to confirm. The results show which worktrees were removed or kept and why, and list folders no thread uses, which cleanup never removes.
- **Artifacts and logs**: Browser captures and rotated logs have separate machine-wide retention periods in **Settings → Maintenance**. Expired capture links stop working.

## Keep the default branch current

**Settings → Source control & issues → Automatically pull** is on by default. It fast-forwards default-branch checkouts from their configured upstream and leaves your uncommitted edits and untracked files in place. It skips checkouts with local commits, another branch checked out, or no upstream.

If upstream also changed a file you edited, or adds one you already have, Supaterm pulls nothing and never stashes for you. Thread details name the files in the way on web and desktop, as does **Automatically pull** with the project selected in Settings. On mobile, look under **Pull latest** in the thread's Git sheet. Discard or stash those changes and pulling resumes.

## Quiet runs

A successful run with no reply can mark the thread **Done** without sending a notification. Supaterm leaves the thread in place if it is pinned, snoozed, watching a pull request, waiting for input or work, or has automatic completion turned off. In that case, an earlier result you haven’t opened keeps its **Done** label.

## Automations

Scheduled prompts live on the [Automations](./automations.md) page on web and desktop, and in **Settings → Scheduled tasks** on mobile.
