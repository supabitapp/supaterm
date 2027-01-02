import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  isListedThreadLineage,
  isOrchestrationV2RunInProgress,
  isOrchestrationV2RunNotYetRunning,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import {
  isSnoozed,
  monitorHoldsWakeCompletion,
  threadWaitsForBackgroundWork,
} from "./orchestrationV2PendingBackgroundWork.ts";

export type ActivityStatus =
  | "starting"
  | "working"
  | "approval"
  | "user_input"
  | "completed"
  | "failed";

export interface ActivityWait {
  readonly id: string;
  readonly source: ThreadId;
  readonly status: "approval" | "user_input";
  readonly at: number;
  /** A captain may still answer it. `activityRows` keeps it only once the user was told of it. */
  readonly withCaptain?: true;
}

export interface ActivityResult {
  readonly id: string;
  readonly runId: string;
  readonly status: "completed" | "failed";
  readonly at: number;
  /** Marked Done after it finished: still worth an alert, no longer worth a card row. */
  readonly dismissed: boolean;
}

export type ThreadActivity =
  | { readonly kind: "wait"; readonly wait: ActivityWait }
  | { readonly kind: "active"; readonly status: "starting" | "working"; readonly at: number }
  | { readonly kind: "held"; readonly result: ActivityResult }
  | { readonly kind: "result"; readonly result: ActivityResult };

export interface ActivityRow {
  readonly thread: OrchestrationV2ThreadShell;
  readonly status: ActivityStatus;
  readonly at: number;
  readonly waits: ReadonlyArray<ActivityWait>;
  readonly held: ActivityResult | null;
  readonly result: ActivityResult | null;
  readonly dismissed: boolean;
}

const millis = (value: DateTime.Utc | string | null | undefined) =>
  value == null
    ? 0
    : typeof value === "string"
      ? Date.parse(value) || 0
      : DateTime.toEpochMillis(value);

function threadWait(thread: OrchestrationV2ThreadShell): ActivityWait | null {
  const request = thread.pendingRuntimeRequest;
  if (request && request.kind !== "auth_refresh") {
    return {
      id: request.id,
      source: thread.id,
      status:
        request.kind === "user_input" || request.kind === "mcp-elicitation"
          ? "user_input"
          : "approval",
      at: millis(request.createdAt),
    };
  }
  let task: NonNullable<OrchestrationV2ThreadShell["pendingBackgroundTasks"]>[number] | undefined;
  for (const candidate of thread.pendingBackgroundTasks ?? [])
    if (
      candidate.needsUserAction &&
      (!task || millis(candidate.needsUserActionAt) > millis(task.needsUserActionAt))
    )
      task = candidate;
  if (!task) return null;
  return {
    id: `background:${task.taskId}@${task.needsUserActionAt ?? ""}`,
    source: thread.id,
    status: "user_input",
    at: millis(task.needsUserActionAt) || millis(thread.updatedAt),
  };
}

function threadResult(
  thread: OrchestrationV2ThreadShell,
  status: ActivityResult["status"],
): ActivityResult | null {
  if (!thread.latestRunId) return null;
  const at = millis(thread.latestRunCompletedAt);
  const dismissed = thread.doneOverride === "done";
  return { id: `${thread.latestRunId}@${at}`, runId: thread.latestRunId, status, at, dismissed };
}

export function threadActivity(thread: OrchestrationV2ThreadShell): ThreadActivity | null {
  const wait = threadWait(thread);
  if (wait) return { kind: "wait", wait };
  const run = thread.activityRunStatus ?? thread.status;
  if (thread.activeRunId !== null || isOrchestrationV2RunInProgress(run)) {
    return {
      kind: "active",
      status: isOrchestrationV2RunNotYetRunning(run) ? "starting" : "working",
      at: millis(thread.activityRunStartedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt),
    };
  }
  if (thread.status === "completed" && threadWaitsForBackgroundWork(thread)) {
    const result = threadResult(thread, "completed");
    return result && { kind: "held", result };
  }
  if (thread.doneOverride === "done" && millis(thread.doneAt) < millis(thread.latestRunCompletedAt))
    return null;
  if (thread.status === "failed") {
    const result = threadResult(thread, "failed");
    return result && { kind: "result", result };
  }
  if (thread.status !== "completed" || thread.latestRunStopRequested || thread.latestRunQuiet) {
    return null;
  }
  const result = threadResult(thread, "completed");
  if (!result) return null;
  return !result.dismissed && monitorHoldsWakeCompletion(thread)
    ? { kind: "held", result }
    : { kind: "result", result };
}

