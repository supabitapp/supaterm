import { isOrchestrationV2RunUnsettled } from "@supaterm/contracts";
import { type EnvironmentThreadShell, resolveThreadConnectionStatus } from "./models.ts";
import { hasUnseenRunFailure } from "./threadSnooze.ts";

/**
 * Waiting (runtime "idle") is the agent parked on open subagents or monitors, blue like active
 * work rather than a false Done; commands left running, such as a dev server, read as ready.
 */
export type ThreadRowStatus =
  | ThreadRowConnectionStatus
  | "approval"
  | "input"
  | "action"
  | "request"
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
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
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
  // A guest is waiting on the owner; the agent's own requests come first.
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return "request";
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (isOrchestrationV2RunUnsettled(thread.runtime?.status)) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.remoteWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

type CompletionInput = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "latestRunQuiet"> | undefined;
};

/** The status a row shows: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadRowShownStatus(
  thread: ThreadRowStatusInput & CompletionInput,
): ThreadRowStatus {
  const status = resolveThreadRowStatus(thread);
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

export function hasUnseenCompletion(thread: CompletionInput): boolean {
  if (!thread.latestRun?.completedAt) return false;
  if (thread.latestRun.status === "interrupted" || thread.latestRun.status === "cancelled") {
    return false;
  }
  // A scheduled check that said nothing has no result to read.
  if (thread.source?.latestRunQuiet === true) return false;
  const completedAt = Date.parse(thread.latestRun.completedAt);
  if (Number.isNaN(completedAt)) return false;
  if (!thread.lastVisitedAt) return false;

  const lastVisitedAt = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAt)) return true;
  return completedAt > lastVisitedAt;
}
