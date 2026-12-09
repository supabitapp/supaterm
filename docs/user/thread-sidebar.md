# Working with threads

Use a new thread for a separate task. Choose **New worktree** when its code changes
need a separate branch and working directory. Threads in the same checkout share its
branch, so Supaterm refuses a branch switch there while one of them is working.

## Start a thread

On web and desktop, a new thread keeps the current project and carries your model
and mode selections, unless the destination project has its own model default.
Its branch and workspace mode come from your configured defaults. To continue in
an existing worktree, use **New thread in this worktree** from the branch toolbar.
While the sidebar is filtered to one project, the sidebar's **New thread** button
starts the thread in that project instead of the current one.

On mobile, **New thread** starts in the project the thread list is filtered to,
or else in the last project you opened or chose on that device. If neither is
available, the project picker opens; tap the project in the draft to pick
another. Turn off **Settings → General → Use last project** to choose a project
every time.
When you pick a project that is on more than one machine, the thread starts on a
connected one if any is connected.

When you change a new thread's project, its branch, workspace mode, and machine
choice reset to that project's defaults; the prompt and a model you picked stay.
Supaterm stays in the current environment if that project exists there, unless Auto
balance chooses another. Otherwise it selects an environment that has it.

### Start without a project

A thread does not need a project. To start one without a project, pick **No
project** from the project menu above a new thread's prompt or from **New thread
in...** in the command palette, or press `mod+alt+n`. On mobile, pick **No
project** from the project list. It starts on your current machine; before
sending, pick another machine from the machine menu to move it there. To move a
draft into a project, pick the project in that menu.

Each thread without a project works in its own folder under `~/.supaterm/scratch` (the
`scratch` folder of your Supaterm data directory), named after its date, the first words
of its first message, and a short id, like
`2026-09-25-convert-these-pngs-to-webp-a1b2c3d4`. Deleting a thread keeps its
folder, so the files the agent wrote stay until you delete them. Branch, worktree, and diff controls stay hidden because
these folders are not Git repositories. This is unavailable when the data
directory itself sits inside a Git checkout.

When the work grows into something real, pick **Turn into project** from the
thread's menu. The thread's folder becomes a project where it is, so nothing
moves and the agent keeps working in the same place. Other threads in that folder
move with it. Rename the project in its settings, and use **Initialize Git** to
get branch and diff controls.

### Send feedback

Choose **Help > Send feedback** at the bottom of the sidebar, or **Send feedback** in
the command palette. On mobile, open **Settings > About**, or use the command
palette with a hardware keyboard. Supaterm opens a new thread under **No project**
with the triage playbook linked in the message. Choose any provider, describe what
happened after the link, and send. Supaterm gets the source for the server's version
while you write.

The agent reads that machine's logs and state, checks the source, looks for known
issues, and can help you write a GitHub issue. It asks before it applies a fix or
posts anything. It runs inside that Supaterm server, so it gives you any restart
steps and does not do them itself.

Feedback goes to the machine of the thread or draft you have open. With nothing
open, it uses your primary machine if that supports it, or else the first connected
machine that does. On mobile, Settings asks which machine when more than one can.

If the app cannot open, run `supaterm triage` in a terminal on the affected machine
instead. It starts Claude Code, Codex, or Antigravity there with the same
instructions. If more than one is installed, it asks which to use; pass
`--agent antigravity` or `--agent codex` to choose. Antigravity needs Google's
standalone `agy` CLI on your `PATH` and its own sign-in. The ACP runtime installed
through Supaterm does not include this terminal CLI. Pass `--model <model-id>` to
choose a model, or leave it out to use the CLI's default.

### Start in the background

In a desktop browser or the desktop app, press `Cmd+Enter` on macOS or `Ctrl+Enter`
on Windows and Linux to start a new thread and immediately open another draft. The
next draft keeps the workspace mode and base branch you selected. With **New
worktree**, each background submission creates its own worktree.

Press the same shortcut in an existing thread that is not running to send and open
the next thread in the list that is not Done. After the last one, it opens a new
thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.

