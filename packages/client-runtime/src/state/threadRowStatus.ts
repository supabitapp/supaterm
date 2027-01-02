import { isOrchestrationV2RunUnsettled } from "@supaterm/contracts/orchestrationV2";
import {
  type EnvironmentThreadShell,
  resolveThreadConnectionStatus,
  hasUnseenPermissionDenial,
} from "./models.ts";
import { hasUnseenRunFailure } from "./threadSnooze.ts";

/**
 * Waiting (runtime "idle") is the agent parked on open subagents or monitors, grey like active
 * work rather than a false Done; commands left running, such as a dev server, read as ready.
 */
export type ThreadRowStatus =
  | ThreadRowConnectionStatus
  | "approval"
  | "input"
  | "action"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export type ThreadRowConnectionStatus = "connecting" | "reconnecting" | "offline";

export function isThreadRowConnectionStatus(status: string): status is ThreadRowConnectionStatus {
  return status === "connecting" || status === "reconnecting" || status === "offline";
}

type ThreadRowStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "childWorking"
> & {
  readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"];
  readonly source?: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest"> | undefined;
};

/** Input with no question to answer: the agent waits on work only the user can finish. */
function waitsOnlyOnUserAction(
  thread: Pick<
    ThreadRowStatusInput,
    "pendingSubagentRequest" | "source" | "pendingBackgroundTasks"
  >,
): boolean {
  return (
    thread.pendingSubagentRequest !== "user_input" &&
    thread.source?.pendingRuntimeRequest?.kind !== "user_input" &&
    (thread.pendingBackgroundTasks ?? []).some((task) => task.needsUserAction === true)
  );
}

export function resolvePendingThreadRequest(
  thread: Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "pendingSubagentRequest"
  >,
): "approval" | "input" | null {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "input";
  }
  return null;
}

export function resolveThreadRowStatus(thread: ThreadRowStatusInput): ThreadRowStatus {
  const connectionStatus = resolveThreadConnectionStatus(thread);
  if (connectionStatus !== null) return connectionStatus;
  const pendingRequest = resolvePendingThreadRequest(thread);
  if (pendingRequest === "input" && waitsOnlyOnUserAction(thread)) return "action";
  if (pendingRequest !== null) return pendingRequest;
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (isOrchestrationV2RunUnsettled(thread.runtime?.status)) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.childWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

type CompletionInput = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
  readonly source?:
    | Pick<
        EnvironmentThreadShell["source"],
        "latestRunQuiet" | "lastResultAt" | "latestRunPermissionDenied"
      >
    | undefined;
};

/** The status a row shows: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadRowShownStatus(
  thread: ThreadRowStatusInput & CompletionInput,
): ThreadRowStatus {
  const status = resolveThreadRowStatus(thread);
  if (status === "ready" && hasUnseenPermissionDenial(thread)) return "action";
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

export function threadPickerStatus(thread: ThreadRowStatusInput & CompletionInput) {
  const status = resolveThreadRowShownStatus(thread);
  return status === "ready" && !hasUnseenCompletion(thread) ? null : status;
}

export function hasUnseenCompletion(thread: CompletionInput): boolean {
  if (!thread.latestRun?.completedAt) return false;
  if (thread.latestRun.status === "interrupted" || thread.latestRun.status === "cancelled") {
    return false;
  }
  const completedAt =
    thread.source?.latestRunQuiet === true
      ? (thread.source.lastResultAt?.epochMilliseconds ?? NaN)
      : Date.parse(thread.latestRun.completedAt);
  if (Number.isNaN(completedAt)) return false;
  if (!thread.lastVisitedAt) return false;

  const lastVisitedAt = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAt)) return true;
  return completedAt > lastVisitedAt;
}

/** Whether a row's title stands out: the thread wants an answer, or has news not yet read. */
export function threadRowStandsOut(input: {
  readonly status: ThreadRowStatus | "preparing";
  readonly isUnread: boolean;
  readonly isWoke: boolean;
}): boolean {
  switch (input.status) {
    case "approval":
    case "input":
    case "action":
    case "failed":
    case "limited":
      return true;
    case "ready":
      return input.isUnread || input.isWoke;
    default:
      return false;
  }
}

// Most urgent first. Ready is a finished run not yet read.
const THREAD_ATTENTION = [
  "approval",
  "input",
  "action",
  "failed",
  "limited",
  "ready",
] as const satisfies ReadonlyArray<ThreadRowStatus>;

export type ThreadAttention = (typeof THREAD_ATTENTION)[number];

/** The statuses the threads' rows show. Ready is a finished run not yet read. */
export function threadsShownStatuses(
  threads: ReadonlyArray<ThreadRowStatusInput & CompletionInput>,
): ReadonlySet<ThreadRowStatus> {
  return new Set(
    threads.flatMap((thread) => {
      const status = resolveThreadRowShownStatus(thread);
      return status !== "ready" || hasUnseenCompletion(thread) ? [status] : [];
    }),
  );
}

/** What the threads want from the user, for a heading that hides their rows. */
export function threadsAttention(
  threads: ReadonlyArray<ThreadRowStatusInput & CompletionInput>,
): ThreadAttention[] {
  const statuses = threadsShownStatuses(threads);
  return THREAD_ATTENTION.filter((kind) => statuses.has(kind));
}

/**
 * Whether a thread listed in Needs you adds to its number. A captain is listed there while it and
 * its threads work, so it counts only once one of them wants the user.
 */
export const countsInNeedsYou = <
  Thread extends ThreadRowStatusInput & CompletionInput & { readonly captain?: unknown },
>(
  thread: Thread,
  isWorking: (thread: Thread) => boolean,
): boolean => (thread.captain ? threadsAttention([thread]).length > 0 : !isWorking(thread));
