import { WorkflowHook, WorkflowRunStatus } from "@supaterm/contracts/workflow";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import * as Workflows from "../workflows/Workflows.ts";
import { WorkflowRun, WorkflowStep } from "../workflows/WorkflowStore.ts";
import { projectLocationFlags } from "./config.ts";
import { jsonFlag, printJson } from "./json.ts";
import { reportThreadErrors, ThreadUsageError } from "./thread.ts";

import { type ServerTools, withServerTools } from "./serverTools.ts";

const withWorkflowTools = <A, E, R>(
  flags: {
    readonly baseDir: Option.Option<string>;
    readonly json: boolean;
    readonly clientLabel?: string;
  },
  run: (tools: ServerTools) => Effect.Effect<A, E, R>,
) =>
  withServerTools(
    flags,
    { label: flags.clientLabel ?? "supaterm workflow cli", name: "supaterm-workflow-cli" },
    run,
  );

const RunResult = Schema.Struct({ run: WorkflowRun, steps: Schema.Array(WorkflowStep) });
const RunsResult = Schema.Struct({
  runs: Schema.Array(WorkflowRun),
  more: Schema.optional(Schema.Boolean),
});
const QuestionsResult = Schema.Struct({ questions: Schema.Array(Workflows.WorkflowQuestion) });
const HooksResult = Schema.Struct({ hooks: Schema.Array(WorkflowHook) });
const WithdrawResult = Schema.Struct({
  ...RunResult.fields,
  withdrawal: Schema.Literals(["withdrawn", "not_open"]),
});
const ThreadTitleResult = Schema.Struct({ thread: Schema.Struct({ title: Schema.String }) });
const SignalResult = Schema.Struct({
  delivery: Schema.Literals(["delivered", "buffered"]),
  alreadyDelivered: Schema.optional(Schema.Boolean),
});

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const jsonArgument = (text: string, what: string) =>
  decodeJson(text).pipe(
    Effect.mapError(
      (cause) => new ThreadUsageError({ detail: `${what} is not valid JSON.`, cause }),
    ),
  );

const runLine = (run: WorkflowRun) =>
  [run.runId, run.status.padEnd(9), run.workflow, run.title, run.detail ?? ""].join("  ").trimEnd();

const printRun = Effect.fn("cli.workflow.printRun")(function* (
  result: typeof RunResult.Type,
  json: boolean,
) {
  if (json) return yield* printJson(result);
  yield* Console.log(runLine(result.run));
  for (const step of result.steps) {
    yield* Console.log(
      `  ${step.status.padEnd(9)}  ${step.kind.padEnd(5)}  ${step.name}${
        step.attempts > 1 ? `  (${step.attempts} tries)` : ""
      }${step.environmentId === null ? "" : `  in ${step.environmentId}`}${
        step.detail === null ? "" : `  ${step.detail}`
      }`,
    );
  }
  if (result.run.result !== null) yield* printJson(result.run.result);
});

const runArgument = Argument.String("run").pipe(Argument.withDescription("Run id."));
const readRun = (tools: ServerTools, runId: string) =>
  tools.call("supaterm_workflow", { action: "read", runId }, RunResult);

