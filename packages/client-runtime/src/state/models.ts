import { backgroundWorkHoldsCompletion } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { backgroundWorkNeedsUserAction } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { isThreadPullRequestDismissed, threadPullRequestsOf } from "../threadPullRequests.ts";
import type {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@supaterm/contracts/orchestrationProject";
import {
  isOrchestrationV2RunInProgress,
  isOrchestrationV2RunInterruptible,
  isOrchestrationV2RunUnsettled,
  type OrchestrationV2ProviderGoal,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ThreadLinkedPullRequest } from "@supaterm/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";

import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
export function hasUnseenPermissionDenial(thread: {
  readonly latestRun: Pick<ThreadRunSummary, "completedAt"> | null;
  readonly lastVisitedAt?: string | null | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "latestRunPermissionDenied"> | undefined;
}): boolean {
  if (thread.source?.latestRunPermissionDenied !== true) return false;
  const endedAtMs = Date.parse(thread.latestRun?.completedAt ?? "");
  return !(Date.parse(thread.lastVisitedAt ?? "") >= endedAtMs);
}
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import { type Msg } from "gt-i18n";

export interface EnvironmentProject extends OrchestrationProjectShell {
  readonly environmentId: EnvironmentId;
  readonly isScratch?: true;
  /** Its machine could not be reached, so this is only the cached copy. */
  readonly offline?: boolean;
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

/**
 * The structure without its rows and execution nodes, the only parts a tool call's start and
 * finish replace. Screen-level readers take this so a tool status change renders the timeline alone.
 * A streaming message keeps the text it had when the outline last changed; read the live thread for it.
 */
export type ThreadOutline = Omit<ThreadStructure, "nodes" | "turnItems" | "visibleTurnItems">;

export interface EnvironmentThreadOutline {
  readonly environmentId: EnvironmentId;
  readonly projection: ThreadOutline;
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

export function threadRuntimeIsWorking(
  runtime: ThreadStructureRuntime | null | undefined,
): boolean {
  return threadRuntimeIsUnsettled(runtime) || runtime?.status === "idle";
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
  readonly childWorking?: boolean | undefined;
  /** The thread that delegated this one moved away, so lists and search show it on its own. */
  readonly parentMoved?: boolean | undefined;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection: OrchestrationV2ThreadShell["modelSelection"];
  readonly runtimeMode: OrchestrationV2ThreadShell["runtimeMode"];
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly lineage: OrchestrationV2ThreadShell["lineage"];
  readonly forkedFrom: OrchestrationV2ThreadShell["forkedFrom"];
  readonly linkOrigin: OrchestrationV2ThreadShell["linkOrigin"] | null;
  /** The thread in a linked environment that delegated this one, if one did. */
  readonly delegatedFrom: OrchestrationV2ThreadShell["delegatedFrom"] | null;
  readonly handoff: NonNullable<OrchestrationV2ThreadShell["handoff"]> | null;
  /** The thread in a linked environment that this one continues, if it was moved here. */
  readonly movedFrom?: OrchestrationV2ThreadShell["movedFrom"];
  readonly keptAfterHandoff?: OrchestrationV2ThreadShell["keptAfterHandoff"];
  /** The workflow run this thread is an agent step of, if it is one. */
  readonly workflowRun: OrchestrationV2ThreadShell["workflowRun"] | null;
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
  readonly limitRecovery?:
    | import("@supaterm/contracts/orchestrationV2").OrchestrationV2LimitRecovery
    | null;
  readonly pinnedAt: string | null;
  readonly autoMarkDoneDisabledAt?: string | null;
  readonly pinOrderKey: string | null;
  readonly activeOrderKey: string | null;
  readonly activeOrderAt?: string | null;
  readonly group?: OrchestrationV2ThreadShell["group"];
  readonly captain?: OrchestrationV2ThreadShell["captain"];
  readonly pullRequests: ReadonlyArray<
    import("@supaterm/contracts/threadPullRequest").ThreadPullRequestLink
  >;
  readonly linkedPullRequest?: ThreadLinkedPullRequest | null;
  readonly branchPullRequest?: ThreadLinkedPullRequest | null;
  /** Absent from rows built before issue linking; the server sends an empty list. */
  readonly issues?: ReadonlyArray<import("@supaterm/contracts/issue").ThreadIssueLink>;
  /**
   * Server-tracked visited watermark. `undefined` means the environment's
   * server predates visited tracking and clients should fall back to any
   * local visited state they keep.
   */
  readonly lastVisitedAt?: string | null;
  /** Server-tracked open history for search ranking. */
  readonly opens?: import("@supaterm/contracts/orchestrationV2").OrchestrationV2ThreadOpens | null;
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
    // These need the user now, whatever still runs.
    thread.status !== "failed" &&
    !hasUnseenPermissionDenial({
      source: thread,
      latestRun: { completedAt: nullableIso(thread.latestRunCompletedAt ?? null) },
      lastVisitedAt: nullableIso(thread.lastVisitedAt ?? null),
    });
  // A provider-native subagent's work has no run; the server reports it as activity alone.
  if (thread.latestRunId === null && !parkAtIdle && thread.activityRunStatus == null) {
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

/** Subagents this thread runs itself, not the ones they run in turn. */
export function ownRunningSubagentCount(thread: OrchestrationV2ThreadShell): number {
  return (
    thread.runningSubagentCount ??
    (thread.pendingBackgroundTasks ?? []).filter((task) => task.kind === "subagent").length
  );
}

export function presentThreadShell(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
  pendingSubagentRequest: PendingSubagentRequest | null = null,
  nestedRunningSubagents = 0,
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
    movedFrom: thread.movedFrom,
    keptAfterHandoff: thread.keptAfterHandoff,
    workflowRun: thread.workflowRun ?? null,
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
    pendingBackgroundTasks: thread.pendingBackgroundTasks ?? [],
    runningSubagentCount: ownRunningSubagentCount(thread) + nestedRunningSubagents,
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
    ...(thread.captain ? { captain: thread.captain } : {}),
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

export function resolveThreadPreviousProviders(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
): ReadonlyArray<ProviderInstanceId> {
  const current = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return thread.providerInstanceHistory.filter((instanceId) => instanceId !== current);
}

/**
 * Timers count from the activity-owning run's work start, which a wake or steer keeps.
 * List rows pass their goal: an active one counts from its own start, across runs.
 */
export function resolveThreadWorkingStartedAt(input: {
  readonly latestRun: Pick<
    ThreadRunSummary,
    "runId" | "startedAt" | "requestedAt" | "completedAt"
  > | null;
  readonly runtime: Pick<
    ThreadRuntimeSummary,
    "status" | "activeRunId" | "activityStartedAt"
  > | null;
  readonly goal?: Pick<OrchestrationV2ProviderGoal, "status" | "startedAt"> | null | undefined;
}): string | null {
  const valid = (value: string | null | undefined) =>
    value != null && Number.isFinite(Date.parse(value)) ? value : null;
  if (input.goal?.status === "active" && input.runtime?.status !== "preparing") {
    const goalStartedAt = valid(input.goal.startedAt);
    if (goalStartedAt !== null) return goalStartedAt;
  }
  if (input.runtime?.activityStartedAt !== undefined) return valid(input.runtime.activityStartedAt);
  const run = input.latestRun;
  if (run?.completedAt === null && run.runId === input.runtime?.activeRunId) {
    return valid(run.startedAt) ?? valid(run.requestedAt);
  }
  return null;
}
