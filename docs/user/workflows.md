# Workflows

Workflows (Labs) run TypeScript on your server to chain agents, code steps, schedules, webhooks, issue and PR triggers, and human approvals. Completed steps survive restarts. Only install workflows you trust.

Use an [automation](./automations.md) for a single prompt on a timer. Choose a **workflow** when you need several steps, such as triage → fix → approval → release.

## Enable workflows

Turn on **Settings → Labs → Workflows** on the server that will run them (or set `"workflowsEnabled": true` in `~/.supaterm/userdata/settings.json` on headless servers). Existing runs pause while disabled and resume when re-enabled.

## Create a workflow

Open **Workflows** from Settings → Labs or the command palette. Choose **Definitions** on the server you want to use. The first file opens a setup form automatically. For another file, choose **New workflow**.

1. Choose **Approval** to ask a question, or **Code** for a single step you can customize.
2. Give the file a name such as `release-notes.ts`. For an approval, enter the question.
3. Choose **Review code**. Check the generated script, then **Save**. Saving and deleting require terminal access.
4. To try the unchanged starter, copy the command shown after saving and run it on that server. Open **Needs you** to answer the question or **All runs** to inspect the result. Use a different `--key` for each new run.

You can also place `.ts` files in `~/.supaterm/workflows/` (or the path in `SUPATERM_WORKFLOWS`). The server watches the folder and loads valid edits automatically.

To have an agent write the workflow, copy the [`supaterm-workflows` skill](https://github.com/supabitapp/supaterm/blob/main/skills/supaterm-workflows/SKILL.md) into your agent's skills folder (e.g. `~/.claude/skills/` or `~/.agents/skills/`) and describe what you want.

Example (`~/.supaterm/workflows/release.ts`):

```ts
const { workflow, step, ask, stop, title } = Supaterm;

export default workflow(
  "release",
  { version: 1, payload: Schema.Struct({ name: Schema.String }) },
  Effect.fn(function* (payload) {
    yield* title(`Release ${payload.name}`);
    const notes = yield* step("notes", { returns: Schema.String }, Effect.succeed("3 fixes"));
    const answer = yield* ask("ship", {
      title: `Ship ${payload.name}? ${notes}`,
      choices: ["Ship", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Ship") return yield* stop("held back");
    return { shipped: payload.name };
  }),
);
```

- `Supaterm`, `Effect`, `Schema`, and `Option` are globals—no imports needed.
- Filenames may use letters, digits, `-`, `_`, and `.`. Dot-files and subfolders are ignored (put shared helpers in a subfolder; edits to them reload the workflows that import them).
- **Versioning**: Keep older workflow versions defined while they have unfinished runs; bump `version` to deploy new steps alongside active runs.

## Wait for delegated work

Give `Supaterm.agent` a `returns` schema. In the `brief`, tell the agent to end its turn while it waits and call `supaterm_submit_output` when the result arrives. Without `returns`, the first turn's last message ends the step.

Set `quiet` longer than the expected wait, such as `"20 minutes"`, or the workflow asks for the missing result as soon as the turn ends. Include waiting and corrections in `timeout`.

## CLI commands

```sh
supaterm workflow start <name> --input '<json>' --key <key>
supaterm workflow list [--status paused] [--tag <tag>] [--subject <url or id>]
supaterm workflow show <run>
supaterm workflow resume <run>
supaterm workflow cancel <run> [--reason '<why>']
supaterm workflow questions [--kind <kind>]
supaterm workflow signal '{"choice":"yes"}' --run <run> --wait <name>
supaterm workflow signal '<json>' --workflow <name> --channel <channel>
supaterm workflow withdraw --run <run> --wait <name> [--reason '<why>']
supaterm workflow hooks
supaterm workflow store list
supaterm workflow store set <key> '<json>'
```

- `--key` deduplicates starts across retries and version bumps.
- `signal` answers an open question or wakes a channel wait (signals sent before a channel wait are buffered for 7 days by default). With `--json`, `delivery` is `delivered` or `buffered`, and `alreadyDelivered` is true when a run already received that `--id`.
- `withdraw` cancels an open question so `ask` returns `None`.
- `store` reads/writes shared state persisted between runs.

## Questions, tags, and subjects

- **Question kinds & tags**: Declare `asks: { kindKey: "Label" }` in workflow options and pass `kind` to `ask(...)` to filter open questions under **Needs you** (and `supaterm workflow questions --kind <kind>`). Use `tags([...])` to label runs for filtering.
- **Rich choices & links**: Pass `links: [{ label, url }]` and choice objects `{ value, description, requireReason }` to require an explanation before answering. Answers record `answeredAt` and `answeredBy`.
- **Subjects**: Call `subject(issueOrPrOrThreadOrUrl)` (or pass `{ subject }` to `start(...)`) to display and link the target item in run lists, issue/PR views, and `supaterm workflow list --subject <url>`. An issue or pull request view, and `--subject`, also show the runs that opened or touched that item, not only the run it is the subject of.

## Concurrency limits

- **Whole-workflow cap**: Set `concurrency: 4` in workflow options.
- **Step pools**: Wrap a section in `within("builders", { limit: 4 }, ...)` (`limit: 1` acts as a lock). Waiting runs show as **Queued** in FIFO order; resumed runs re-acquire their pools first.
- Avoid nesting `within` on the same pool name (or a workflow's own concurrency pool), and avoid holding a lock across `invoke` if the child needs the same pool. Step names starting with `@pool:` are reserved.

## Triggers

- **Schedules**: `every` runs on an interval; `daily` runs at a local time of day (skipped if missed by >10 minutes while offline).
- **Webhooks**: Run `supaterm workflow hooks` to get each hook's secret path (prepend your server URL). Deduplicates retries by delivery header (e.g. `X-GitHub-Delivery`), rejects bodies >1 MiB, and rate-limits to 60 runs/min (`429`). Blocked if managed policy disables webhooks.
- **Issues & PRs**: Triggers automatically on new issues or PRs via **Settings → Source control & issues** (polled ~every minute; only items opened after the workflow first loads).

## Follow runs, agent threads, and failures

On web and desktop, choose **Open workflows** in the command palette. On mobile, follow a workflow link in chat or open a run from its issue or pull request. **Needs you** lists the questions waiting on you, and **All runs** lists recent runs and any that still need you. Pick a run to answer its question (press a number, then Enter), open its linked issue or pull request with L, read its steps and agent threads, or resume or cancel it. J and K move through the list.

- **Agent steps**: Each `agent` step runs in a regular thread (hidden from sidebar lists) that you can open live from the run. Supports custom `workspace`, `runtimeMode`, `title`, typed `returns`, and [linked environments](./remote-access.md#link-another-environment).
- **Retries & pausing**: Failed code steps auto-retry after 5, 20, and 80 minutes (or immediately on **Resume**). Failed or timed-out agent steps pause for manual resume (offline-start failures auto-retry). If the server stops unexpectedly twice in a row, each time within two minutes of starting, every run in the middle of a step pauses until you choose **Resume**. Cancelling stops active agent turns and child runs permanently.
- **Skipped runs**: Up to 500 skipped top-level runs are kept per workflow (configurable via **Settings → Labs → Skipped runs kept** or `"workflowSkippedRunsKept"` in `settings.json`).
- **Always-on requirement**: Runs only advance while the server that started them is online.
