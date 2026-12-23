# Diffs and workspace files

Review what an agent changed, read or edit workspace files, and send line-specific feedback to the agent without leaving the thread.

## Diff pane

On web and desktop, open the Diff pane in the right panel and choose what to compare from its source picker:

- **Changes**: everything on your branch compared with its base branch.
- **Uncommitted**: the current working-tree changes.
- **Latest turn** or **Turn**: the files one turn edited, committed, or fixed a conflict in. Files brought in by a pull, merge, or rebase during the turn are left out. Restoring a turn still returns the complete saved workspace.
- **Commits**: one of the newest 100 local commits on the branch. A merge commit shows its changes against its first parent.

Supaterm remembers your last choice of **Changes**, **Uncommitted**, or **Latest turn** on this device. A thread with its own selection keeps it. On web and desktop, right-click a file link in chat to open that file in the thread’s diff.

The pane's toolbar switches between stacked and split views, wraps long lines, hides whitespace changes or test files, and shows a file tree. Click into a diff and press `mod+f` to [search every file in it](./keybindings.md#find-in-a-diff).

In a [project with several repositories](./multi-repo-projects.md), use the repository picker next to the source picker to narrow the diff to one repository.

A commit link from a supported code host opens in the Diff pane when the thread's repository has that commit locally. `Cmd/Ctrl+Click` always opens it in your browser.

## Workspace files

Open a file from an agent's file link, the file picker, or the Diff pane to read or edit it. Saving edits over a remote connection requires the `filesystem:write` scope.

On web and desktop, a file link in the chat opens in a dialog, so the side panel keeps what it was showing. **Open in panel** moves the file beside the conversation, and folder links always open there. To open files in the panel every time, change **Settings → Chat → Open file links in**.

- Select lines in a source file and choose **Quote** to include that excerpt and its location in your next message.
- Code and JSON use syntax highlighting. Markdown, HTML, CSV, and TSV offer rendered and raw views. PDFs render as pages, and ZIP files open as a folder list.
- When a file is larger than the preview limit, select **Load anyway** to load it in full.
- Files outside the workspace open read-only.
- Edits save on their own. If an agent changes the same file while you edit it, Supaterm keeps both texts and asks which one to use.

## Inline review comments

Select lines in a diff or a workspace file to leave a review comment. Each comment lands in your composer as a chip, so you can collect feedback across several files and send it to the agent in one message.

## Diff settings

Set defaults in **Settings → Diffs & pull requests**:

- **Hide whitespace changes**: ignore whitespace-only edits.
- **Collapse diff files**: start each file collapsed.
- **Diff colors**: red and green, or blue and orange.
- **Open panels automatically** opens active subagents and linked pull requests, or **Changes** after edits to at least 3 files or 50 lines.
- **Open pull requests in Supaterm**: open pull request and commit links inside Supaterm instead of your browser.
