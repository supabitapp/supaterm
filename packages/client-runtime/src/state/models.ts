import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { isThreadPullRequestDismissed, threadPullRequestsOf } from "../threadPullRequests.ts";
import {
  isOrchestrationV2RunInProgress,
  isOrchestrationV2RunInterruptible,
  isOrchestrationV2RunUnsettled,
  type ThreadLinkedPullRequest,
  type EnvironmentId,
  type MessageId,
  type OrchestrationProjectShell,
  type OrchestrationV2ProviderGoal,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type PlanId,
  type ProjectId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type RunId,
  type ThreadId,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";

import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import { type Msg } from "gt-i18n";

export interface EnvironmentProject extends OrchestrationProjectShell {
  readonly environmentId: EnvironmentId;
  readonly isScratch?: true;
}

/**
 * The projection stays nested so the server projection and all structurally
 * shared collections retain their identities.
 */
export interface EnvironmentThread {
  readonly environmentId: EnvironmentId;
  readonly projection: OrchestrationV2ThreadProjection;
}

type ProjectionTurnItem = OrchestrationV2ThreadProjection["turnItems"][number];
type StreamedProjectionTurnItem = Extract<
  ProjectionTurnItem,
  { readonly type: "assistant_message" | "reasoning" }
>;

/** A turn item without the fields that move while it streams. */
export type ThreadStructureTurnItem =
  | Exclude<ProjectionTurnItem, StreamedProjectionTurnItem>
  | Omit<Extract<ProjectionTurnItem, { readonly type: "assistant_message" }>, "text" | "updatedAt">
  | Omit<Extract<ProjectionTurnItem, { readonly type: "reasoning" }>, "text" | "updatedAt">;

export type ThreadStructureVisibleTurnItem = Omit<
  OrchestrationV2ThreadProjection["visibleTurnItems"][number],
  "item"
> & {
  readonly item: ThreadStructureTurnItem;
};

/**
 * A thread projection without the fields that move while a reply streams or when the thread
 * is opened, so a reader of the quiet thread cannot depend on them and go stale. A full
 * projection is assignable to it.
 */
export type ThreadStructureThread = Omit<
  OrchestrationV2ThreadProjection["thread"],
  "updatedAt" | "lastVisitedAt" | "opens"
>;

export type ThreadStructure = Omit<
  OrchestrationV2ThreadProjection,
  "thread" | "turnItems" | "visibleTurnItems" | "updatedAt"
> & {
  readonly thread: ThreadStructureThread;
  readonly turnItems: ReadonlyArray<ThreadStructureTurnItem>;
  readonly visibleTurnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
};

export interface EnvironmentThreadStructure {
  readonly environmentId: EnvironmentId;
  readonly projection: ThreadStructure;
}

export interface ThreadRunSummary {
  readonly runId: RunId;
  readonly status: OrchestrationV2RunStatus;
  readonly requestedAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly assistantMessageId: MessageId | null;
  readonly turnEnded?: boolean;
  /**
   * Set while the run is open but its provider has not started a turn, so the
   * provider is still launching and nothing is generating. Clients show it
   * instead of "Thinking".
   */
  readonly providerStartingLabel?: string;
  /** `providerStartingLabel` as a `msg()` string; display sites resolve this one. */
  readonly providerStartingLabelMsg?: string | Msg;
  /** The starting provider, so clients can show its logo beside the label. */
  readonly providerStarting?: {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
  };
  readonly sourcePlanRef?: {
    readonly threadId: ThreadId;
    readonly planId: PlanId;
  };
}

export interface ThreadRuntimeSummary {
  readonly status: OrchestrationV2RunStatus | "idle";
  readonly activeRunId: RunId | null;
  readonly activityStartedAt?: string | null | undefined;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerName: string | null;
  readonly lastError: string | null;
  readonly lastErrorClass?: OrchestrationV2ProviderFailureClass | null;
  readonly lastErrorCode?: string | null;
  /** The record `lastError` came from, with its change time so a repeated failure differs. */
  readonly lastErrorSource?: string | null;
  readonly usageLimitResetAt?: string | null;
  readonly updatedAt: string;
}

/** The runtime summary a thread's structure determines; see ThreadStructure. */
export type ThreadStructureRuntime = Omit<ThreadRuntimeSummary, "updatedAt">;

export function threadRuntimeIsUnsettled(
  runtime: ThreadStructureRuntime | null | undefined,
): boolean {
  return isOrchestrationV2RunUnsettled(runtime?.status);
}

/** Every status cached from an environment that is not connected may be stale, so each of its rows shows the connection. */
export function resolveThreadConnectionStatus(
  thread: Pick<EnvironmentThreadShell, "connectionPhase">,
): "connecting" | "reconnecting" | "offline" | null {
  switch (thread.connectionPhase) {
    case "connecting":
      return "connecting";
    case "reconnecting":
      return "reconnecting";
    case "available":
    case "offline":
    case "error":
    case "unsupported":
      return "offline";
    default:
      return null;
  }
}

export function threadRuntimeCanArchive(runtime: ThreadRuntimeSummary | null | undefined): boolean {
  if (runtime?.status === "queued") return runtime.activeRunId === null;
  return !isOrchestrationV2RunInterruptible(runtime?.status);
}

/** The server refuses Mark as Done while a run is in progress, until Stop ends it. */
export function threadRuntimeBlocksDone(runtime: ThreadRuntimeSummary | null | undefined): boolean {
  if (runtime?.status === "queued") return runtime.activeRunId !== null;
  return isOrchestrationV2RunInProgress(runtime?.status);
}

export interface EnvironmentThreadShell {
  readonly environmentId: EnvironmentId;
  readonly connectionPhase?: EnvironmentConnectionPhase | undefined;
  /** A task it delegated to a linked environment is at work while it has no state of its own. */
  readonly remoteWorking?: boolean | undefined;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection: OrchestrationV2ThreadShell["modelSelection"];
  readonly runtimeMode: OrchestrationV2ThreadShell["runtimeMode"];
  readonly interactionMode: OrchestrationV2ThreadShell["interactionMode"];
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly lineage: OrchestrationV2ThreadShell["lineage"];
  readonly forkedFrom: OrchestrationV2ThreadShell["forkedFrom"];
  readonly linkOrigin: OrchestrationV2ThreadShell["linkOrigin"] | null;
  /** The thread in a linked environment that delegated this one, if one did. */
  readonly delegatedFrom: OrchestrationV2ThreadShell["delegatedFrom"] | null;
  readonly handoff: NonNullable<OrchestrationV2ThreadShell["handoff"]> | null;
  readonly activeProviderThreadId: OrchestrationV2ThreadShell["activeProviderThreadId"];
  readonly latestRun: ThreadRunSummary | null;
  readonly runtime: ThreadRuntimeSummary | null;
  /** `null` when the environment's server predates work time tracking. */
  readonly completedWorkMs: number | null;
  readonly blockedOnThreadWait?: boolean;
  readonly latestUserMessageAt: string | null;
  readonly latestUserAuthoredMessageAt?: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingUserInputAt?: string | null;
  readonly pendingSubagentRequest?: PendingSubagentRequest | null;
  readonly hasActionableProposedPlan: boolean;
  readonly pendingBackgroundTasks: ReadonlyArray<
    NonNullable<OrchestrationV2ThreadShell["pendingBackgroundTasks"]>[number]
  >;
  readonly runningSubagentCount?: number;
  readonly providerInstanceHistory: ReadonlyArray<ProviderInstanceId>;
  readonly goal: OrchestrationV2ProviderGoal | null;
  readonly itemCount: number;
  readonly visibleItemCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly doneOverride: "done" | "active" | null;
  readonly doneAt: string | null;
  readonly reopenedAt: string | null;
  readonly snoozedUntil: string | null;
  readonly snoozedAt: string | null;
  readonly limitRecovery?: import("@supaterm/contracts").OrchestrationV2LimitRecovery | null;
  readonly pinnedAt: string | null;
  readonly autoMarkDoneDisabledAt?: string | null;
  readonly pinOrderKey: string | null;
  readonly activeOrderKey: string | null;
  readonly activeOrderAt?: string | null;
  readonly group?: OrchestrationV2ThreadShell["group"];
  readonly pullRequests: ReadonlyArray<import("@supaterm/contracts").ThreadPullRequestLink>;
  readonly linkedPullRequest?: ThreadLinkedPullRequest | null;
  readonly branchPullRequest?: ThreadLinkedPullRequest | null;
  /** Absent from rows built before issue linking; the server sends an empty list. */
  readonly issues?: ReadonlyArray<import("@supaterm/contracts").ThreadIssueLink>;
  /**
   * Server-tracked visited watermark. `undefined` means the environment's
   * server predates visited tracking and clients should fall back to any
   * local visited state they keep.
   */
  readonly lastVisitedAt?: string | null;
  /** Server-tracked open history for search ranking. */
  readonly opens?: import("@supaterm/contracts").OrchestrationV2ThreadOpens | null;
  readonly titleRegeneration?: { readonly requestId: string; readonly startedAt: string } | null;
  readonly deletedAt: string | null;
  readonly source: OrchestrationV2ThreadShell;
}

function iso(value: DateTime.Utc): string {
  return DateTime.formatIso(value);
}

function nullableIso(value: DateTime.Utc | null): string | null {
  return value === null ? null : iso(value);
}

/** Whether a delegated child's thread is at work now, read the way its own row reads. */
export function delegatedChildIsWorking(thread: OrchestrationV2ThreadShell): boolean {
  return threadRuntimeIsUnsettled(shellRuntime(thread)) && thread.blockedOnThreadWait !== true;
}

// Only work the agent waits on holds it: commands and monitors it left running
// unmarked, such as a dev server, present the run's own status. The
// server suppresses the roster while an interruptible activity run exists, so a
// remaining roster is stronger than checkpoint-oriented waiting.
export function shellRuntime(thread: OrchestrationV2ThreadShell): ThreadRuntimeSummary | null {
  const parkAtIdle =
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) &&
    thread.status !== "failed";
  if (thread.latestRunId === null && thread.activityRunStatus == null && !parkAtIdle) {
    return null;
  }
  const status = parkAtIdle ? "idle" : (thread.activityRunStatus ?? thread.status);
  return {
    status,
    activeRunId: thread.activeRunId,
    activityStartedAt:
      thread.activityRunStartedAt === undefined
        ? undefined
        : nullableIso(thread.activityRunStartedAt),
    providerInstanceId: thread.providerInstanceId,
    providerName: null,
    lastError: thread.lastError ?? null,
    lastErrorClass: thread.lastErrorClass ?? null,
    lastErrorCode: thread.lastErrorCode ?? null,
    usageLimitResetAt: thread.usageLimitResetAt ?? null,
    updatedAt: iso(thread.updatedAt),
  };
}

