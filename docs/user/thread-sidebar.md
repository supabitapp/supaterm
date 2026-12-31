# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so Supaterm blocks branch switches while one is running.

## Filter the thread list

On web and desktop, open **Thread list options → Show environment** and uncheck the environments you want to hide. Their threads and drafts disappear from the sidebar. Check **All environments** to show them again.

To show one project, use **Thread list options → Show project**. The active filter appears above the list; select its **×** to show every thread again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

## Start a thread

- **Web and desktop**: **New thread** starts in the current project, or in the one project the sidebar is filtered to. With no current project, it opens **New thread in...** so you can pick one.
- **Mobile**: **New thread** uses the filtered or last-opened project. Turn off **Settings → General → Use last project** to pick every time.
- **Defaults**: New threads inherit your last mode. See [how Supaterm chooses the model](composer.md#custom-models-and-defaults). Branch and workspace mode come from your configured defaults. Changing a draft's project resets its branch, workspace mode, and machine to that project's defaults; the prompt and a model you picked stay.

### Start without a project

Threads don't require a project. Pick **No project** (or press `mod+alt+n` on web/desktop) to start a scratch thread in `~/.supaterm/scratch/<date>-<slug>-<id>`.

- Deleting a scratch thread leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch threads are unavailable if your Supaterm data directory itself is inside a Git repo).
- Choose **Turn into project** from the thread menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/desktop): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/desktop): Press the same shortcut in an existing idle thread to send and open the next thread in the list that is not Done. After the last thread, it opens a new thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/desktop, Git projects): `Shift`-click models in a new thread's model picker to select several. Sending starts a separate thread and worktree for each model. With [thread groups](#thread-groups-beta) on, those threads join one new group named after the prompt, or the draft's group when you started it from one.

### Send feedback

Choose **Help → Send feedback** at the bottom of the sidebar or in the command palette (on mobile, **Settings → About → Send feedback**). Supaterm opens a **No project** thread for your report. Pick a provider, describe what happened, and send. The agent reads that machine's logs and state, checks the source, and can help you write a GitHub issue. It asks before it applies a fix or posts anything.

If the app cannot open, run `supaterm triage` on the affected machine. It starts Claude Code, Codex, or Antigravity there with the same instructions; pass `--agent` or `--model` to choose.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, Supaterm pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by Supaterm. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

- **Drop files onto a thread** (web/desktop): Drag files from your computer onto any thread row to open it and attach them to its composer.
- **Pin and reorder**: Pin a thread from its menu, or drag threads between **Pinned**, **Needs you**, and **Done**. Drag a thread from **Snoozed** to **Needs you** to wake it. On mobile, choose **Arrange threads** from a thread's menu. The pinned order syncs across devices. Pinned threads are never marked Done automatically.
- **Undo** (web/desktop): Unpinning, marking Done, snoozing, archiving, or discarding a draft shows a 5-second **Undo** notice (`mod+z`; see [Keybindings](./keybindings.md)).
- **Titles**: Choose **Regenerate title** from a thread's menu, or set **Thread title instructions** in **Settings → Threads → Text generation** (global or per project).
- **Thread rows**: **Thread list options → Thread rows** (the filter button on mobile) switches between **Compact**, one line per thread, and **Detailed**, which adds a second. To choose what Detailed rows show, open **Settings → Appearance → Sidebar thread rows** and select **Customize** (web/desktop), or open **Settings → Thread rows** (mobile). On web and desktop, hover over a row for the details it leaves out.

### Sections

The thread list sorts threads by what they want from you:

