import {
  CommandId,
  type EnvironmentId,
  MessageId,
  type OrchestrationV2Notification,
  type RunId,
  type ThreadId,
} from "@supaterm/contracts";
import * as KeyedLock from "@supaterm/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { runOutcome } from "../orchestration-v2/RestartBackgroundNote.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import { forkParked } from "../serverActivation.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { MAX_WAIT_TIMEOUT_MS } from "./threadAccess.ts";

interface Work {
  readonly callerThreadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  /** A message can move to a later run than the one it was sent into. */
  readonly messageId: MessageId | null;
  readonly link: string;
}

interface Watch extends Work {
  readonly key: string;
}

interface Ending {
  /** The turn that ended, so two messages one turn answered wake the caller once. */
  readonly id: string;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly summary: string;
  readonly text: string;
}

const LOCAL_WAIT_MS = 24 * 60 * 60 * 1000;
/** The stored watch outlives this, so a restart tries again. */
const RETRY = Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("5 minutes")]).pipe(
  Schedule.upTo({ duration: "7 days" }),
);

/** Wakes a thread once when work it started in another thread ends, across restarts of either. */
export class ThreadCompletionWatches extends Context.Service<
  ThreadCompletionWatches,
  { readonly watch: (work: Work) => Effect.Effect<void> }
