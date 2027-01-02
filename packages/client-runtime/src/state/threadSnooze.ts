// oxlint-disable effecttsgo/global-date -- UI snooze presets use local calendar boundaries and Intl labels.
import * as DateTime from "effect/DateTime";
import {
  DEFAULT_SNOOZE_PRESETS,
  INDEFINITE_SNOOZE_UNTIL,
  type SnoozePresetSetting,
} from "@supaterm/contracts/settings";

import type { EnvironmentThreadShell, PendingSubagentRequest } from "./models.ts";
import { mSource, msg, plural, select, part } from "gt-i18n";
import type { M } from "gt-i18n";

interface SnoozeRunLike {
  readonly turnId?: unknown;
  readonly assistantMessageId?: unknown;
  readonly status?: string;
  readonly state?: string;
  readonly requestedAt?: string | null;
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
}

interface SnoozeRuntimeLike {
  readonly threadId?: unknown;
  readonly providerName?: unknown;
  readonly runtimeMode?: unknown;
  readonly activeTurnId?: unknown;
  readonly lastError?: unknown;
  readonly status: string;
  readonly updatedAt?: string;
}

interface QueuedThreadShell {
  readonly latestUserMessageAt?: string | null;
  readonly latestTurn?: SnoozeRunLike | null;
  readonly latestRun?: SnoozeRunLike | null;
  readonly session?: SnoozeRuntimeLike | null;
  readonly runtime?: SnoozeRuntimeLike | null;
}

/**
 * Session adoption takes seconds, so a user message still unadopted after this
 * is a failed start or stale data, not pending work. Without the bound such
 * threads could never be marked done.
 */
export const QUEUED_TURN_START_GRACE_MS = 2 * 60 * 1_000;

export function hasQueuedTurnStart(
  shell: QueuedThreadShell,
  options: { readonly now: string },
): boolean {
  if (
    shell.runtime?.status === "preparing" ||
    shell.runtime?.status === "queued" ||
    shell.runtime?.status === "starting"
  ) {
    return true;
  }
  if (shell.latestUserMessageAt == null) return false;
  if (shell.session?.status === "error" || shell.runtime?.status === "failed") return false;
  const messageAt = Date.parse(shell.latestUserMessageAt);
  if (Number.isNaN(messageAt)) return false;
  const nowMs = Date.parse(options.now);
  if (Number.isNaN(nowMs)) return false;
  // Bounded on both sides: message timestamps originate on whichever device
  // sent the message, so a clock ahead of this one yields a negative age
  // that would otherwise hold the queued state for the whole skew. Mirrors
  // the decider's guard.
  if (Math.abs(nowMs - messageAt) > QUEUED_TURN_START_GRACE_MS) return false;
  const turn = shell.latestRun ?? shell.latestTurn ?? null;
  if (turn === null) return true;
  return [turn.requestedAt, turn.startedAt, turn.completedAt].every(
    (candidate) => candidate == null || Date.parse(candidate) < messageAt,
  );
}

export interface ThreadSnoozeShell extends QueuedThreadShell {
  readonly source?: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest">;
  readonly snoozedUntil?: string | null;
  readonly snoozedAt?: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingUserInputAt?: string | null;
  readonly pendingSubagentRequest?: PendingSubagentRequest | null;
}

function pendingQuestionAt(shell: ThreadSnoozeShell): string | null {
  const request = shell.source?.pendingRuntimeRequest;
  return (
    shell.pendingUserInputAt ??
    (request?.kind === "user_input" ? DateTime.formatIso(request.createdAt) : null)
  );
}

function threadRaisedHandWhileSnoozed(shell: ThreadSnoozeShell): boolean {
  const request = shell.source?.pendingRuntimeRequest;
  if (shell.hasPendingApprovals || (request != null && request.kind !== "user_input")) return true;
  const questionAt = pendingQuestionAt(shell);
  // Snoozing an existing question means "ask me later". Only a new question
  // wakes it early; missing or invalid timestamps keep the request visible.
  if (
    (shell.hasPendingUserInput || request?.kind === "user_input") &&
    (shell.snoozedAt == null ||
      questionAt == null ||
      !(Date.parse(questionAt) <= Date.parse(shell.snoozedAt)))
  ) {
    return true;
  }
  if (shell.pendingSubagentRequest != null) return true;
  const failedAt = failureEdgeAt(shell);
  return (
    failedAt !== undefined &&
    (shell.snoozedAt == null ||
      (failedAt != null && Date.parse(failedAt) > Date.parse(shell.snoozedAt)))
  );
}