- **Pinned**: Threads you keep at the top.
- **Needs you**: Threads that stopped and wait for you to answer, read, or continue, and your unsent drafts. A green check marks a result you have not read.
- **Working**: Threads that are running or waiting on subagents, watched PRs, or monitors. A thread stays here while any of its side chats is working. Threads in a [group](#thread-groups-beta) stay with their group instead. A dashed circle means the agent is running, and a clock means it is waiting. The time beside it counts from your message, or from when the wait began. Threads return to **Needs you** when they finish, fail, or need input. A dev server the agent left running does not keep a thread here.
- **Snoozed**: Threads you put off, with the time left until they wake. It shows only while something is snoozed.
- **Done**: Threads you finished.

Select a section's name to fold or open it. **Working**, **Snoozed**, and **Done** start folded. The open thread stays visible in a folded section. Pinned threads stay in **Pinned** while they run.

### Group the thread list

On web and desktop, **Settings → Appearance → Sidebar** brings together navigation visibility, thread and project grouping, project order, and row layout.

Use **Thread list options → Group by** to choose how **Needs you** is split into collapsible groups. Pinned, Working, Snoozed, and Done stay shared, and [thread groups](#thread-groups-beta) stay whole above the split. Each group lists its most recent activity first, and a folded group shows what its threads want from you.

- **Project**: One group per project.
- **Date**: **Today**, **Yesterday**, and **Older**, by when each thread was last active.
- **Environment**: One group per machine.
- **None** (default): One **Needs you** list.

With **Project** on web and desktop, drag a project's header to reorder projects. To move an idle thread, drop it on another project on the same machine and confirm **Move to project**.

### Thread groups (beta)

Thread groups are off by default. Turn on **Settings → Labs → Thread groups** for each machine, or **Settings → General → Beta: Thread groups** on mobile. Web, desktop, and mobile all follow that machine's setting. A group keeps threads with a shared goal together in the sidebar, even across projects and machines.

- **Add threads** (web/desktop): Choose **Add to group…** in the thread menu or its **Organize** submenu. Type to find a group, or choose **Create** to make one with that name. Select several threads first to add them together. **Move to group** and **Remove from group** change a grouped thread.
- **Add threads on mobile** by long pressing a thread and opening **More** on iOS or **More → Organize** on Android. Pick a group or create one. Use the same menu to move the thread or remove it from the group.
- **Add to group** and **Move to group** hide groups whose threads are all Done. Reopen a thread to list its group again. Typing a hidden group's name creates a separate group.
- **Collapse a group** by tapping or clicking its heading. Snoozed and done groups start collapsed. Outside **Snoozed** and **Done**, a collapsed group shows its most urgent thread status beside its name or count. Working and waiting threads take priority over unread results. The group's name stands out when the status shown needs you. The open thread stays visible. Each device remembers which groups you opened or closed.
- **Start a thread in a group**: Choose **New thread in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group spans projects or machines, pick where the thread starts.
- **Drag** (web/desktop): In **Pinned** and **Needs you**, drop a thread between a group's threads or on its collapsed heading to add it, or drag it out to remove it. Drag the heading to move the whole group. Groups appear above ungrouped threads in **Needs you**, and above the projects, dates, or environments when the list is split.
- **While a group works**: A group stays in place, even when all its threads are running. The number beside **Needs you** leaves running threads out, so it can show 0. This is the same for every **Group by** option.
- **Act on the group**: Right-click the heading or open its **⋯** menu (web/desktop), or long press the heading or tap its **⋯** (mobile). You can pin, mark Done, reopen, snooze, wake, or ungroup, or choose **Edit group** to change its name and icon. Pin, Done, reopen, snooze, and wake apply to the threads under that heading. A group with threads in several sections has a heading in each. **Unpin group** in **Pinned** unpins every pinned thread in the group, also those hidden by filters or snoozed. Edit and ungroup reach all of the group's loaded, unarchived threads. A group snoozes only when every thread under the heading can.
- **Threads an agent starts**: A thread started by another thread joins its group; if the first thread has no group, both join a new group named after it. A fork joins the group of the thread you forked. Subagents, side chats, and delegated tasks do not join groups. A thread you take out of a group stays out.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this machine and on linked machines. Agents can also choose an icon for a group.
- Grouped rows follow your thread row settings.
- If all open threads in a group on this machine are snoozed, a thread you add inherits the latest wake time. Threads waiting for your input stay awake.

While the setting is off for a machine, its threads list as normal and its agents cannot see or change groups; the groups return when you turn it back on. Use web or desktop to start a thread in a group, drag threads, or add multiple threads at once. Threads on a machine with an older server cannot join a group until you update it.

## Done, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                       |
| ----------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Done**    | Task is done for now | Moves to **Done**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnDone: true`).      |
| **Snooze**  | Defer until later    | Moves to **Snoozed** until wake time (thread keeps working in the background). Wakes early on approvals, questions, errors, or new messages. |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and automations) until unarchived.   |

On web and desktop, `Cmd/Ctrl+Shift+D` marks the open thread Done, or reopens it if it is already Done. **Reopen thread** returns it to active work.

> Tip: If an automation posts into a thread, mark it Done instead of archiving. Archiving makes each run fail.

### Automatic completion

- **Rules**: By default, environments mark threads Done after 7 days of inactivity or when [their PR](#link-a-pull-request) merges or closes, even while your apps are closed. Work in progress, pending questions or approvals, monitors, PR watches, and background work the agent is waiting on prevent it. Configure the rules in **Settings → Threads** (per environment or **All environments**), including **Keep threads with an open PR**. You can ask an agent to merge a PR and keep the thread open. With the built-in merge tool, that PR stays linked and its merge cannot mark the thread Done, even if the agent wakes later. The inactivity rule still applies.
- **Per-thread override**: Right-click the thread in the sidebar or select its title above the chat, then choose **Automatic completion → Never** to exempt a single thread. **Follow settings** returns it to the rules.
- **Drag to mark Done** (web/desktop): Press and drag up or down from a thread's **Done**, **Reopen**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline**: Marking Done or snoozing while the environment is offline queues the change (**Pending**, or **Waiting to sync** on mobile) and sends it on reconnect. If the thread changed there in the meantime, the environment's state wins.
- **Worktree cleanup**: Turn on **Run in the thread's worktree when the thread is marked Done** for a project action (or set `"runOnDone": true` in [`supaterm.json`](./supaterm-json.md#project-actions-scripts)), such as `cargo clean`, to reclaim disk space from worktree threads.

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a thread snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake thread** to bring a thread back early.

## Link a pull request

The server automatically links the open PR for each thread's branch, even while your apps are closed. On web/desktop, right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it.

Merging or closing a PR can mark the thread Done if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. If the agent links an unrelated PR, you can track its status without its merge or closure marking the thread Done. While any linked PR is open, merging or closing another PR cannot mark the thread Done.

An agent can also designate a PR for review when it launches a dedicated thread. That PR can mark the review thread Done even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing thread or having the agent link a PR for context doesn’t give it that designation.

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

- **Usage limits**: When a provider hits a rate or usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**, or turn on the defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**). If the provider refuses a scheduled resume without giving a new reset time, Supaterm retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the thread to cancel the next retry.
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

The right panel follows the chat you click. Each thread remembers its own tabs and how you arranged them. Use the top-right panel button to hide or show tools for the whole window. If there isn’t room beside your chats, the panel opens over them.

To see two tools at once, open both with **+**. Drag a tab to an edge of the panel, or right-click the tab and choose **Split right** or **Split down**. Drag the divider to resize the groups. Maximize one group to fill the workspace, then restore it to return to your chats. To combine groups, drag a tab back to the other tab bar.

You can keep a terminal in the right panel alongside a separate [terminal drawer](./terminal.md) below a chat.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**. Then choose **Pop out into window** from the thread's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`. The thread opens in its own window, so you can keep it on another screen while you work in the main window.

- A pop-out shows one thread with its thread details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no thread list.
- To bring a thread back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the thread, and leaves the main window where it is. A running turn and open terminals continue.
- When you follow a link to another thread from a pop-out, its own window comes forward if it has one. Otherwise, the thread opens in the main window. A quote takes you to the quoted text in the window that shows it.
- New threads, Settings, and the command palette open in the main window. The pop-out stays open.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a thread without adding to its history. A side chat starts with the thread's context, folder, model, and permissions while the thread keeps working.

- **Start**: Send `/side <question>` or `/btw <question>`, or choose **Start side chat** in the command palette. On web and desktop it opens in its own pane beside the thread and follows the thread when you switch away and back.
- On web and desktop, new side chats open to the right of the others. With the default setting, click the title next to **Context from** in any side chat to bring a closed parent back on the left.
- If there's only room for one side chat pane, opening another takes its place. You can reopen the previous chat from the parent. If the pane holds an unsent draft, widen the window or close a pane first.
- **Ask about a passage** (web/desktop): Select text in an assistant message or an HTML preview in the chat and choose **Ask in side chat**. A new side chat opens with the selection quoted in its composer; nothing is sent until you send it.
- **Find later**: Listed above the thread's composer, and under **Side chats** in thread details on web and desktop. Side chats are hidden from the sidebar and search.
- To **reference a side chat**, choose **Add to chat** in its pane on web or desktop. On mobile, long-press the side chat above the main thread's composer and choose **Add to message**. You can also `@`-mention its title. External OpenCode servers cannot read thread references.
- **Promote** makes a side chat a full thread that shows in the sidebar. On web and desktop it then fills the workspace; reopen the closed panes to bring the split back.
- Side chats stay in their original project. To continue in another project, fork the side chat, then move the new thread. Use `/fork` for the latest completed reply or **Fork from this response** for an earlier one. On web and desktop, **Context from** links back to the thread that supplied the side chat's context.
- **Lifecycle**: Side chats stay until you delete or promote them. Deleting or archiving the thread deletes or archives its side chats.