>()("supaterm/mcp/ThreadCompletionWatches") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const forwarding = yield* PeerForwarding.PeerForwarding;
  const random = yield* SecureRandom.SecureRandom;
  const here = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  const callers = yield* KeyedLock.make<ThreadId>();
  // Runs outside the tool call's context, whose mode limits and span end with the call.
  const fork = yield* FiberMap.makeRuntime<never, string>();

  const ended = (watch: Watch, runId: RunId, status: string): Ending => ({
    id: runId,
    outcome:
      status === "completed" || status === "failed"
        ? status
        : status === "cancelled" || status === "interrupted"
          ? "cancelled"
          : "unknown",
    summary: `Thread ${status}`,
    text: `The work you started in ${watch.link} ended: ${status}. Read it with supaterm_thread_read threadId ${watch.threadId}${
      watch.environmentId === here ? "" : ` environmentId ${watch.environmentId}`
    }.`,
  });
  // The turn may still end, and a later watch on it must be able to say so.
  const lost = (watch: Watch, reason: string): Ending => ({
    id: `lost:${watch.messageId ?? watch.runId}`,
    outcome: "unknown",
    summary: "Thread no longer followed",
    text: `The work you started in ${watch.link} can no longer be followed: ${reason}`,
  });

  const endHere = Effect.fn("ThreadCompletionWatches.endHere")(
    function* (watch: Watch) {
      const thread = yield* threads.getThreadShell(watch.threadId);
      if (thread === null || thread.deletedAt !== null) {
        return lost(watch, "the thread was deleted.");
      }
      const waited = yield* threads
        .waitForThread({
          projectId: thread.projectId,
          threadId: watch.threadId,
          runId: watch.runId,
          ...(watch.messageId === null ? {} : { messageId: watch.messageId }),
          timeoutMs: LOCAL_WAIT_MS,
          untilDelegatedWorkSettled: true,
        })
        .pipe(Effect.repeat({ while: (result) => result.timedOut }));
      const run = waited.resultRun ?? waited.run;
      return run === null ? lost(watch, "it has no turn.") : ended(watch, run.id, runOutcome(run));
    },
    (effect, watch) =>
      effect.pipe(
        Effect.catchTags({
          ThreadManagementRunNotFoundError: () =>
            Effect.succeed(lost(watch, "its turn was removed.")),
        }),
      ),
  );

  const endThere = Effect.fn("ThreadCompletionWatches.endThere")(
    function* (watch: Watch) {
      const { thread } = yield* threads.getThreadRecords(watch.callerThreadId, []);
      const waited = yield* forwarding
        .waitForThread(
          {
            environmentId: here,
            requestNamespace: `completion-watch:${thread.id}`,
            thread: {
              threadId: thread.id,
              providerSessionId: `completion-watch:${watch.threadId}`,
              providerInstanceId: thread.providerInstanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
          },
          watch.environmentId,
          {
            threadId: watch.threadId,
            runId: watch.runId,
            timeoutMs: MAX_WAIT_TIMEOUT_MS,
            untilDelegatedWorkSettled: true,
          },
        )
        .pipe(
          Effect.repeat({
            while: (result) => result.timedOut,
            schedule: Schedule.spaced("1 second"),
          }),
        );
      return waited.resultRun === undefined
        ? ended(watch, waited.runId ?? watch.runId, waited.status)
        : ended(watch, waited.resultRun.runId, waited.resultRun.status);
    },
    (effect, watch) =>
      effect.pipe(
        // Any other code is the linked environment's answer, which asking again cannot change.
        Effect.catchIf(
          (error) =>
            error._tag === "OrchestratorMcpFailure" && error.code !== "orchestration_error",
          (error) => Effect.succeed(lost(watch, error.message)),
        ),
      ),
  );

  const notify = (watch: Watch, ending: Ending) =>
    callers.withLock(
      watch.callerThreadId,
      Effect.gen(function* () {
        const id = `completion-notice:${watch.callerThreadId}:${watch.environmentId}:${watch.threadId}:${ending.id}`;
        const messageId = MessageId.make(`message:${id}`);
        const { thread: caller, messages } = yield* threads.getThreadRecords(
          watch.callerThreadId,
          ["messages"],
          { messageIds: [messageId] },
        );
        if (
          messages.length === 0 &&
          caller.archivedAt === null &&
          caller.deletedAt === null &&
          caller.handoff?.state !== "departed"
        ) {
          yield* threads.dispatch({
            type: "message.dispatch",
            // A refused command id stays refused, and a later attempt may be accepted.
            commandId: CommandId.make(`server:${id}:${yield* random.uuidV4()}`),
            threadId: caller.id,
            messageId,
            text: ending.text,
            notification: {
              source: { kind: "system", launchedThreadId: watch.threadId },
              outcome: ending.outcome,
              summary: ending.summary,
            },
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "agent",
            creationSource: "server",
          });
        }
        yield* sql`DELETE FROM thread_completion_watches WHERE watch_key = ${watch.key}`;
      }),
    );

  const follow = (watch: Watch) =>
    Effect.sync(() =>
      fork(
        watch.key,
        Effect.gen(function* () {
          const ending = yield* watch.environmentId === here ? endHere(watch) : endThere(watch);
          yield* notify(watch, ending);
        }).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not follow started work yet", { watch: watch.key, cause }),
          ),
          Effect.retry(RETRY),
          Effect.ignoreCause({ log: true }),
        ),
        { onlyIfMissing: true },
      ),
    );

  /** An open task of the caller's own on this work, whose completion already wakes it. */
  const ownTaskWakes = (work: Work) =>
    threads.getThreadRecords(work.callerThreadId, ["subagents"]).pipe(
      Effect.map(({ subagents }) =>
        subagents.some(
          (task) =>
            task.result === null &&
            task.completionDelivery?.state !== "disposed" &&
            (work.environmentId === here
              ? task.childThreadId === work.threadId
              : task.remoteChild?.environmentId === work.environmentId &&
                task.remoteChild.threadId === work.threadId &&
                task.remoteChild.runId === work.runId),
        ),
      ),
      Effect.orElseSucceed(() => false),
    );

  const watch: ThreadCompletionWatches["Service"]["watch"] = Effect.fn(
    "ThreadCompletionWatches.watch",
  )(function* (work) {
    const isSelf = work.environmentId === here && work.threadId === work.callerThreadId;
    if (isSelf || (yield* ownTaskWakes(work))) return;
    const key = [
      work.callerThreadId,
      work.environmentId,
      work.threadId,
      work.messageId ?? work.runId,
    ].join("\n");
    yield* sql`
      INSERT INTO thread_completion_watches ${sql.insert({
        watch_key: key,
        caller_thread_id: work.callerThreadId,
        environment_id: work.environmentId,
        thread_id: work.threadId,
        run_id: work.runId,
        message_id: work.messageId,
        link: work.link,
      })}
      ON CONFLICT (watch_key) DO NOTHING
    `.pipe(
      // The work has started, so it is still followed until this server stops.
      Effect.catchCause((cause) => Effect.logWarning("Could not store a completion watch", cause)),
    );
    yield* follow({ ...work, key });
  });

  yield* forkParked(
    sql<Watch>`
      SELECT
        watch_key AS "key",
        caller_thread_id AS "callerThreadId",
        environment_id AS "environmentId",
        thread_id AS "threadId",
        run_id AS "runId",
        message_id AS "messageId",
        link
      FROM thread_completion_watches
    `.pipe(
      Effect.flatMap(Effect.forEach(follow, { discard: true })),
      Effect.ignoreCause({ log: true }),
    ),
  );

  return ThreadCompletionWatches.of({ watch });
});

export const layer = Layer.effect(ThreadCompletionWatches, make);

/** For a tool that started or messaged a thread: wakes its calling thread when that work ends. */
export const wakeWhenDone = Effect.fn("ThreadCompletionWatches.wakeWhenDone")(function* (
  requested: boolean | undefined,
  started: {
    readonly threadId: ThreadId;
    readonly runId: RunId | null;
    readonly messageId?: MessageId;
    readonly link?: string | undefined;
  },
  environmentId?: EnvironmentId,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (requested !== true || scope.thread === undefined || started.runId === null) return;
  const watches = yield* ThreadCompletionWatches;
  yield* watches.watch({
    callerThreadId: scope.thread.threadId,
    environmentId: environmentId ?? scope.environmentId,
    threadId: started.threadId,
    runId: started.runId,
    messageId: started.messageId ?? null,
    link: started.link ?? started.threadId,
  });
});
