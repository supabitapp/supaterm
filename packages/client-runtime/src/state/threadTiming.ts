import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import * as DateTime from "effect/DateTime";

import { resolveThreadWorkingStartedAt, type EnvironmentThreadShell } from "./models.ts";

/**
 * The part of `elapsedMs` that `formatWorkingDurationLabel` shows: whole seconds for the first
 * minute, whole minutes after. A ticking label redraws only when this changes.
 */
export function workingDurationShownMs(elapsedMs: number): number {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  return (seconds < 60 ? seconds : seconds - (seconds % 60)) * 1000;
}

export function formatWorkingDurationLabel(elapsedMs: number, resolve: M = mSource): string {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  if (seconds < 60) return resolve(msg`${{ seconds }}s`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return resolve(msg`${{ minutes }}m`);
  return resolve(msg`${{ hours: Math.floor(minutes / 60) }}h ${{ minutes: minutes % 60 }}m`);
}

/** A running time short enough for a row's end: hours drop their minutes. */
export function formatRowDuration(elapsedMs: number, resolve: M = mSource): string {
  const hours = Math.floor(elapsedMs / 3_600_000);
  return hours > 0 ? resolve(msg`${{ hours }}h`) : formatWorkingDurationLabel(elapsedMs, resolve);
}

/** Working counts the whole wait for a response, across background wakes and
 * steers. Waiting counts only since the work parked on background tasks. A run
 * that never started, such as a cancelled queued message, never parked, so the
 * wait counts from the run before it. */
export function resolveThreadListDurationStartedAt(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime"> & {
    readonly goal?: EnvironmentThreadShell["goal"] | undefined;
    readonly source?:
      | Pick<EnvironmentThreadShell["source"], "latestExecutedRunCompletedAt">
      | undefined;
  },
): string | null {
  if (thread.runtime?.status !== "idle") return resolveThreadWorkingStartedAt(thread);
  const executedRunCompletedAt = thread.source?.latestExecutedRunCompletedAt;
  if (executedRunCompletedAt !== undefined) return DateTime.formatIso(executedRunCompletedAt);
  const run = thread.latestRun;
  if (run?.startedAt == null || run.completedAt == null) return null;
  return Number.isFinite(Date.parse(run.completedAt)) ? run.completedAt : null;
}

/** The row's timer counts a wait for the agent, not work. A wake or steer keeps
 * the start of the work it continues, so its timer starts apart from its request.
 * A goal's start says nothing about this run, so it stays out. */
export function isThreadStarting(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime">,
): boolean {
  const { latestRun, runtime } = thread;
  if (runtime?.status !== "starting") return false;
  // A message queued behind the starting run is the latest run, and hides that run's request.
  return (
    latestRun?.runId !== runtime.activeRunId ||
    resolveThreadWorkingStartedAt({ latestRun, runtime }) === latestRun.requestedAt
  );
}

export function resolveThreadTotalWorkMs(
  thread: Pick<EnvironmentThreadShell, "completedWorkMs" | "latestRun" | "runtime">,
  nowMs: number,
): number | null {
  if (thread.completedWorkMs === null) return null;
  // Ended sessions count from execution start; before it, the working start is the request time.
  const hasStarted =
    thread.runtime?.status !== "preparing" && thread.runtime?.status !== "starting";
  // `completedWorkMs` already holds a goal's earlier runs, so only the run at work is added.
  const workingStartedAt = hasStarted
    ? resolveThreadWorkingStartedAt({ latestRun: thread.latestRun, runtime: thread.runtime })
    : null;
  return workingStartedAt === null
    ? thread.completedWorkMs
    : thread.completedWorkMs + Math.max(0, nowMs - Date.parse(workingStartedAt));
}