function failureEdgeAt(shell: ThreadSnoozeShell): string | null | undefined {
  const runtime = shell.runtime ?? shell.session ?? null;
  if (runtime?.status !== "error" && runtime?.status !== "failed") return undefined;
  const latestRun = shell.latestRun ?? shell.latestTurn ?? null;
  if (latestRun?.status === "failed") {
    return latestRun.completedAt ?? null;
  }
  return runtime.updatedAt ?? null;
}

/**
 * Refused while the agent or a subagent waits on the user, since hiding the
 * request defeats it, or while a turn start is still queued. A running session
 * is snoozable: snooze only hides it. Client twin of the server invariants.
 */
export function canSnooze(
  shell: Pick<
    ThreadSnoozeShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "latestUserMessageAt"
    | "latestTurn"
    | "latestRun"
    | "session"
    | "runtime"
    | "source"
  >,
  options: { readonly now: string },
): boolean {
  if (shell.hasPendingApprovals) return false;
  const request = shell.source?.pendingRuntimeRequest;
  if (request != null && request.kind !== "user_input") return false;
  if (shell.pendingSubagentRequest != null) return false;
  if (hasQueuedTurnStart(shell, options)) return false;
  return true;
}

export function effectiveSnoozed(
  shell: ThreadSnoozeShell,
  options: { readonly now: string },
): boolean {
  if (shell.snoozedUntil == null) return false;
  const wakeAtMs = Date.parse(shell.snoozedUntil);
  if (Number.isNaN(wakeAtMs)) return false;
  if (wakeAtMs <= Date.parse(options.now)) return false;
  return !threadRaisedHandWhileSnoozed(shell);
}

export function threadWokeAt(
  shell: ThreadSnoozeShell,
  options: { readonly now: string },
): string | null {
  if (shell.snoozedUntil == null) return null;
  const wakeAtMs = Date.parse(shell.snoozedUntil);
  if (Number.isNaN(wakeAtMs)) return null;
  // An early hand-raise wake stays authoritative even after the scheduled
  // wake time passes: reporting snoozedUntil then would resurface a Woke
  // indicator the user already cleared by visiting (snoozedUntil is newer
  // than that visit's lastVisitedAt).
  if (threadRaisedHandWhileSnoozed(shell)) {
    const failedAt = failureEdgeAt(shell);
    const questionAt = pendingQuestionAt(shell);
    const freshFailure =
      failedAt != null &&
      (shell.snoozedAt == null || Date.parse(failedAt) > Date.parse(shell.snoozedAt));
    const freshQuestion =
      questionAt != null &&
      shell.snoozedAt != null &&
      Date.parse(questionAt) > Date.parse(shell.snoozedAt);
    if (freshFailure && (!freshQuestion || Date.parse(failedAt) >= Date.parse(questionAt))) {
      return failedAt;
    }
    if (freshQuestion) return questionAt;
    const runtime = shell.runtime ?? shell.session ?? null;
    return runtime?.updatedAt ?? shell.snoozedAt ?? null;
  }
  return wakeAtMs <= Date.parse(options.now) ? shell.snoozedUntil : null;
}

const HOUR_MS = 60 * 60 * 1_000;

const WEEKDAY_INDEX = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
} as const;

function isIndefiniteSnooze(snoozedUntil: string): boolean {
  return Date.parse(snoozedUntil) >= Date.parse(INDEFINITE_SNOOZE_UNTIL);
}

export interface SnoozePreset {
  readonly id: string;
  readonly label: string;
  readonly whenLabel: string;
  readonly snoozedUntil: string;
}

export interface SnoozePresetOptions {
  readonly presets?: ReadonlyArray<SnoozePresetSetting>;
  readonly formatTime?: (date: Date) => string;
  readonly resolve?: M;
}