const startCommand = Command.make("start", {
  ...projectLocationFlags,
  workflow: Argument.String("workflow").pipe(Argument.withDescription("Workflow name.")),
  input: Flag.String("input").pipe(
    Flag.withDescription("Input for the run, as JSON. Defaults to {}."),
    Flag.withDefault("{}"),
  ),
  key: Flag.String("key").pipe(
    Flag.withDescription(
      "Required. A name for this run. Using it again returns the same run instead of starting another.",
    ),
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Start a workflow run."),
  Command.withExamples([{ command: "supaterm workflow start triage --key issue-42" }]),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const input = yield* jsonArgument(flags.input, "--input");
      if (flags.key.trim() === "") {
        return yield* new ThreadUsageError({ detail: "--key cannot be blank." });
      }
      yield* withWorkflowTools(
        flags,
        Effect.fn("cli.workflow.start")(function* (tools) {
          const started = yield* tools.call(
            "supaterm_workflow",
            { action: "start", workflow: flags.workflow, input, idempotencyKey: flags.key },
            RunResult,
          );
          yield* printRun(started, flags.json);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const listCommand = Command.make("list", {
  ...projectLocationFlags,
  status: Flag.Literals("status", WorkflowRunStatus.literals).pipe(
    Flag.withDescription(
      "Only runs in this state. Skipped runs are left out unless you pass `skipped`, or another run started them.",
    ),
    Flag.optional,
  ),
  tag: Flag.String("tag").pipe(Flag.withDescription("Only runs with this tag."), Flag.optional),
  subject: Flag.String("subject").pipe(
    Flag.withDescription("Only runs about this web address or thread id."),
    Flag.optional,
  ),
  limit: Flag.Int("limit").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))),
    Flag.withDescription("How many runs to list, from 1 to 500."),
    Flag.optional,
  ),
  before: Flag.String("before").pipe(
    Flag.withDescription(
      "Only runs after this run id in the list. Pass the last id to get the next page.",
    ),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("List workflow runs, newest first."),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.list")(function* (tools) {
        const { runs, more } = yield* tools.call(
          "supaterm_workflow",
          {
            action: "list",
            ...(Option.isSome(flags.status) ? { status: flags.status.value } : {}),
            ...(Option.isSome(flags.tag) ? { tag: flags.tag.value } : {}),
            ...(Option.isSome(flags.subject) ? { subject: flags.subject.value } : {}),
            ...(Option.isSome(flags.limit) ? { limit: flags.limit.value } : {}),
            ...(Option.isSome(flags.before) ? { before: flags.before.value } : {}),
          },
          RunsResult,
        );
        const last = runs.at(-1);
        if (more === true && last !== undefined) {
          yield* Console.error(`More runs follow: pass --before ${last.runId} for the next page.`);
        }
        // A workflow skips what was never its to do, and that is most of what a trigger brings.
        const listed = Option.isSome(flags.status)
          ? runs
          : runs.filter((run) => run.status !== "skipped" || run.parentRunId !== null);
        if (flags.json) return yield* printJson(listed);
        for (const run of listed) yield* Console.log(runLine(run));
      }),
    ).pipe(reportThreadErrors),
  ),
);

const showCommand = Command.make("show", {
  ...projectLocationFlags,
  run: runArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a run and its steps."),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.show")(function* (tools) {
        yield* printRun(yield* readRun(tools, flags.run), flags.json);
      }),
    ).pipe(reportThreadErrors),
  ),
);

/** Why `action` would leave the run as it is, or undefined when it would act. */
const noOpReason = (action: "resume" | "cancel", run: WorkflowRun) => {
  if (action === "cancel") {
    return run.endedAt === null
      ? undefined
      : `Run ${run.runId} is ${run.status}; nothing to cancel.`;
  }
  return run.status === "paused"
    ? undefined
    : `Run ${run.runId} is ${run.status}; nothing to resume.`;
};

const steer = Effect.fn("cli.workflow.steer")(function* (
  tools: ServerTools,
  action: "resume" | "cancel",
  flags: { readonly run: string; readonly json: boolean; readonly reason: Option.Option<string> },
) {
  const before = yield* readRun(tools, flags.run);
  const skipped = noOpReason(action, before.run);
  if (skipped !== undefined) {
    // Stderr, so --json output stays the run alone.
    yield* Console.error(skipped);
    return yield* printRun(before, flags.json);
  }
  const after = yield* tools.call(
    "supaterm_workflow",
    {
      action,
      runId: flags.run,
      ...(Option.isSome(flags.reason) ? { reason: flags.reason.value } : {}),
    },
    RunResult,
  );
  yield* printRun(after, flags.json);
});