/**
 * A link card still asks the user after the run that posted it ends. So does a background agent
 * that waits for an approval.
 */
export function requestOutlivesRun(
  thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "runningSubagentCount">,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (request === null) return false;
  return (
    request.userOnly === true ||
    (request.kind !== "user_input" && (thread.runningSubagentCount ?? 0) > 0)
  );
}

/** What a subagent asks its coordinator. A question it doesn't wait for outlives the run. */
function subagentQuestion(thread: OrchestrationV2ThreadShell) {
  const request = thread.pendingRuntimeRequest;
  return thread.lineage.relationshipToParent === "subagent" &&
    request?.kind === "user_input" &&
    (thread.activityRunStatus != null || request.blocking === false)
    ? request
    : null;
}

/**
 * Whether a captain can still answer what its thread asked at `askedAt`. It is told to leave open
 * what only the user can decide, so the end of a turn after the question makes it the user's.
 */
const captainMayAnswer = (captain: OrchestrationV2ThreadShell, askedAt: DateTime.Utc): boolean =>
  captain.activityRunStatus != null ||
  captain.status === "queued" ||
  captain.latestRunCompletedAt == null ||
  DateTime.isLessThan(captain.latestRunCompletedAt, askedAt);

function childActivity(
  child: OrchestrationV2ThreadShell,
  parent: OrchestrationV2ThreadShell | undefined,
): ThreadActivity | null {
  if (isProviderNativeSubagentThread(child)) return null;
  const activity = threadActivity(child);
  const sideChat = child.lineage.sideChat === true;
  if (activity?.kind === "held" || (activity?.kind === "result" && !sideChat)) return null;
  if (activity?.kind !== "wait" || sideChat) return activity;
  const request = child.pendingRuntimeRequest;
  if (!request || requestOutlivesRun(child)) return activity;
  const question = parent?.captain ? subagentQuestion(child) : null;
  if (parent && question) {
    const { wait } = activity;
    return {
      kind: "wait",
      wait: captainMayAnswer(parent, question.createdAt)
        ? { ...wait, withCaptain: true }
        : // It became the user's when the captain's turn ended, which can be long after it was asked.
          { ...wait, at: Math.max(wait.at, millis(parent.latestRunCompletedAt)) },
    };
  }
  if (request.kind === "user_input" || child.activityRunStatus == null) return null;
  return activity;
}

const priority: Record<ActivityStatus, number> = {
  approval: 0,
  user_input: 0,
  failed: 1,
  completed: 2,
  starting: 3,
  working: 3,
};

export function compareActivity(
  a: { readonly status: ActivityStatus; readonly at: number; readonly id: string },
  b: { readonly status: ActivityStatus; readonly at: number; readonly id: string },
) {
  return priority[a.status] - priority[b.status] || b.at - a.at || a.id.localeCompare(b.id);
}

export function activityCounts(rows: ReadonlyArray<{ readonly status: ActivityStatus }>) {
  const counts = { working: 0, waiting: 0, completed: 0, failed: 0 };
  for (const { status } of rows) {
    if (status === "approval" || status === "user_input") counts.waiting++;
    else if (status === "starting" || status === "working") counts.working++;
    else counts[status]++;
  }
  return counts;
}

export function compactActivityRow(
  row: { threadId: string; thread: string; project: string; status: ActivityStatus; at: number },
  at: number | undefined,
  limit = 80,
) {
  const clip = (text: string, size: number) =>
    Array.from(text.slice(0, size * 2))
      .slice(0, size)
      .join("");
  return [
    row.threadId,
    clip(row.thread, limit),
    clip(row.project, Math.ceil(limit / 2)),
    row.status,
    ...(at === undefined ? [] : [Math.max(0, at - Math.floor(row.at / 1000))]),
  ];
}

