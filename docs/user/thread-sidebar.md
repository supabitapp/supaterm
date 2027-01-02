# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so Supaterm blocks branch switches while one is running.

## Filter the thread list

On web and desktop, open **Thread list options → Show environment** and uncheck the environments you want to hide. Their threads and drafts disappear from the sidebar. Check **All environments** to show them again.

To show one project, use **Thread list options → Show project**. The active filter appears above the list; select its **×** to show every thread again.

The app remembers your choices on this device, and new environments appear by default. Hiding every environment that contains your selected project switches the filter to **All projects**.

## Start a thread

- **Web and desktop**: **New thread** starts in the current project, or in the one project the sidebar is filtered to. Otherwise you pick one.
- **Mobile**: **New thread** uses the filtered or last-opened project. Turn off **Settings → General → Use last project** to pick every time.
- **Defaults**: New threads inherit your last mode. See [how Supaterm chooses the model](composer.md#custom-models-and-defaults). Changing a draft's project resets its branch, workspace mode, and machine to that project's defaults. The prompt and a model you picked stay.

### Start without a project

Pick **No project** (`mod+alt+n` on web and desktop) to start a scratch thread in `~/.supaterm/scratch/<date>-<slug>-<id>`. Git controls are hidden, and deleting the thread leaves its folder on disk. Scratch threads are unavailable if your Supaterm data directory is inside a Git repo.

Choose **Turn into project** from the thread menu to keep the folder in place as a project. For version control, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

On web and desktop:

- **Background start**: `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread submits it and opens another draft with the same workspace mode and base branch.
- **Send and go to next**: The same shortcut in an idle thread sends and opens the next thread that is not Done, then a new thread after the last one. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (Git projects): `Shift`-click models in a new thread's model picker. Each model gets its own thread and worktree. With [thread groups](#thread-groups-beta) on, those threads join one group.

### Send feedback

Choose **Help → Send feedback** at the bottom of the sidebar or in the command palette (on mobile, **Settings → About → Send feedback**). Supaterm opens a **No project** thread for your report. Pick a provider, describe what happened, and send. The agent reads that machine's logs and state, checks the source, and can help you write a GitHub issue. It asks before it applies a fix or posts anything.

If the app cannot open, run `supaterm triage` on the affected machine. It starts Claude Code, Codex, or Antigravity there with the same instructions; pass `--agent` or `--model` to choose.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The conversation, its side chats and [subagents](./subagents.md), and its link follow you. Files stay in the folder where you left them, and the next message runs in the destination project folder. A side chat or subagent that is still working, or a subagent with its own worktree, blocks the move. To transfer files too, [move the thread to another machine](./remote-access.md#continue-a-thread-on-another-machine).

If a turn fails because its workspace folder is missing, restore the folder and choose **Check again**, or use one of these:

- **Change project folder** applies to every thread that uses the project folder. For a missing worktree, **Choose folder** changes only that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by Supaterm. Use **Move to project…** to attach it to a project again.

## Sidebar layout and organization

- **Drop files onto a thread** (web/desktop): Drag files onto a thread row to attach them to its composer.
- **Pin and reorder**: Pin a thread from its menu, or drag threads between **Pinned**, **Needs you**, and **Done**. Drag a thread from **Snoozed** to **Needs you** to wake it. On mobile, choose **Arrange threads** from a thread's menu. The pinned order syncs across devices. Pinned threads are never marked Done automatically.
- **Undo** (web/desktop): Unpinning, marking Done, snoozing, archiving, discarding a draft, or moving a thread to or from a [captain](./subagents.md#captains-beta) shows a 5-second **Undo** notice (`mod+z`; see [Keybindings](./keybindings.md)).
- **Titles**: Choose **Regenerate title** from a thread's menu, or set **Thread title instructions** in **Settings → Threads → Text generation** (global or per project).
- **Thread rows**: **Thread list options → Thread rows** (the filter button on mobile) switches between **Compact**, one line per thread, and **Detailed**, which adds a second. To choose what Detailed rows show, open **Settings → Appearance → Sidebar thread rows** and select **Customize** (web/desktop), or open **Settings → Thread rows** (mobile). On web and desktop, hover over a row for the details it leaves out.

### Sections

The thread list sorts threads by what they want from you:

- **Pinned**: Threads you keep at the top, even while they run.
- **Needs you**: Threads waiting for you to answer, read, or continue, and your unsent drafts. A green check marks a result you have not read. [Captains](./subagents.md#captains-beta) come first and stay here while their threads work.
- **Working**: Threads that are running (dashed circle) or waiting on subagents, side chats, watched PRs, or monitors (clock). The time counts from your message, or from when the wait began. Threads in a [group](#thread-groups-beta) stay with their group instead. A dev server the agent left running does not keep a thread here.
- **Snoozed**: Threads you put off, with the time left until they wake.
- **Done**: Threads you finished.

Select a section's name to fold or open it. **Working**, **Snoozed**, and **Done** start folded. The open thread stays visible in a folded section.

### Group the thread list

On web and desktop, **Settings → Appearance → Sidebar** brings together navigation visibility, thread and project grouping, project order, and row layout.

Use **Thread list options → Group by** to split **Needs you** into collapsible groups. The other sections stay shared, and [thread groups](#thread-groups-beta) stay whole above the split.

- **Project**: One group per project.
- **Date**: **Today**, **Yesterday**, and **Older**, by when each thread was last active.
- **Environment**: One group per machine.
- **None** (default): One **Needs you** list.

With **Project** on web and desktop, drag a project's header to reorder projects. To move an idle thread, drop it on another project on the same machine and confirm **Move to project**.

### Thread groups (beta)

A group keeps threads with a shared goal together in the sidebar, even across projects and machines. Turn on **Settings → Labs → Thread groups** for each machine, or **Settings → General → Beta: Thread groups** on mobile. Every client follows that machine's setting.

- **Add threads** (web/desktop): Choose **Add to group…** in the thread menu or its **Organize** submenu. Pick a group or type a name and choose **Create**. Select several threads first to add them together. **Move to group** and **Remove from group** change a grouped thread.
- **Add threads on mobile**: Long-press a thread and open **More** on iOS or **More → Organize** on Android.
- **Find a finished group**: The group picker hides groups whose threads are all Done. Reopen a thread to list its group again. Typing a hidden group's name creates a separate group.
- **Collapse a group** by selecting its heading. Outside **Snoozed** and **Done**, a collapsed group shows its most urgent thread status. Each device remembers which groups you opened or closed.
- **Start a thread in a group**: Choose **New thread in group** in the group's **⋯** menu. When the group spans projects or machines, pick where the thread starts.
- **Drag** (web/desktop): In **Pinned** and **Needs you**, drop a thread between a group's threads or on its collapsed heading to add it, or drag it out to remove it. Drag the heading to move the whole group.
- **Act on the group**: Open its **⋯** menu, right-click the heading, or long-press it on mobile. Pin, Done, reopen, snooze, and wake apply to the threads under that heading. A group with threads in several sections has a heading in each. **Unpin group**, **Edit group**, and ungroup reach the whole group, including threads hidden by filters. A group snoozes only when every thread under the heading can.
- **While a group works**: A group stays in place even when all its threads are running. The number beside **Needs you** leaves running threads out.
- **Threads an agent starts**: A thread started by another thread joins its group, or both join a new group. A fork joins the group of the thread you forked. Subagents, side chats, and delegated tasks do not join groups. A thread you take out stays out.
- **Ask an agent**: Agents can read each thread's group, add or remove threads on this machine and linked machines, and choose an icon.
- **Snoozed groups**: If all open threads in a group on this machine are snoozed, a thread you add inherits the latest wake time. Threads waiting for your input stay awake.

While the setting is off for a machine, its threads list as normal and its agents cannot see or change groups. The groups return when you turn it back on. Threads on a machine with an older server cannot join a group until you update it.

## Done, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                       |
| ----------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Done**    | Task is done for now | Moves to **Done**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnDone: true`).      |
| **Snooze**  | Defer until later    | Moves to **Snoozed** until wake time (thread keeps working in the background). Wakes early on approvals, questions, errors, or new messages. |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and automations) until unarchived.   |

