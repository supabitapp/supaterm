import {
  isDelegatedAppThread,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@supaterm/contracts/orchestrationV2";
import type { WorktreeSetupSnapshot, WorktreeSetupStage } from "@supaterm/contracts/worktreeSetup";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { mSource, msg, type M } from "gt-i18n";
import { toServerClock } from "./clock.ts";

type SetupRun = Pick<OrchestrationV2Run, "status" | "userMessageId" | "requestedAt">;

export function resolveVisibleWorktreeSetup(input: {
  live: WorktreeSetupSnapshot | null;
  runs: ReadonlyArray<SetupRun>;
  /** User messages the client shows or has submitted, including optimistic and steering sends. */
  userMessages: ReadonlyArray<{ readonly id: string; readonly createdAt: string }>;
}): WorktreeSetupSnapshot | null {
  const snapshot = input.live;
  if (!snapshot) return null;
  if (snapshot.phase === "running") return snapshot;
  if (snapshot.phase === "done") {
    const first = input.runs[0];
    if (!first || input.runs.length === 1) return snapshot;
    const anchor = agentWaitedForScript(snapshot) ? snapshot.startedAt : snapshot.endedAt;
    return input.userMessages.some(
      (message) =>
        message.id === first.userMessageId ||
        (anchor !== null && Date.parse(message.createdAt) <= Date.parse(anchor)),
    )
      ? snapshot
      : null;
  }
  const sentAt = new Map(input.userMessages.map((message) => [message.id, message.createdAt]));
  for (const run of input.runs) {
    // Queued follow-ups live in the queue, not the transcript.
    if (run.status === "queued" && !sentAt.has(run.userMessageId)) {
      sentAt.set(run.userMessageId, DateTime.formatIso(run.requestedAt));
    }
  }
  // A long thread loads without its older messages, but always with its runs.
  const hasFollowUp = sentAt.size > 1 || input.runs.length > 1;
  const latestSentAt = Math.max(...[...sentAt.values()].map((at) => Date.parse(at)));
  if (hasFollowUp && !worktreeSetupSettledAfter(snapshot, latestSentAt)) return null;
  return snapshot;
}

/**
 * Where a setup belongs in the transcript: the turn (index into `userMessagesSentAt`, oldest first)
 * and whether it sits under that turn's prompt or after its reply. The agent waits for a blocking
 * script, so that goes under the prompt it held up; a background one goes where it settled.
 */
export function worktreeSetupPlacement(
  snapshot: WorktreeSetupSnapshot,
  userMessagesSentAt: ReadonlyArray<string>,
): { readonly turn: number; readonly at: "prompt" | "end" } {
  if (!worktreeSetupAgentStarted(snapshot)) return { turn: 0, at: "prompt" };
  if (agentWaitedForScript(snapshot)) {
    const startedAt = Date.parse(snapshot.startedAt);
    const turn = userMessagesSentAt.findLastIndex((sentAt) => Date.parse(sentAt) <= startedAt);
    return { turn: Math.max(0, turn), at: "prompt" };
  }
  const turn = userMessagesSentAt.findLastIndex((sentAt) =>
    worktreeSetupSettledAfter(snapshot, sentAt),
  );
  return turn > 0 ? { turn, at: "end" } : { turn: 0, at: "prompt" };
}

function agentWaitedForScript(snapshot: WorktreeSetupSnapshot): boolean {
  const scriptEndedAt = snapshot.stages.find((stage) => stage.id === "setup-script")?.endedAt;
  const agentStartedAt = snapshot.stages.find((stage) => stage.id === "agent")?.startedAt;
  return (
    scriptEndedAt != null &&
    agentStartedAt != null &&
    Date.parse(scriptEndedAt) <= Date.parse(agentStartedAt)
  );
}

function worktreeSetupSettledAfter(
  snapshot: WorktreeSetupSnapshot,
  sentAt: string | number,
): boolean {
  const sent = typeof sentAt === "number" ? sentAt : Date.parse(sentAt);
  return snapshot.endedAt !== null && Date.parse(snapshot.endedAt) > sent;
}

export function worktreeSetupIsSummary(snapshot: WorktreeSetupSnapshot, turnStarted: boolean) {
  return snapshot.phase === "done" || (turnStarted && worktreeSetupAgentStarted(snapshot));
}

export function worktreeSetupSummaryStatus(snapshot: WorktreeSetupSnapshot) {
  if (
    snapshot.phase === "failed" ||
    snapshot.phase === "cancelled" ||
    snapshot.stages.some((stage) => stage.status === "failed")
  )
    return "failed";
  return snapshot.stages.some((stage) => stage.status === "warning") ? "warning" : "done";
}

export function worktreeSetupAgentStarted(snapshot: WorktreeSetupSnapshot): boolean {
  return snapshot.stages.some((stage) => stage.id === "agent" && stage.status === "done");
}

export function worktreeSetupRowKey(
  snapshot: WorktreeSetupSnapshot,
  row: WorktreeSetupStage["id"] | "summary",
): string {
  return `worktree-setup:${snapshot.attemptId ?? snapshot.startedAt}:${row}`;
}

export function worktreeSetupStageNote(
  stage: WorktreeSetupStage,
  resolve: M = mSource,
): string | null {
  switch (stage.status) {
    case "skipped":
      return stage.detail ?? resolve(msg({ context: "worktree setup stage status" })`skipped`);
    case "running":
      return stage.id === "checkout" && stage.percent !== null ? `${stage.percent}%` : stage.detail;
    case "warning":
      return stage.detail;
    case "pending":
    case "done":
    case "failed":
      return null;
  }
}

function stageStatusLabel(status: WorktreeSetupStage["status"], resolve: M): string | null {
  switch (status) {
    case "pending":
      return resolve(msg({ context: "worktree setup stage status" })`pending`);
    case "running":
      return resolve(msg({ context: "worktree setup stage status" })`running`);
    case "failed":
      return resolve(msg({ context: "worktree setup stage status" })`failed`);
    case "skipped":
    case "warning":
    case "done":
      return null;
  }
}

/** Only a finished time: a label that ticked would re-render its row every second. */
function finishedDuration(
  startedAt: string | null,
  endedAt: string | null,
  resolve: M,
): string | null {
  const elapsed = Date.parse(endedAt ?? "") - Date.parse(startedAt ?? "");
  return Number.isFinite(elapsed) ? formatDuration(Math.max(0, elapsed), resolve) : null;
}

const joinLabel = (parts: ReadonlyArray<string | null>) =>
  parts.filter((part) => part !== null).join(", ");

export function worktreeSetupSummaryAccessibleLabel(
  snapshot: WorktreeSetupSnapshot,
  label: string,
  resolve: M = mSource,
): string {
  return joinLabel([label, finishedDuration(snapshot.startedAt, snapshot.endedAt, resolve)]);
}

export function worktreeSetupStageAccessibleLabel(
  {
    stage,
    label,
    setupEndedAt,
  }: { stage: WorktreeSetupStage; label: string; setupEndedAt: string | null },
  resolve: M = mSource,
): string {
  return joinLabel([
    label,
    stageStatusLabel(stage.status, resolve),
    worktreeSetupStageNote(stage, resolve),
    stage.status === "pending" || stage.status === "skipped"
      ? null
      : finishedDuration(stage.startedAt, stage.endedAt ?? setupEndedAt, resolve),
  ]);
}

export interface WorktreeSetupStageDetail {
  readonly facts: ReadonlyArray<{
    readonly kind: "project" | "branch" | "base" | "path";
    readonly value: string;
  }>;
  readonly command: string | null;
  readonly message: string | null;
  readonly output: ReadonlyArray<string>;
}

/** What a setup step shows when opened, or null for a step with nothing behind its row. */
export function worktreeSetupStageDetail(
  snapshot: WorktreeSetupSnapshot,
  stage: WorktreeSetupStage,
  projectRoot: string | null = null,
): WorktreeSetupStageDetail | null {
  if (stage.status === "pending") return null;
  // Like a tool call, a script that succeeded does not report its exit code.
  const succeeded = stage.id === "setup-script" && stage.status === "done";
  const message = stage.status === "skipped" || succeeded ? null : stage.detail;
  // A reused or restored worktree is not checked out, so its script is the first step to use it.
  const worktreeStage = snapshot.stages.some(({ id }) => id === "checkout")
    ? "checkout"
    : "setup-script";
  const facts = (
    stage.id === "check-project"
      ? [{ kind: "project" as const, value: projectRoot }]
      : stage.id === "fetch"
        ? [{ kind: "base" as const, value: snapshot.baseRef }]
        : stage.id === worktreeStage
          ? [
              { kind: "branch" as const, value: snapshot.branch },
              { kind: "base" as const, value: snapshot.baseRef },
              { kind: "path" as const, value: snapshot.worktreePath },
            ]
          : []
  ).flatMap(({ kind, value }) => (value === null ? [] : [{ kind, value }]));
  const command = stage.id === "setup-script" ? (snapshot.setupScript?.command ?? null) : null;
  const firstLine = stage.tail.findIndex((line) => line.trim() !== "");
  const output =
    firstLine < 0
      ? []
      : stage.tail.slice(firstLine, stage.tail.findLastIndex((line) => line.trim() !== "") + 1);
  return facts.length > 0 || command !== null || message !== null || output.length > 0
    ? { facts, command, message, output }
    : null;
}

/** Failures and a running script's output show without a tap; finished steps start closed. */
export function worktreeSetupStageStartsOpen(stage: WorktreeSetupStage): boolean {
  return stage.status === "failed" || (stage.id === "setup-script" && stage.status === "running");
}

/**
 * What the card's skip button skips. Once a script holds the agent the files are checked out, so it
 * never goes back to the worktree: a second tap would throw that away.
 */
export function worktreeSetupSkip(snapshot: WorktreeSetupSnapshot): "script" | "worktree" | null {
  if (snapshot.setupScript?.skippable !== true) return "worktree";
  return snapshot.stages.some((stage) => stage.id === "setup-script" && stage.status === "running")
    ? "script"
    : null;
}

const WORKTREE_SETUP_SLOW_AFTER_MS = 10_000;

/** When, on this client's clock, a setup the agent still waits on has run long enough to offer a way out. */
export function worktreeSetupSlowAt(
  environmentId: EnvironmentId,
  snapshot: WorktreeSetupSnapshot,
): number | null {
  if (snapshot.phase !== "running" || worktreeSetupAgentStarted(snapshot)) return null;
  const serverClockOffset = toServerClock(environmentId, 0);
  return Date.parse(snapshot.startedAt) - serverClockOffset + WORKTREE_SETUP_SLOW_AFTER_MS;
}

export interface HeldWorktreeSetup {
  readonly snapshot: WorktreeSetupSnapshot;
  readonly released: boolean;
}

// The tracker restarts sequences once it drops a finished setup, so sequences only order
// snapshots of the same attempt.
export function holdWorktreeSetupSnapshot(
  held: HeldWorktreeSetup | null,
  latest: WorktreeSetupSnapshot | null,
): HeldWorktreeSetup | null {
  if (latest === null) {
    // The server only drops a snapshot after setup ends, so a held running one is stale.
    if (!held || held.snapshot.phase === "running") return null;
    return held.released ? held : { ...held, released: true };
  }
  if (held?.snapshot === latest && !held.released) return held;
  return held &&
    !held.released &&
    held.snapshot.threadId === latest.threadId &&
    held.snapshot.attemptId === latest.attemptId &&
    held.snapshot.sequence > latest.sequence
    ? held
    : { snapshot: latest, released: false };
}

/**
 * The prompt that skipping setup sends again in a new thread. Null when that would leave a queued
 * follow-up behind, or cut off the agent, workflow or schedule waiting on this thread.
 */
export function skippableWorktreePrompt<
  Message extends Pick<OrchestrationV2ConversationMessage, "role" | "scheduledTaskId">,
>({
  thread,
  messages,
}: {
  readonly thread: Pick<OrchestrationV2AppThread, "lineage" | "delegatedFrom" | "workflowRun">;
  readonly messages: ReadonlyArray<Message>;
}): Message | null {
  if (isDelegatedAppThread(thread) || thread.workflowRun != null) return null;
  const prompts = messages.filter((message) => message.role === "user");
  const prompt = prompts.length === 1 ? prompts[0]! : null;
  return prompt?.scheduledTaskId === undefined ? prompt : null;
}