export function isActivityResult(status: ActivityStatus) {
  return status === "completed" || status === "failed";
}

/**
 * One ranked row per listed thread with something to show. Subagents and side chats fold into
 * the listed thread that owns them; `lookup` must resolve those ancestors. A finished side chat
 * also gets a row of its own for its result. A captain's next turn must not take back a question
 * the user was already told of, which `wasAnnounced` knows.
 */
export function activityRows(
  threads: Iterable<OrchestrationV2ThreadShell>,
  lookup: (id: ThreadId) => OrchestrationV2ThreadShell | undefined,
  now: number,
  wasAnnounced: (wait: ActivityWait) => boolean = () => false,
): ActivityRow[] {
  const roots = new Map<
    ThreadId,
    { thread: OrchestrationV2ThreadShell; own: ThreadActivity | null; children: ThreadActivity[] }
  >();
  const rootOf = (source: OrchestrationV2ThreadShell) => {
    if (source.archivedAt || source.deletedAt) return null;
    let thread = source;
    const seen = new Set<ThreadId>();
    while (!isListedThreadLineage(thread.lineage)) {
      const parentId = thread.lineage.parentThreadId;
      if (!parentId || seen.has(parentId)) return null;
      seen.add(parentId);
      const parent = lookup(parentId);
      if (!parent || parent.archivedAt || parent.deletedAt) return null;
      thread = parent;
    }
    return thread;
  };
  const seenResult = (thread: OrchestrationV2ThreadShell, result: ActivityResult) =>
    result.dismissed || (thread.lastVisitedAt != null && millis(thread.lastVisitedAt) >= result.at);
  const rows: ActivityRow[] = [];
  for (const source of threads) {
    const root = rootOf(source);
    if (!root) continue;
    const entry = roots.get(root.id) ?? { thread: root, own: null, children: [] };
    roots.set(root.id, entry);
    if (source.id === root.id) entry.own = threadActivity(root);
    else {
      const { parentThreadId } = source.lineage;
      const activity = childActivity(
        source,
        parentThreadId === null ? undefined : lookup(parentThreadId),
      );
      if (activity?.kind === "wait" && activity.wait.withCaptain && !wasAnnounced(activity.wait)) {
        continue;
      }
      if (activity?.kind !== "result") {
        if (activity) entry.children.push(activity);
      } else if (!isSnoozed(root, now)) {
        const { result } = activity;
        rows.push({
          thread: source,
          status: result.status,
          at: result.at,
          waits: [],
          held: null,
          result,
          dismissed: seenResult(source, result),
        });
      }
    }
  }
  for (const { thread, own, children } of roots.values()) {
    const waits = [own, ...children]
      .flatMap((activity) => (activity?.kind === "wait" ? [activity.wait] : []))
      .sort((a, b) => b.at - a.at);
    const newest = waits[0];
    const request =
      newest && lookup(newest.source)?.pendingRuntimeRequest?.id === newest.id
        ? (lookup(newest.source)?.pendingRuntimeRequest ?? null)
        : thread.pendingRuntimeRequest;
    if (isSnoozed({ ...thread, pendingRuntimeRequest: request }, now)) continue;
    const active = [own, ...children].flatMap((activity) =>
      activity?.kind === "active" ? [activity] : [],
    );
    const held = own?.kind === "held" ? own.result : null;
    // A captain on another machine that took this thread over hears only of the turns it starts.
    const reportsAway = thread.delegatedFrom != null && thread.delegatedFrom.claimId === undefined;
    const result = own?.kind === "result" && !reportsAway ? own.result : null;
    const shown: Pick<ActivityRow, "status" | "at"> | null = newest
      ? newest
      : active.length
        ? {
            status: active.some((activity) => activity.status === "working")
              ? "working"
              : "starting",
            at: Math.max(...active.map((activity) => activity.at)),
          }
        : held
          ? { status: "working", at: held.at }
          : result;
    if (shown)
      rows.push({
        thread,
        status: shown.status,
        at: shown.at,
        waits,
        held,
        result,
        dismissed: result !== null && shown === result && seenResult(thread, result),
      });
  }
  return rows.sort((a, b) => compareActivity({ ...a, id: a.thread.id }, { ...b, id: b.thread.id }));
}
