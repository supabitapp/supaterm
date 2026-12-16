# Automations

Automations send a prompt to an agent on a schedule. On web and desktop, select the clock at the bottom of the sidebar or open **Automations** from the command palette. On mobile, open **Settings → Scheduled tasks**.

To hide or restore the clock on web and desktop, toggle **Automations** in **Settings → Appearance → Sidebar → Navigation entries**. To give the page a shortcut, bind `automations.open` in **Settings → Keybindings**.

## Create an automation

Select **New automation**, then choose the environment it runs on, its project, workspace, model, and prompt. The automation runs with that project's settings on that environment.

On web and desktop, an empty Automations page offers examples for dependency updates, issue triage and flaky tests. Select one to edit its prompt and schedule. It runs only after you save it.

- **Schedules**: **At a time** and **Every interval** (at least one minute) repeat. Fixed times use the environment's time zone, which may differ from your device's. A fixed-time run more than ten minutes late, for example while the environment was asleep, is skipped until its next time. **Once** takes a date and time in your own time zone; if the environment is offline then, the run starts when it is back. **Once** appears only on environments new enough to run it.
- **Destination**: **New thread each run** keeps every run separate. The two one-thread choices start a thread on the first run and post later runs there: one continues the same conversation, the other starts each run in a fresh session without earlier runs' context. Automations an agent schedules post back into the agent's thread by default.
- **Delivery**: Applies when runs post into one thread. **Queue**, the default, waits for the current turn to finish. **Steer or start** reaches an agent that stays in one long turn: it sends the prompt into the active turn when the agent can take it without interrupting work, and queues it during approvals, questions, compaction, or a paused queue. Both start a turn if the thread is idle. Web and desktop show **Queued** while the prompt waits.
- **Gate script** (optional): A command that runs before each scheduled run, for up to 60 seconds. The agent starts only if it exits 0. **Run now** skips it.

Deleting a thread also deletes automations that post into it. An archived thread refuses messages, so an automation that posts into one fails each run until you unarchive the thread or pick another destination. To set the thread aside without breaking the automation, mark it Done; see [Done, snooze, and archive](./thread-sidebar.md#done-snooze-and-archive).

## Manage automations

Use the project and environment pickers at the top of the page to narrow the list; new automations start in that selection. On mobile, the Settings filter does the same. From a row you can pause or resume an automation, run it now, edit it, open its thread, or delete it.

- **Run now** also works while an automation is paused, and an interval restarts from that run. A one-time automation you run early still runs at its time.
- **Sent** means Supaterm delivered the prompt, not that the agent finished. If the destination thread is still working and the prompt does not steer it, the prompt waits in its queue, and a later scheduled run is skipped while an earlier one is still queued.
- **Quiet runs**: A successful run with no reply, such as a check that found nothing, marks its thread Done without a completion alert, even if the thread was active or automatic Done is off for the environment. The thread stays put if, for example, it is pinned, snoozed, watches a pull request, or waits on you or on other work. If that changes later, the earlier run does not mark it Done. A reply, a failure, or a question works as usual.