const resumeCommand = Command.make("resume", {
  ...projectLocationFlags,
  run: runArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Retry the failed step of a paused run."),
  Command.withHandler((flags) =>
    withWorkflowTools(flags, (tools) =>
      steer(tools, "resume", { ...flags, reason: Option.none() }),
    ).pipe(reportThreadErrors),
  ),
);

const cancelCommand = Command.make("cancel", {
  ...projectLocationFlags,
  run: runArgument,
  reason: Flag.String("reason").pipe(
    Flag.withDescription("Why you cancelled it. Saved with the run."),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Cancel a run."),
  Command.withHandler((flags) =>
    withWorkflowTools(flags, (tools) => steer(tools, "cancel", flags)).pipe(reportThreadErrors),
  ),
);

const signalCommand = Command.make("signal", {
  ...projectLocationFlags,
  value: Argument.String("value").pipe(
    Argument.withDescription('Value to send, as JSON. To answer a question, pass {"choice": ...}.'),
  ),
  run: Flag.String("run").pipe(Flag.withDescription("Run id. Pass with --wait."), Flag.optional),
  wait: Flag.String("wait").pipe(
    Flag.withDescription("Name of the wait or question in that run."),
    Flag.optional,
  ),
  workflow: Flag.String("workflow").pipe(
    Flag.withDescription("Workflow name, if you don't know the run id. Pass with --channel."),
    Flag.optional,
  ),
  channel: Flag.String("channel").pipe(
    Flag.withDescription("The channel the run is waiting on."),
    Flag.optional,
  ),
  id: Flag.String("id").pipe(
    Flag.withDescription(
      "A name for this signal. Reuse it when you retry, so the run gets the signal once.",
    ),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Wake a waiting run, or answer its question."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const value = yield* jsonArgument(flags.value, "The value");
      const byRun = Option.isSome(flags.run) || Option.isSome(flags.wait);
      const byChannel = Option.isSome(flags.workflow) || Option.isSome(flags.channel);
      if (byRun && byChannel) {
        return yield* new ThreadUsageError({
          detail:
            "Address a signal with --run and --wait, or with --workflow and --channel, not both.",
        });
      }
      const completeRun = Option.isSome(flags.run) && Option.isSome(flags.wait);
      const completeChannel = Option.isSome(flags.workflow) && Option.isSome(flags.channel);
      if (!completeRun && !completeChannel) {
        return yield* new ThreadUsageError({
          detail: "Address a signal with --run and --wait, or with --workflow and --channel.",
        });
      }
      // An agent answers through this command, so its answer is named after its thread.
      const callingThread = (yield* HostProcess.Environment).SUPATERM_THREAD_ID?.trim();
      const threadTitle =
        callingThread === undefined || callingThread === ""
          ? undefined
          : yield* withWorkflowTools(flags, (tools) =>
              tools.call(
                "supaterm_thread_read",
                { threadId: callingThread, limit: 1, runLimit: 1 },
                ThreadTitleResult,
              ),
            ).pipe(
              Effect.map(({ thread }) => thread.title.trim()),
              Effect.orElseSucceed(() => undefined),
            );
      yield* withWorkflowTools(
        // Named on the answer to a question it sends.
        { ...flags, clientLabel: threadTitle || "supaterm workflow signal" },
        Effect.fn("cli.workflow.signal")(function* (tools) {
          const { delivery, alreadyDelivered } = yield* tools.call(
            "supaterm_workflow",
            {
              action: "signal",
              value,
              ...(Option.isSome(flags.run) ? { runId: flags.run.value } : {}),
              ...(Option.isSome(flags.wait) ? { wait: flags.wait.value } : {}),
              ...(Option.isSome(flags.workflow) ? { workflow: flags.workflow.value } : {}),
              ...(Option.isSome(flags.channel) ? { channel: flags.channel.value } : {}),
              ...(Option.isSome(flags.id) ? { signalId: flags.id.value } : {}),
            },
            SignalResult,
          );
          if (flags.json) {
            return yield* printJson({ delivery, alreadyDelivered: alreadyDelivered === true });
          }
          yield* Console.log(
            alreadyDelivered === true
              ? "Already delivered."
              : delivery === "delivered"
                ? "Delivered."
                : "Kept until a run waits for it.",
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const withdrawCommand = Command.make("withdraw", {
  ...projectLocationFlags,
  run: Flag.String("run").pipe(Flag.withDescription("Run id.")),
  wait: Flag.String("wait").pipe(Flag.withDescription("Name of the question in that run.")),
  reason: Flag.String("reason").pipe(
    Flag.withDescription("Why you withdrew it. Saved with the question."),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Drop a run's open question. The run continues as if the question timed out.",
  ),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.withdraw")(function* (tools) {
        const { withdrawal, ...result } = yield* tools.call(
          "supaterm_workflow",
          {
            action: "withdraw",
            runId: flags.run,
            wait: flags.wait,
            ...(Option.isSome(flags.reason) ? { reason: flags.reason.value } : {}),
          },
          WithdrawResult,
        );
        if (withdrawal === "not_open") {
          // Stderr, so --json output stays the run alone.
          yield* Console.error(
            `Run ${flags.run} has no open question "${flags.wait}"; nothing to withdraw.`,
          );
        }
        yield* printRun(result, flags.json);
      }),
    ).pipe(reportThreadErrors),
  ),
);

const questionsCommand = Command.make("questions", {
  ...projectLocationFlags,
  kind: Flag.String("kind").pipe(
    Flag.withDescription("Only questions of this kind, from the workflow's `asks`."),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("List the questions waiting for a person."),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.questions")(function* (tools) {
        const { questions } = yield* tools.call(
          "supaterm_workflow",
          { action: "questions", ...(Option.isSome(flags.kind) ? { kind: flags.kind.value } : {}) },
          QuestionsResult,
        );
        if (flags.json) return yield* printJson(questions);
        for (const question of questions) {
          yield* Console.log(
            [question.runId, question.name, question.kind ?? ""].join("  ").trimEnd(),
          );
          yield* printJson(question.request);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const hooksCommand = Command.make("hooks", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "List the paths that start runs. Add them to the server's address. They contain secrets, so don't share them.",
  ),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.hooks")(function* (tools) {
        const { hooks } = yield* tools.call("supaterm_workflow", { action: "hooks" }, HooksResult);
        if (flags.json) return yield* printJson(hooks);
        for (const hook of hooks) {
          yield* Console.log(`${hook.workflow}  ${hook.name}  ${hook.path}`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const StoreResult = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.Json })),
});
const keyArgument = Argument.String("key").pipe(Argument.withDescription("Key in the store."));

const storeListCommand = Command.make("list", {
  ...projectLocationFlags,
  prefix: Argument.String("prefix").pipe(
    Argument.withDescription("Only keys that start with this."),
    Argument.withDefault(""),
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("List what workflows keep in the store."),
  Command.withHandler((flags) =>
    withWorkflowTools(
      flags,
      Effect.fn("cli.workflow.store.list")(function* (tools) {
        const { entries } = yield* tools.call(
          "supaterm_workflow",
          { action: "store", ...(flags.prefix === "" ? {} : { key: flags.prefix }) },
          StoreResult,
        );
        if (flags.json) return yield* printJson(entries);
        for (const entry of entries) {
          yield* Console.log(entry.key);
          yield* printJson(entry.value);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const storeSetCommand = Command.make("set", {
  ...projectLocationFlags,
  key: keyArgument,
  value: Argument.String("value").pipe(Argument.withDescription("The value, as JSON.")),
}).pipe(
  Command.withDescription("Set a key in the store."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const value = yield* jsonArgument(flags.value, "The value");
      yield* withWorkflowTools(
        { ...flags, json: false },
        Effect.fn("cli.workflow.store.set")(function* (tools) {
          yield* tools.call(
            "supaterm_workflow",
            { action: "store_set", key: flags.key, value },
            StoreResult,
          );
          yield* Console.log(`Set ${flags.key}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const storeDeleteCommand = Command.make("delete", {
  ...projectLocationFlags,
  key: keyArgument,
}).pipe(
  Command.withDescription("Delete a key from the store."),
  Command.withHandler((flags) =>
    withWorkflowTools(
      { ...flags, json: false },
      Effect.fn("cli.workflow.store.delete")(function* (tools) {
        yield* tools.call(
          "supaterm_workflow",
          { action: "store_delete", key: flags.key },
          StoreResult,
        );
        yield* Console.log(`Deleted ${flags.key}.`);
      }),
    ).pipe(reportThreadErrors),
  ),
);

const storeCommand = Command.make("store").pipe(
  Command.withDescription("See and change what workflows keep between runs."),
  Command.withSubcommands([storeListCommand, storeSetCommand, storeDeleteCommand]),
);

export const workflowCommand = Command.make("workflow").pipe(
  Command.withDescription("Start and manage workflow runs."),
  Command.withSubcommands([
    startCommand,
    listCommand,
    showCommand,
    resumeCommand,
    cancelCommand,
    signalCommand,
    withdrawCommand,
    questionsCommand,
    hooksCommand,
    storeCommand,
  ]),
);