On web and desktop, `Cmd/Ctrl+Shift+D` marks the open thread Done, or reopens it if it is already Done. **Reopen thread** returns it to active work.

Deleting a thread also deletes its side chats and subagents, and stops commands its agent left running, such as a dev server. Deleting a captain [deletes the threads it runs](./subagents.md#stop-or-delete-a-captain).

> Tip: If an automation posts into a thread, mark it Done instead of archiving. Archiving makes each run fail.

### Automatic completion

- **Rules**: By default, a thread is marked Done after 7 days of inactivity or when [its PR](#link-a-pull-request) merges or closes, even while your apps are closed. Active work, pending questions or approvals, monitors, and PR watches prevent it. Change the rules in **Settings → Threads**, including **Keep threads with an open PR**. You can also ask an agent to merge a PR and keep the thread open.
- **Per-thread override**: Right-click the thread in the sidebar or select its title above the chat, then choose **Automatic completion → Never** to exempt a single thread. **Follow settings** returns it to the rules.
- **Drag to mark Done** (web/desktop): Press and drag up or down from a thread's **Done**, **Reopen**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline**: Marking Done or snoozing while the environment is offline queues the change (**Pending**, or **Waiting to sync** on mobile) and sends it on reconnect. If the thread changed there in the meantime, that change wins.
- **Worktree cleanup**: Turn on **Run in the thread's worktree when the thread is marked Done** for a project action (or set `"runOnDone": true` in [`supaterm.json`](./supaterm-json.md#project-actions-scripts)), such as `cargo clean`, to reclaim disk space from worktree threads.

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** has no wake time. Approvals, questions, errors, and new messages still wake the thread early, or choose **Wake thread**.

## Link a pull request

The server automatically links the open PR for each thread's branch, even while your apps are closed. On web/desktop, right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it.

Merging or closing a PR can mark the thread Done if you opened it there, checked it out there, or linked it yourself, and for other PRs in the same stack. A PR the agent links for context does not. While any linked PR is open, merging or closing another PR cannot mark the thread Done. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

When an agent launches a dedicated thread to review a PR, that PR can mark the review thread Done even in a separate worktree. A fork keeps the PR link but not this rule.

## Find and reference work

- Press `Cmd/Ctrl+K` to search threads across connected environments by title, branch, PR, project, or message. Put an exact phrase in quotes. Choose a message snippet to open the thread at that message. On mobile, use thread list search or press `Cmd+K` on iPad.
- **Best match** ranks results by relevance. To see the latest matches together, choose **Best match** in the palette footer or press `Cmd+S` on Mac and iPad or `Ctrl+S` on Windows, Linux, and Android. **Newest first** uses thread activity for title matches and the time of the matching message for snippets. Use the same control to switch back.
- On mobile, choose **Search order** in the thread list options. Your choice is saved on the device and shared through connected environments where you can edit settings.
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a thread link that pastes into any composer as a thread chip. Use **Copy link** in the thread menu (or **Copy thread** on mobile) to force a thread link, or **Copy other → Thread ID** for scripts and the `supaterm` CLI.

## Pin messages

Pin messages you want to return to, such as an agreed plan. Pins are saved with the thread, up to 50 per thread. Agents can read and add them.

On web and desktop, hover over a message and select the pin button. Turns with pinned messages get a blue mark in the turn list at the left edge of the chat. Hover over a mark to preview its pins, or select it to jump there. The pin button below the marks opens all pins, where you can jump to a message or unpin it. In a narrow window or a one-turn thread, the pin button is in the thread header instead.

On mobile, long-press the copy button under your message or tap the pin under an agent response. In the thread header, open **Pinned messages** and select a message to jump to it.

## Usage limits, subagents, and thread details

- **Usage limits**: When a provider hits a rate or usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**, or turn on the defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**). A thread set to resume continues early if its usage readings show the used-up limit clearing. If the provider refuses a scheduled resume without giving a new reset time, Supaterm retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the thread to cancel the next retry.
- **Limits in delegated work**: A delegated task can wait up to five minutes for a known reset. For longer waits, the parent receives the limit and reset time. Marking the parent Done or archiving it prevents automatic retries of its local subagents, but a **Resume at reset** choice on the child still applies. Cancel a task you've replaced so it stays stopped.
- **Limits in workflow steps**: Steps follow the [workflow's](./workflows.md) retry policy. You can still choose **Resume at reset** on a specific step.
- **Subagents**: Expand the work duration to follow delegated work. On mobile, tap the agent count to open **Agents**. Stopping a parent thread also stops its delegated subagents. See [Subagents and delegation](./subagents.md).
- **Running dev servers** (web/desktop): The thread details card lists local servers started by the thread's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (not on Windows).
- **Customize thread details**: Right-click the thread details card or open **Settings → Appearance → Thread details** to show, hide, or reorder rows. [Git actions](./source-control.md#show-git-actions) is hidden by default on web and desktop. Turn on **Agent tasks** to see the agent's current step.

## Hide tagged threads while recording

Ask an agent to tag a thread, for example "Tag this thread private." Set the environment's `hiddenThreadTags` setting to the tags to hide, such as `["private"]`, then run `supaterm settings set hideTaggedThreads true` on that environment before recording. Its tagged threads, with their side chats and subagents, disappear from thread lists until you set it back to `false`.

## Open threads side by side

On web and desktop, show up to four threads at once.

- **Open**: Choose **Split right** or **Split down** from the thread’s **…** menu, then pick a thread. You can also drag a thread from the sidebar onto an edge of the chat, right-click it and choose **Open to the side**, or choose **Open a thread on the right** or **Open a thread below** in the command palette.
- **Subagents, side chats, and [linked machines' threads](./remote-access.md#read-a-linked-machines-threads)** open in a pane beside your thread by default. Change this in **Settings → Chat → Open subagents and side chats in**. Hold `Cmd`/`Ctrl` while clicking (or middle-click) to use the other view.
- **Arrange**: The pane you last clicked is focused; shortcuts and palette actions apply to it. Drag a pane by its header grip to move or swap it, and drag the dividers to resize. Each pane's **...** menu splits it again or closes the other panes.
- Click **×** in a thread’s header to close its pane. Reopen a closed pane with `mod+shift+t`.

### Use tools alongside chats

The right panel follows the chat you click, and each thread remembers its own tabs. Use the top-right panel button to hide or show it.

To see two tools at once, open both with **+**. Drag a tab to an edge of the panel, or right-click the tab and choose **Split right** or **Split down**. To combine them again, drag a tab back to the other tab bar.

You can keep a terminal in the right panel alongside a separate [terminal drawer](./terminal.md) below a chat.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**. Then choose **Pop out into window** from the thread's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`.

- A pop-out shows one thread with its thread details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no thread list.
- To bring a thread back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the thread, and leaves the main window where it is. A running turn and open terminals continue.
- Links to other threads, new threads, Settings, and the command palette open in the main window, unless that thread has a pop-out of its own.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a thread without adding to its history. A side chat starts with the thread's context, folder, model, and permissions while the thread keeps working.

- **Start**: Send `/side <question>` or `/btw <question>`, or choose **Start side chat** in the command palette. On web and desktop it opens in its own pane beside the thread and follows the thread when you switch away and back.
- If there's only room for one side chat pane, opening another takes its place unless the pane holds an unsent draft. Click the title next to **Context from** to bring back a closed parent.
- **Ask about a passage** (web/desktop): Select text in an assistant message or an HTML preview in the chat and choose **Ask in side chat**. A new side chat opens with the selection quoted in its composer; nothing is sent until you send it.
- **Find later**: Listed above the thread's composer, and under **Side chats** in thread details on web and desktop. Side chats are hidden from the sidebar and search.
- To **reference a side chat**, choose **Add to chat** in its pane on web or desktop. On mobile, long-press the side chat above the main thread's composer and choose **Add to message**. You can also `@`-mention its title. External OpenCode servers cannot read thread references.
- **Promote** makes a side chat a full thread that shows in the sidebar. On web and desktop it then fills the workspace; reopen the closed panes to bring the split back.
- Side chats stay in their original project. To continue in another project, fork the side chat, then move the new thread. Use `/fork` for the latest completed reply or **Fork from this response** for an earlier one. On web and desktop, **Context from** links back to the thread that supplied the side chat's context.
- **Lifecycle**: Side chats stay until you delete or promote them. Deleting or archiving the thread deletes or archives its side chats.