export function scopeProject(
  environmentId: EnvironmentId,
  project: OrchestrationProjectShell,
): EnvironmentProject {
  return { ...project, environmentId };
}

export type PendingSubagentRequest = "approval" | "user_input";

export function presentThreadShell(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
  pendingSubagentRequest: PendingSubagentRequest | null = null,
): EnvironmentThreadShell {
  const updatedAt = iso(thread.updatedAt);
  const latestRun =
    thread.latestRunId === null
      ? null
      : ({
          runId: thread.latestRunId,
          status: thread.status === "idle" ? "completed" : thread.status,
          requestedAt: nullableIso(thread.latestRunRequestedAt ?? null),
          startedAt: nullableIso(thread.latestRunStartedAt ?? null),
          completedAt:
            thread.latestRunCompletedAt === undefined
              ? !isOrchestrationV2RunUnsettled(thread.status)
                ? updatedAt
                : null
              : nullableIso(thread.latestRunCompletedAt),
          assistantMessageId: null,
        } satisfies ThreadRunSummary);
  const runtime = shellRuntime(thread);
  const waitsOnUserAction = backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? []);
  // The newest of an open question and every marked wait, so a snooze outlasts unrelated runs
  // and any fresh ask wakes it. ISO stamps from the projection, so the newest sorts last.
  const pendingUserInputAt = (thread.pendingBackgroundTasks ?? []).reduce<string | null>(
    (newest, task) =>
      task.needsUserAction === true &&
      task.needsUserActionAt !== undefined &&
      (newest === null || task.needsUserActionAt > newest)
        ? task.needsUserActionAt
        : newest,
    thread.pendingRuntimeRequest?.kind === "user_input"
      ? iso(thread.pendingRuntimeRequest.createdAt)
      : null,
  );
  const pullRequests = threadPullRequestsOf(thread);
  const branchPullRequest = thread.branchPullRequest ?? null;
  return {
    environmentId,
    id: thread.id,
    projectId: thread.projectId,
    title:
      thread.lineage.relationshipToParent === "subagent"
        ? formatSubagentDisplayTitle(thread.title)
        : thread.title,
    providerInstanceId: thread.providerInstanceId,
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    branch: thread.branch,
    worktreePath: thread.worktreePath,
    pullRequests,
    linkedPullRequest: thread.linkedPullRequest ?? null,
    branchPullRequest:
      branchPullRequest && !isThreadPullRequestDismissed(pullRequests, branchPullRequest.url)
        ? branchPullRequest
        : null,
    issues: thread.issues ?? [],
    lineage: thread.lineage,
    forkedFrom: thread.forkedFrom,
    linkOrigin: thread.linkOrigin ?? null,
    delegatedFrom: thread.delegatedFrom ?? null,
    handoff: thread.handoff ?? null,
    activeProviderThreadId: thread.activeProviderThreadId,
    latestRun,
    runtime,
    completedWorkMs: thread.completedWorkMs ?? null,
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
    latestUserMessageAt: nullableIso(thread.latestUserMessageAt),
    ...(thread.latestUserAuthoredMessageAt === undefined
      ? {}
      : { latestUserAuthoredMessageAt: nullableIso(thread.latestUserAuthoredMessageAt) }),
    hasPendingApprovals:
      thread.pendingRuntimeRequest !== null &&
      thread.pendingRuntimeRequest.kind !== "user_input" &&
      thread.pendingRuntimeRequest.kind !== "auth_refresh",
    // Async questions count too, so a thread with any open question leaves Working. So does a
    // wait on work only the user can finish; that has no card, and its own end wakes the agent.
    hasPendingUserInput: thread.pendingRuntimeRequest?.kind === "user_input" || waitsOnUserAction,
    pendingUserInputAt,
    pendingSubagentRequest,
    hasActionableProposedPlan: thread.hasActionableProposedPlan,
    pendingBackgroundTasks: thread.pendingBackgroundTasks ?? [],
    runningSubagentCount:
      thread.runningSubagentCount ??
      (thread.pendingBackgroundTasks ?? []).filter((task) => task.kind === "subagent").length,
    providerInstanceHistory: thread.providerInstanceHistory ?? [],
    goal: thread.goal ?? null,
    itemCount: thread.itemCount,
    visibleItemCount: thread.visibleItemCount,
    createdAt: iso(thread.createdAt),
    updatedAt,
    archivedAt: nullableIso(thread.archivedAt),
    doneOverride: thread.doneOverride,
    doneAt: nullableIso(thread.doneAt),
    reopenedAt: nullableIso(thread.reopenedAt ?? null),
    snoozedUntil: nullableIso(thread.snoozedUntil ?? null),
    snoozedAt: nullableIso(thread.snoozedAt ?? null),
    limitRecovery: thread.limitRecovery ?? null,
    pinnedAt: nullableIso(thread.pinnedAt ?? null),
    autoMarkDoneDisabledAt: nullableIso(thread.autoMarkDoneDisabledAt ?? null),
    pinOrderKey: thread.pinOrderKey ?? null,
    activeOrderKey: thread.activeOrderKey ?? null,
    ...(thread.activeOrderAt === undefined
      ? {}
      : { activeOrderAt: nullableIso(thread.activeOrderAt) }),
    ...(thread.group ? { group: thread.group } : {}),
    ...(thread.lastVisitedAt === undefined
      ? {}
      : { lastVisitedAt: nullableIso(thread.lastVisitedAt) }),
    opens: thread.opens ?? null,
    titleRegeneration:
      thread.titleRegeneration == null
        ? null
        : {
            requestId: thread.titleRegeneration.requestId,
            startedAt: iso(thread.titleRegeneration.startedAt),
          },
    deletedAt: nullableIso(thread.deletedAt),
    source: thread,
  };
}