function snoozeTimeOfDayLabel(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const isSameLocalDay = (a: Date, b: Date) =>
  a.getDate() === b.getDate() &&
  a.getMonth() === b.getMonth() &&
  a.getFullYear() === b.getFullYear();

const snoozeDayFormats = new Map<string, Intl.DateTimeFormat>();
/** Reuses its formatters. In UTC, so that they outlive a time zone change. */
function snoozeDayLabel(date: Date, options: Intl.DateTimeFormatOptions): string {
  const key = Object.keys(options).join();
  let format = snoozeDayFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" });
    snoozeDayFormats.set(key, format);
  }
  return format.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function snoozeDateAt(base: Date, daysAhead: number, hour: number, minute: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + daysAhead, hour, minute);
}

/** "3 hours", "90 minutes", "2 days": the largest unit that divides evenly. */
function formatSnoozeDuration(minutes: number, resolve: M): string {
  if (minutes % (24 * 60) === 0) {
    return resolve(
      msg`${plural({ count: minutes / (24 * 60) }, { one: part`${{ count: minutes / (24 * 60) }} day`, other: part`${{ count: minutes / (24 * 60) }} days` })}`,
    );
  }
  if (minutes % 60 === 0) {
    return resolve(
      msg`${plural({ count: minutes / 60 }, { one: part`${{ count: minutes / 60 }} hour`, other: part`${{ count: minutes / 60 }} hours` })}`,
    );
  }
  return resolve(
    msg`${plural({ count: minutes }, { one: part`${{ count: minutes }} minute`, other: part`${{ count: minutes }} minutes` })}`,
  );
}

function snoozePresetDaysAhead(
  setting: Extract<SnoozePresetSetting, { kind: "at" }>,
  now: Date,
): number {
  if (setting.day === "today") return 0;
  if (setting.day === "tomorrow") return 1;
  return (WEEKDAY_INDEX[setting.day] - now.getDay() + 7) % 7 || 7;
}

/** Labels follow the actual day gap, so a Monday option on a Sunday reads "Tomorrow". */
function snoozePresetLabel(setting: SnoozePresetSetting, daysAhead: number, resolve: M): string {
  if (setting.kind === "after") {
    return resolve(msg`In ${{ duration: formatSnoozeDuration(setting.minutes, resolve) }}`);
  }
  if (daysAhead === 0) {
    const hour = Number(setting.time.slice(0, 2));
    return hour < 12
      ? resolve(msg("This morning"))
      : hour < 17
        ? resolve(msg("This afternoon"))
        : resolve(msg("This evening"));
  }
  if (daysAhead === 1) return resolve(msg("Tomorrow"));
  if (isNextWeekPreset(setting)) return resolve(msg("Next week"));
  return daysAhead === 7
    ? resolve(
        msg`${select({ day: setting.day }, { monday: "Next Monday", tuesday: "Next Tuesday", wednesday: "Next Wednesday", thursday: "Next Thursday", friday: "Next Friday", saturday: "Next Saturday", other: "Next Sunday" })}`,
      )
    : resolve(
        msg`${select({ day: setting.day }, { monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", other: "Sunday" })}`,
      );
}

function isNextWeekPreset(setting: SnoozePresetSetting): boolean {
  return setting.kind === "at" && setting.day === "monday";
}

export function snoozePresetId(setting: SnoozePresetSetting): string {
  return setting.kind === "after"
    ? `after:${setting.minutes}`
    : `at:${setting.day}:${setting.time}`;
}

// Date picks the first occurrence of a repeated local time. Once it passes, try the
// offset after the transition and verify that it applies at the candidate instant.
function nextSnoozeOccurrence(wake: Date, now: Date): Date {
  if (wake > now) return wake;
  const laterOffset = new Date(wake.getTime() + 24 * HOUR_MS).getTimezoneOffset();
  const shift = laterOffset - wake.getTimezoneOffset();
  if (shift <= 0) return wake;
  const later = new Date(wake.getTime() + shift * 60_000);
  return later.getTimezoneOffset() === laterOffset ? later : wake;
}