To send the same prompt to several models on web or desktop, **Shift-click** models
in a new thread's model picker to add or remove them. A regular click returns to a
single model. Choose a base branch and send. Each selection starts a separate thread
and worktree while you stay in the new thread composer. This requires a Git project.

### Move a thread to another project

Choose **Move to project…** from an idle thread's menu or from the command palette
to move it to another project on the same machine, or to **No project**. The thread
keeps its conversation and link, and its next message runs in the new project's
folder. Files stay where they are. To bring a thread back, move it again.

If a turn fails because the thread's folder no longer exists, Supaterm stops
sending and shows the missing path at the end of the conversation. Restore the
folder and choose **Check again**, or pick a recovery:

- **Change project folder** opens a folder picker on the thread's machine and points
  the project at the folder you choose. Every thread working in the project folder
  follows it. For a thread in a missing worktree, **Choose folder** changes only
  that thread's folder.
- **Continue without project** moves only this thread to a new empty folder, as
  if it had started without a project.

## Pin and reorder threads

Pin a thread from its menu to keep it above your active work. On web and desktop, the
command palette also offers the thread menu's actions for the thread you are viewing, such
as **Rename thread**, **Pin thread**, and **Snooze thread**.

On web and desktop, unpinning, marking as Done, snoozing, and archiving a thread each show
a notification with **Undo** for five seconds. Undo restores the thread's previous
state, including its pinned position, and reopens an archived thread you were
viewing. Discarding an unsent draft from the sidebar works the same way: Undo brings
back its text and attachments. `mod+z` triggers the most recent Undo, even from the composer; see
[Keybindings](./keybindings.md#commands-with-special-behavior).

On web and desktop, you can also drag files from your computer onto any thread row:
the thread opens and the files are attached in its composer, ready for
your next message. The same per-message file limits apply as when attaching
files directly; see [Attach files](./composer.md#attach-files).

On web and desktop, pinning or unpinning a thread keeps the sidebar at your current
scroll position instead of following the thread to its new place in the list.

Pinned threads are never marked Done automatically, even after their pull request merges. Unpinning a thread
returns it to the usual completion rules, and marking a pinned thread as Done removes its pin.

On web and desktop, drag a thread between sections to change its state. Drag a thread up into
the pinned section to pin it at the spot you drop it; drag a pinned thread down into the active
list to unpin it. Dragging a thread onto the **Done** header marks it as Done, and dragging a Done
thread into the active list reopens it. A snoozed thread can be dragged out of the snoozed
shelf, which wakes it, but threads cannot be dragged into the shelf because snoozing needs a wake
time. Dragging a pinned thread out of the pinned section does not ask for unpin confirmation.
Pinned and active boundary labels appear only while dragging, without moving the rows. The
other rows slide aside to show where the thread will land. When you cross into another section,
the dragged thread shows the action the drop performs, with its icon: **Pin**, **Unpin**,
**Mark as Done**, **Reopen**, or **Wake**. Its status and hover actions hide during the drag. A pinned
thread keeps its pin only while it stays in the pinned section; once it leaves, the badge takes
over. Reordering within the same section shows no badge. When there are no pins, drag to the top
edge to pin a thread. Section labels stay readable for the whole drag, and the section the
thread is over takes the accent color. Section labels also
identify empty sections and a collapsed Done shelf.

Drag within the pinned section to change its order. Other rows slide aside to show the spot where
the thread will land. On mobile, open a thread's menu and choose **Arrange threads**. Drag a
handle within **Pinned** to reorder, or between **Pinned** and **Active** to pin or unpin. Drop
onto the **Done** divider to mark a thread as Done. The dragged card shows the action before you
release it. Expand **Snoozed** or **Done** to drag a parked thread back into either live
section. Each drop saves; close the sheet to return to the thread list. The server saves the pinned order,
so it survives a refresh and appears on your other connected devices.

On web and desktop, the list also animates section changes made with thread actions such as
**Pin**, **Mark as Done**, and **Snooze**. These transitions respect your system's reduced-motion
preference. While dragging, rows follow the insertion gap without replaying a second transition
after the drop.

In Default grouping on web and desktop, drag a thread within the active list to change its
position. When a thread returns from **Working**, it goes to the top of the active list, and the
other threads keep their order. The Done shelf lists the most recently finished threads first,
and **Show more** reveals older history below them.

If dragging is unavailable for one environment, update the Supaterm server running in that
environment. Pinned reordering requires server support. Threads from older servers keep their
default order until the server is updated.

To generate a fresh title from the conversation, open a thread's menu and choose
**Regenerate title**. The action is unavailable while title generation is in progress
or when the connected environment needs a server update.

To change how titles are written, add **Thread title instructions** in **Settings → Threads →
Text generation**, such as a length limit or an identifier to put first. They apply to new and
regenerated titles. Select a project to give it its own instructions.

Agents connected through Supaterm can use the same server-owned metadata workflow to
rename a thread, regenerate its title, or link and unlink a pull request. These changes
appear on web, desktop, and mobile without requiring the originating browser to remain
open.

### Group the inbox

Use **Thread list options → Grouping**, or the **Group:** menu on iPhone, to choose
**Default** or **Project**. On web and desktop, **Thread list options → Project** shows a single
project's threads; Shift-click or Shift+Enter adds or removes a project to show several at once.
Right-click a project there to open its settings.
With more than one environment connected, **Thread list options → Environment** shows only that
environment's threads, and the Project list then offers only its projects. On web and desktop,
opening a thread from another environment, such as from the command palette, shows every
environment again.
Project groups active and working threads by project, most recent activity first. Activity means
sending a message, a run being requested or completing, or reopening a thread; streamed output
does not reorder it.
Pinned, Snoozed, and Done remain shared shelves in every mode. Select a group's header to collapse
it; the thread you have open stays visible. On web and desktop, drag a project's header to reorder
projects; this sets **Settings → General → Project order** to **Manual**, which the project pickers
also follow. The grouping, collapsed groups, and project order are saved on this device.
You can also change it in Settings → General on web and desktop, or Settings → General on mobile.

### Working threads

In Default grouping, threads that are working or waiting on work they will resume from fold into a
collapsed **Working** section. That includes subagents, watched pull requests with checks still
running, Claude monitors and `sleep` timers, and background commands or other monitors the agent
says it is waiting on.
A dev server or other process an agent leaves running does not keep a thread there. A thread returns to the top of the active list when it
finishes, fails, or needs an approval or answer.
The Working section lists the thread you last sent work to first. Pinned threads stay in the
pinned section, and threads in a [group](#thread-groups-beta) stay with their group.

### Thread groups (beta)

Thread groups are on by default. To turn them off for a machine, use **Settings → Labs →
Thread groups**. The setting belongs to the machine, so web, desktop, and mobile all follow it. A group keeps threads with a shared goal
together in the sidebar, even when they are in different projects or on different machines.

- **Add threads** (web and desktop): Choose **Add to group** from a thread's menu and pick a
  group, or **New group…** to name one. Select several threads first to add them together.
  **Move to group** and **Remove from group** change a grouped thread. The command palette offers
  the same actions for the thread you are viewing.
- **Start a thread in a group** (web and desktop): Choose **New thread in group** from the
  group's **⋯** menu. It opens a draft that joins the group when you send it, separate from the
  project's usual new-thread draft. When the group's threads are in more than one project or on
  more than one machine, pick where the thread starts.
- **Drag** (web and desktop): In **Pinned** and **Active**, drop a thread on a group's heading or
  between its threads to add it, or drag it out to remove it. Drag the heading to move the whole
  group.
- **Act on the group** (web and desktop): Right-click the group's heading or open its **⋯** menu.
  It offers **Pin group** or **Unpin group**, **Mark group as Done** or **Reopen group**, **Snooze
  group** or **Wake group**, **Rename group**, and **Ungroup threads**. Pin, Done, reopen, snooze,
  and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned
  thread in the group, including threads in other projects and snoozed threads, which stay
  snoozed. A group with threads in more than one section has a heading in each, and each thread
  keeps its own menu and hover controls. **Done** lists a large group one page at a time: a count
  such as **10+** means more of its threads are below **Show more**.
- **What each row shows**: Only the details that differ between the group's threads: machine,
  model, pull request, or project.
- **Order**: A group stays in place while its threads run, ask for input, or finish, also with
  the **Working** section on. The group's first thread lists first, and new threads join below the
  others. Pin the group, or any thread in it, to keep the whole group in **Pinned**. Snoozed and
  Done threads stay in their sections. In **Project** grouping, active and working threads list by
  project instead; groups still show in **Pinned**, **Snoozed**, and **Done**.
- **Threads an agent starts**: When a thread starts another thread, the new thread joins its
  group. If the first thread has no group, both join a new group named after it, also across
  linked machines when both have the setting on. A fork joins the group of the thread you forked,
  and an ungrouped thread joins a new group with its first fork. Subagents, side chats, and
  delegated tasks do not join groups. A thread you take out of a group stays out.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this
  machine and on linked machines. Ask one to organize your threads, or schedule a task that keeps
  them organized.

While the setting is off for a machine, its threads list as usual on every device and its agents
cannot see or change groups. The threads keep their groups, which show again when you turn the
setting back on. The mobile app shows groups; create and edit them on web or desktop. Threads on
a machine with an older server cannot join a group until you update it. Rename and ungroup do not
reach archived threads or older Done threads this device has not loaded.

## Mark finished work as Done

Choose **Mark thread as Done** from its menu to move finished work out of the active list
without deleting the conversation. **Reopen thread** restores it to active work
and prevents automatic completion until new activity resumes the usual rules.
On web and desktop, `Cmd/Ctrl+Shift+D` marks the open thread as Done or reopens it
when it is already Done. The shortcut skips terminals and can be changed in Settings → Keybindings.
Manually marking an idle thread as Done dismisses unanswered async questions without
sending an answer or restarting the agent. Marking it as Done also closes the thread's
terminals that wait at an idle prompt, and keeps their output. A terminal that
runs a command, such as a dev server, stays open unless its action has **Stop this action
when the thread is marked Done** enabled in Settings > Projects > Actions. You can also set
`"stopOnDone": true` on a `supaterm.json` action and import it there. Start the command through
that action so Supaterm can stop its terminal and child processes. Commands started through an
agent's own shell tools are managed by the provider.

You can mark a thread as Done or snooze it while its environment is offline. The thread
shows **Pending** (**Waiting to sync** on mobile), and the change is sent when the
environment reconnects. Undo, **Reopen**, or **Wake** before then cancels it. If the thread
changed there in the meantime, the environment's state wins and your change is dropped. A
thread waiting to be marked Done cannot be snoozed until it syncs.

To reclaim disk space from Done work, turn on **Run in the thread's worktree when the
thread is marked Done** for one of the project's actions, or set `"runOnDone": true` on a
`supaterm.json` script, for example `cargo clean`. It runs each time a thread in its own
worktree is marked Done, manually or automatically, even if a terminal there still runs a
command such as a dev server. Threads in the project's main checkout skip it. Its terminal
closes when the command succeeds and stays open when it fails.

On web and desktop, press a thread's **Done** button and drag up or down to
mark every thread in that section between it and the one you release on as Done.
The **Reopen** and **Wake** buttons work the same way in their sections.
Press `Escape` while dragging to cancel.

By default, environments mark inactive threads as Done after seven days and mark threads whose
pull request merged as Done. Turn off **Automatically mark merged threads as Done** to keep merged
threads in the active list. A closed pull request can also mark an idle thread as Done. An empty thread's inactivity counts from when it was created.
A snoozed thread is not marked Done for inactivity until it wakes, but a merged or closed pull request still marks it Done.
Pins, work in progress, pending questions or approvals, running monitors, pull request watches,
and background work the agent is waiting on prevent automatic completion. An open pull request does not prevent inactivity
completion unless you turn on **Keep threads with an open PR**, but an old closed or merged pull request does not mark work as Done if you
resumed it after it closed. Your own messages count as resuming, and so does a
message an agent sends with `supaterm_thread_send` or `supaterm thread send`. A turn that
finished background work or a pull request watch starts on its own does not.

To keep one thread out of the Done shelf no matter how long it sits idle, open its menu,
choose **Automatic completion**, and pick **Never**. The current option is checked. Pick
**Follow settings** to return to the rules in **Settings → Threads**. While those rules are off,
a thread on **Follow settings** is not marked as Done automatically either. The **Mark as Done**,
**Snooze**, and **Archive** actions still work while it is set to **Never**.

Change these rules in **Settings → Threads**.
They continue to run when your apps are closed. On web and desktop, choose an environment at the
top to change only its rules, or **All environments** to update connected environments together.
Mixed values show where the selected environments disagree. Mobile applies these
rules to connected environments that support shared settings. Offline environments
and older servers keep their previous values. Changing a rule does not reopen
already Done threads.

### Done or archive

Done is for work that is done for now. A Done thread stays in the sidebar's Done
section and in search, and a message to it, from you, an agent, or a scheduled task, makes it
active again. Archive is for work you want out of the way. An archived thread leaves the
sidebar and search and shows only in **Settings → Archive**, where you can unarchive or
delete it. It refuses new messages, including ones from agents and scheduled tasks, until you
unarchive it. Removing a project deletes its threads either way.

A scheduled task that posts into one thread keeps running after you archive that thread, and
each run fails. Mark the thread as Done instead, or move or pause the task in **Automations**
(**Settings → Scheduled tasks** on mobile).

## Link a pull request

The server finds the PR for each open thread's saved branch, even when your
apps are closed. Done threads keep their saved links. Update the server if
automatic branch links do not appear.

On web and desktop, right-click a pull request link in a thread and choose
**Link to thread** to select a different PR. Use **Unlink from thread** on the
same link to return to the branch PR, if one exists.
The linked pull request participates in automatic completion.

## Find and reference work

On web and desktop, open the command palette with `Cmd/Ctrl+K`, or select the
search button at the top of the sidebar, to search threads across connected
environments by title, branch, pull request, or project. Threads you open often
or recently rank higher, and for three weeks the thread you last picked for a
query ranks higher when you type that query again. Threads whose messages
contain all your words appear below, under **In messages**, and open at the
matching message. Message search needs at least one word of three or more
letters, or two for Chinese, Japanese, and Korean. Put the whole search in double
quotes, such as `"missing position files"`, to find a phrase in that word order.
Phrase search ignores capitalization and differences in spacing. On mobile, the thread list
search also lists message matches and opens them at the matching message; on an
iPad with a keyboard, `Cmd+K` opens the same palette.

Use **Settings → Keybindings** to find or customize shortcuts for searching files
and copying a thread reference. A copied reference uses the thread's pull request
link when available, otherwise the thread itself, which pastes into a composer as
a thread chip. To copy the thread even when it has a PR, choose **Copy → Thread**
from its context menu, or **Copy thread** from its long-press menu on mobile.
**Thread ID** copies the bare ID for scripts and the `supaterm` CLI. See
[keybindings](./keybindings.md) for custom configuration.

## Pin messages

Pin the messages you want to return to, such as an agreed plan or a root-cause
explanation. On web and desktop, hover a message and select the pin button. On
mobile, long-press the copy button under your message, or tap the pin under an
agent response. Pinned messages keep their actions visible.

The pin button in the thread header lists the thread's pins in conversation
order. Select one to jump to it; earlier history loads and folded turns open as
needed. Pins are saved with the thread, so every client connected to the
environment sees them. A thread holds up to 50 pins. If a pinned message was
reverted, Supaterm offers to unpin it. Agents can also read a thread's pins and
pin messages for you.

## Inspect agent work

**Limited** means the provider stopped on a usage or rate limit. The conversation
keeps the provider's explanation. Retry after the limit resets, or switch to
another provider instance.
Press **Resume** in an empty composer to continue a limited or interrupted turn
manually. Do this when the provider reports no reset time, because nothing
continues the turn on its own.
Queued messages stay saved while the limit blocks the thread. They run after
the continuation finishes. If the queue was held by a restart, resume it then.

When the provider reports a reset time, choose **Resume at reset** to schedule a
continuation. You can cancel it from the thread. Enable **Resume after usage
limits** in **Settings → Threads** to schedule limit stops by default.
The environment must be running when the reset arrives; it resumes overdue
continuations after a restart. Stopping the thread, sending a new message,
archiving, or marking it as Done prevents a pending continuation from starting.

Choose **Snooze until reset** to hide the thread until its allowance returns.
Snooze and auto-resume are independent: snooze alone wakes the thread without
sending a message; enabling both wakes and continues it. **Wake now** cancels
the snooze. Enable **Snooze until limits reset** in thread behavior settings to
snooze limit stops by default. Providers without a reset time offer manual
retry and the normal snooze choices.

On web and desktop, use **Agents** or the right panel's **Subagents** tab to follow work delegated to subagents. The tab opens on its own when a new subagent starts if **Open subagents, pull requests, and changes panels proactively** is on in **Settings → Diffs**; otherwise open it from the right panel or the command palette. In **Settings → Chat → Subagents and side chats**, choose where a subagent, side chat, or linked thread opens. Command-click on macOS, Ctrl-click elsewhere, or middle-click to use the other view. Right-click to choose either view. Threads on a linked environment open read-only until you connect to it.
On mobile, open a subagent from its conversation card or **Agents**. The inspector opens beside the thread on supported iPad and Android layouts. Maximize it to
fill the screen; close the full-screen view to return to the parent and inspector.
Stop on a thread also stops the subagents it delegated to.
Before archiving the parent, wait for its delegated tasks to finish or cancel them.

Subagent threads started by the agent can't take messages; message the parent
thread instead. When such a subagent needs an approval or an answer, the parent
thread asks for it.

Expand a tool call in the conversation to see its full command and output.
Summaries shorten shell wrappers and can still describe the latest call after it
finishes; the call's own result shows its status.

On web and desktop, the thread details card lists the local servers that the
thread's terminals or its Claude agent started, with their ports. Not every one
serves a web page. A server the agent started stays listed after the agent's
turn ends.
Select a server to open it in the browser panel. **Stop** ends the server's job
and keeps the agent, the terminal, and Supaterm running. Stop needs terminal
access to the environment and is not available on Windows.

Showing or hiding the thread details card applies to every thread and is remembered after a restart.
When a window or pane is too narrow for the card, it opens as a popover for the current thread only.

To choose what the thread details card shows, right-click the card or open
**Settings → Appearance → Thread details**. Hidden rows keep their keyboard
shortcuts, such as Open in editor and project scripts. **Reset to default** brings
back the standard rows. Enable **Agent tasks** to see the current step and completion count. Expand the count to see the full task list.
Drag the grip at an item's left edge to move it on the card.

## Customize thread rows

On web and desktop, open **Settings → Appearance → Sidebar thread rows**. On mobile, open **Settings → Thread rows**. Move items between lines, change their order, or move them to **Hidden**. The preview updates as you edit. Reset the layout to restore the defaults for that client.

## Hide tagged threads while recording

Ask an agent to tag a thread, for example “Tag this thread private.” Set the environment’s `hiddenThreadTags` setting to the tags you want to hide, such as `["private"]`. Before recording, run `supaterm settings set hideTaggedThreads true` on that environment. Its tagged threads and their side chats and subagents disappear from thread lists. Run `supaterm settings set hideTaggedThreads false` to show them again. You can also ask the agent to remove a tag.

## Open threads side by side

On web and desktop, show up to four threads at once. Drag a thread from the
sidebar onto an edge of the chat to open it beside that thread, or onto the middle
to open it there. You can also right-click a thread and choose **Open to the side**,
choose **Open a thread on the right** or **Open a thread below** in the command
palette, or press `Alt+Enter` on a thread in the palette.

The pane you last clicked is the focused one. Its thread is the one in the address
bar, and keyboard shortcuts, paste, and the thread actions in the palette act on it.
Each thread opens in one pane at a time; opening a thread that is already on screen
focuses its pane.

Drag a pane by the grip in its header onto another pane's edge to move it there,
or onto the middle to swap the two. Drag the lines between panes to resize them.
Each pane's **⋯** menu at its top right splits it right or down, closes it, and shows
or hides thread details, its terminal, and its right panel. Reopen a closed pane with
`mod+shift+t`. When the window is too small for every pane, it shows the focused one
with arrows to switch between them, and restores the split when there is room again.
Each browser tab remembers its own arrangement; a new tab or a restarted desktop app
starts from the most recent one.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**, then right-click a thread in the sidebar and choose **Pop out into window**. The chat opens in its own window, so you can keep it on another screen while you work in the main window.

- The main window shows **Bring back here** for that thread. Closing the pop-out, or **Return to main window** in the right-click menu, also brings it back.
- A pop-out has the chat and composer only. A diff, file, pull request, or preview opened from it returns the thread to the main window with that panel open. **Run in terminal** returns the thread to the main window but does not run the command: run it again there.
- Pop-outs close with the main window.

## Side chats

A side chat lets you ask a question about a thread without adding to it. It starts
with what the thread knows, and the thread keeps working while you ask.

On web and desktop, start a message with `/side` or `/btw`, then your question, or
choose **Start side chat** in the command palette. The side chat opens in a pane
beside the thread. When the window has no room for another pane, it takes the place
of the thread's last side chat, or of the thread itself if none is open.
The pane stays with its thread: switching to another thread from either pane puts
the side chat away, and it comes back beside the thread when you return. Closing
the thread's pane puts it away too, unless the side chat would be the only pane left.
A bare `/side` with nothing attached opens an empty side chat; nothing is created
until you send its first message. Side chats do not show in the sidebar or in search.
Find one again under **Side chats** in thread details.

To ask about part of an answer on web and desktop, select text in an assistant message and
choose **Ask in side chat** next to **Add annotation**. A new side chat opens with the selection
quoted in its composer. Nothing is sent until you send it, and the thread's draft stays as it is.
The action shows once the thread's worktree is set up, and needs a server that supports side chats.

On mobile, type `/side` or `/btw` in the composer, or choose **Start side chat** in
the command palette. A thread lists its side chats above the composer; tap one to
open it. If a side chat does not start, your message stays in the composer; send it
again to retry.

Attachments and context in the composer go to the side chat with your question.
A side chat starts with the permissions, model, and reasoning level shown in the
thread's composer, including for its first reply, and works in the same folder as the
thread. Its agent cannot start or message other threads, and it cannot be forked.

To use what you learned on web and desktop, choose **Add to chat** at the top of the
side chat, or type `@` and a word from its title in the thread's composer. The
thread's message gets a link to the side chat, and the agent reads as much of it as
it needs. This works while the thread is busy, once you have sent a message in the
side chat. An agent on an external OpenCode server cannot read the link, so put the
details in your message instead.

The side chat's actions sit at its top on web and desktop, and above its composer on
mobile:

- **Add to chat** (web and desktop) links the side chat in the thread's composer.
- **Bring back** (mobile) gives the thread the side chat with your next message there.
  It is available while the thread is idle. On web and desktop, **Merge back** in the
  side chat's thread details does the same.
- **Promote** makes the side chat a full thread. It shows in the sidebar, can be
  forked, and stays when you delete the thread it came from.
- **Delete** removes the side chat.

Side chats stay until you delete or promote them. Deleting a thread also deletes its
side chats; the confirmation says how many. Archiving a thread also archives its side
chats and stops their work, and unarchiving the thread brings them back.

## Snooze until later

To change the choices in the snooze menu, open **Settings → Threads → Snooze options**.
Each option is a duration, such as 3 hours, or a time on a day, such as 9:00 PM
tomorrow. A weekday means the next one after today. Menus list the options soonest
first and hide a today option after its time passes. Saved with **All environments**
selected, the options apply to every connected environment, and the mobile app uses them too.

Choose **Snooze → Custom…** from a thread's menu to pick a date and time in your
local time zone, or a duration in minutes, hours, or days. Durations start when
you confirm; one day means 24 hours. On web and desktop, you can also snooze
several selected threads together. Choose **Wake thread** to bring a thread back early, or
**Mark as Done** to move it straight to the Done shelf. On mobile, both appear when you swipe a
snoozed thread or open its menu.

Choose **Snooze → Indefinitely** to keep a thread snoozed until you wake it.

A snoozed thread keeps working in the background. It comes back early for an
approval, a new question, a failed run, or a message or answer you send.
[Automatic completion](#mark-finished-work-as-done) can move it to Done before the wake time.
You can snooze an existing question and answer when the thread wakes.