export function scopeThreadShell(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
): EnvironmentThreadShell {
  return presentThreadShell(environmentId, thread);
}

const THREAD_PROVIDER_STACK_LIMIT = 3;

export function resolveThreadProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
): ReadonlyArray<ProviderInstanceId> {
  const current = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const previous = thread.providerInstanceHistory.filter((instanceId) => instanceId !== current);
  return [...previous.slice(-(THREAD_PROVIDER_STACK_LIMIT - 1)), current];
}

/**
 * Both shell and detail timers count from the activity-owning run's work
 * start, never last activity. A wake or steer keeps the start of the work it
 * continues.
 */
export function resolveThreadWorkingStartedAt(input: {
  readonly latestRun: Pick<
    ThreadRunSummary,
    "runId" | "startedAt" | "requestedAt" | "completedAt"
  > | null;
  readonly runtime: Pick<ThreadRuntimeSummary, "activeRunId" | "activityStartedAt"> | null;
}): string | null {
  const valid = (value: string | null | undefined) =>
    value != null && Number.isFinite(Date.parse(value)) ? value : null;
  if (input.runtime?.activityStartedAt !== undefined) return valid(input.runtime.activityStartedAt);
  const run = input.latestRun;
  if (run?.completedAt === null && run.runId === input.runtime?.activeRunId) {
    return valid(run.startedAt) ?? valid(run.requestedAt);
  }
  return null;
}