export function resolveSnoozePreset(
  setting: SnoozePresetSetting,
  now: Date,
  formatTime: (date: Date) => string = snoozeTimeOfDayLabel,
  resolve: M = mSource,
): SnoozePreset | null {
  let wake: Date;
  let daysAhead = 0;
  if (setting.kind === "after") {
    wake = DateTime.toDate(DateTime.makeUnsafe(now.getTime() + setting.minutes * 60_000));
  } else {
    daysAhead = snoozePresetDaysAhead(setting, now);
    wake = snoozeDateAt(
      now,
      daysAhead,
      Number(setting.time.slice(0, 2)),
      Number(setting.time.slice(3)),
    );
    wake = nextSnoozeOccurrence(wake, now);
    // A today option whose time has passed is left out until tomorrow.
    if (wake.getTime() <= now.getTime()) return null;
  }
  const label = snoozePresetLabel(setting, daysAhead, resolve);
  // Durations and "Next week" don't name the wake day, so a wake on another day shows it.
  const labelNamesDay = setting.kind === "at" && (daysAhead <= 1 || !isNextWeekPreset(setting));
  const time = formatTime(wake);
  const weekOut = snoozeDateAt(now, 7, 0, 0);
  const day: Intl.DateTimeFormatOptions =
    wake < weekOut
      ? { weekday: "short" }
      : {
          month: "short",
          day: "numeric",
          ...(wake.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
        };
  return {
    id: snoozePresetId(setting),
    label,
    whenLabel:
      labelNamesDay || isSameLocalDay(wake, now) ? time : `${snoozeDayLabel(wake, day)} ${time}`,
    snoozedUntil: wake.toISOString(),
  };
}

/** The snooze menu: soonest first, one row per wake minute. */
export function resolveSnoozePresets(
  now: Date,
  options: SnoozePresetOptions = {},
): ReadonlyArray<SnoozePreset> {
  // By minute, so a duration (which keeps the clock's seconds) and a set time in the same
  // minute tie, and the stable sort keeps whichever comes first in settings.
  const wakeMinute = (preset: SnoozePreset) => Math.floor(Date.parse(preset.snoozedUntil) / 60_000);
  const seen = new Set<number>();
  const resolve = options.resolve ?? mSource;
  return (
    (options.presets ?? DEFAULT_SNOOZE_PRESETS)
      .flatMap((setting) => resolveSnoozePreset(setting, now, options.formatTime, resolve) ?? [])
      // flatMap returned a new array; Hermes has no `toSorted`.
      .sort((a, b) => wakeMinute(a) - wakeMinute(b))
      .filter((preset) => {
        if (seen.has(wakeMinute(preset))) return false;
        seen.add(wakeMinute(preset));
        return true;
      })
      .concat({
        id: "indefinite",
        label: resolve(msg({ context: "snooze until woken by hand" })`Indefinitely`),
        whenLabel: "",
        snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
      })
  );
}

/**
 * A menu choice as picked. A duration re-resolves from its setting (not the deduped menu) so it
 * starts at selection. A set time keeps the shown wake, which a day change would otherwise shift.
 */
export function pickSnoozePreset(input: {
  readonly shown: ReadonlyArray<SnoozePreset>;
  readonly id: string;
  readonly now: Date;
  readonly presets?: ReadonlyArray<SnoozePresetSetting>;
  readonly formatTime?: (date: Date) => string;
  readonly resolve?: M;
}): SnoozePreset | undefined {
  const original = input.shown.find((preset) => preset.id === input.id);
  const ahead =
    original && Date.parse(original.snoozedUntil) > input.now.getTime() ? original : undefined;
  const setting = (input.presets ?? DEFAULT_SNOOZE_PRESETS).find(
    (candidate) => candidate.kind === "after" && snoozePresetId(candidate) === input.id,
  );
  return (
    (setting && resolveSnoozePreset(setting, input.now, input.formatTime, input.resolve)) ?? ahead
  );
}

export function snoozeWakeLabel(
  snoozedUntil: string,
  options: { readonly now: string },
  resolve: M = mSource,
): string {
  if (isIndefiniteSnooze(snoozedUntil)) return "∞";
  const wakeMs = Date.parse(snoozedUntil);
  const nowMs = Date.parse(options.now);
  const now = () => resolve(msg({ context: "a snoozed thread wakes now" })`now`);
  if (Number.isNaN(wakeMs) || Number.isNaN(nowMs)) return now();
  if (wakeMs <= nowMs) return now();
  return snoozeTimeLeft(wakeMs, nowMs, resolve).remaining;
}

function snoozeTimeLeft(wakeMs: number, nowMs: number, resolve: M) {
  // Count clock minutes: callers pass a minute-floored or live `now`, and durations keep seconds.
  const minutes = Math.max(1, Math.floor(wakeMs / 60_000) - Math.floor(nowMs / 60_000));
  if (minutes < 60) return { minutes, remaining: resolve(msg`${{ minutes: String(minutes) }}m`) };
  if (minutes < 24 * 60) {
    const hours = Math.ceil(minutes / 60);
    return { hours, remaining: resolve(msg`${{ hours: String(hours) }}h`) };
  }
  const days = Math.ceil(minutes / (24 * 60));
  return { days, remaining: resolve(msg`${{ days: String(days) }}d`) };
}

/**
 * "Snoozed, 3h left", or null without a set wake time ahead. The unit picks the message because
 * languages such as Polish and Russian agree the verb with its gender as well as the count.
 */
export function snoozeRemainingLabel(
  snoozedUntil: string | null,
  options: { readonly now: string },
  resolve: M = mSource,
): string | null {
  if (snoozedUntil === null || isIndefiniteSnooze(snoozedUntil)) return null;
  const wakeMs = Date.parse(snoozedUntil);
  const nowMs = Date.parse(options.now);
  if (!(wakeMs > nowMs)) return null;
  const { minutes, hours, days, remaining } = snoozeTimeLeft(wakeMs, nowMs, resolve);
  if (minutes !== undefined) {
    return resolve(msg`Snoozed, ${plural({ minutes }, { other: part`${{ remaining }} left` })}`);
  }
  if (hours !== undefined) {
    return resolve(msg`Snoozed, ${plural({ hours }, { other: part`${{ remaining }} left` })}`);
  }
  return resolve(msg`Snoozed, ${plural({ days }, { other: part`${{ remaining }} left` })}`);
}

export type CustomSnoozeInput =
  | { readonly mode: "date"; readonly date: string; readonly time: string }
  | {
      readonly mode: "duration";
      readonly amount: string;
      readonly unit: "minutes" | "hours" | "days";
    };

export function resolveCustomSnooze(input: CustomSnoozeInput, now: Date): string | null {
  let wake: Date;
  if (input.mode === "duration") {
    // Accept a decimal comma ("1,5") from free-text input, like the other typed number fields.
    const amount = Number(input.amount.trim().replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const unitMs = { minutes: 60_000, hours: HOUR_MS, days: 24 * HOUR_MS }[input.unit];
    wake = new Date(now.getTime() + amount * unitMs);
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.time)) return null;
    wake = new Date(`${input.date}T${input.time}:00`);
    // Reject rolled-over dates and nonexistent local times during DST changes.
    if (localSnoozeDate(wake) !== input.date || localSnoozeTime(wake) !== input.time) return null;
    wake = nextSnoozeOccurrence(wake, now);
  }
  return Number.isFinite(wake.getTime()) && wake.getTime() > now.getTime()
    ? wake.toISOString()
    : null;
}

export function localSnoozeDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function localSnoozeTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * Whether a woken thread woke after the user last saw it. A run that completed
 * after the last visit counts as seeing it, since the user watched it finish.
 */
export function isThreadWokeUnseen(input: {
  readonly wokeAt: string | null;
  readonly done: boolean;
  readonly lastVisitedAt: string | null | undefined;
  readonly latestRunCompletedAt: string | null;
}): boolean {
  if (input.wokeAt === null || input.done) return false;
  const wokeAtMs = Date.parse(input.wokeAt);
  if (Number.isNaN(wokeAtMs)) return false;
  const seenSinceWake = (at: string | null | undefined) =>
    at ? Date.parse(at) >= wokeAtMs : false;
  return !seenSinceWake(input.lastVisitedAt) && !seenSinceWake(input.latestRunCompletedAt);
}

/**
 * Whether the latest run failed after the user last saw the thread. Only the run dates the
 * failure, since the shell's updatedAt also moves on renames. A failed run without a
 * completion time, from older data, is dated by its start.
 */
export function hasUnseenRunFailure(
  thread: Pick<EnvironmentThreadShell, "latestRun"> & {
    readonly lastVisitedAt?: string | null | undefined;
  },
): boolean {
  const run = thread.latestRun;
  if (run?.status !== "failed") return false;
  if (!thread.lastVisitedAt) return true;
  const failedAtMs = Date.parse(run.completedAt ?? run.startedAt ?? run.requestedAt ?? "");
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(failedAtMs) || Number.isNaN(lastVisitedAtMs)) return true;
  return failedAtMs > lastVisitedAtMs;
}
