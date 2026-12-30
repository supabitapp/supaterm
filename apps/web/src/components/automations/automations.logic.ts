import { scheduledTaskEffectiveIntervalMs } from "@supaterm/contracts/scheduledTask";
import {
  scheduledRunAtDraft,
  toDateTimeLocalValue,
} from "@supaterm/client-runtime/scheduled-task-time-zone";
import {
  type RebasedDraft,
  rebaseScheduledTaskFields,
  rebaseScheduledTaskSchedule,
} from "@supaterm/client-runtime/scheduled-task-draft-rebase";
import { EnvironmentId, ScheduledTaskId, type ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import {
  isWebhookDedupeTemplate,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  scheduledTaskThreadMode,
  reportedScheduledRunStatus,
  type ScheduledTaskUpsertSchedule,
  type ScheduledTask,
  type ScheduledTaskSchedule,
  type ScheduledTaskThreadMode,
  type ScheduledTaskSendMode,
} from "@supaterm/contracts/scheduledTask";
import {
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
  webhookDedupeDraft,
  webhookDedupeDraftChanged,
  webhookFilterDrafts,
  webhookFilterDraftsChanged,
  type WebhookDedupeDraft,
  type WebhookFilterDraft,
} from "@supaterm/client-runtime/scheduled-task-webhook";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { scheduleTimeZoneLabel } from "@supaterm/client-runtime/scheduled-task-time-zone";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { mSource, msg, plural, part, type Msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { formatDateTimeTimestamp, formatTimeOfDay } from "../../timestampFormat";
import {
  validateSettingsScopeSearch,
  type ResolvedSettingsScope,
  type SettingsScopeSearch,
} from "../settings/settingsScope";

/**
 * Project IDs are local to an environment, so a project scope matches a task
 * only on the environment of one of its checkouts. It matches every project
 * record of the group, including stale duplicates at a checkout's path that a
 * task may still point at. Unscoped pages keep tasks whose project was removed.
 */
export function matchesAutomationScope(
  scope: ResolvedSettingsScope,
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  if (scope.kind === "unavailable" || !scope.environmentIds.includes(environmentId)) return false;
  if (scope.kind === "project") {
    return scope.group.memberProjectRefs.some(
      (ref) => ref.environmentId === environmentId && ref.projectId === projectId,
    );
  }
  if (scope.kind === "checkout") {
    return scope.checkout.environmentId === environmentId && scope.checkout.id === projectId;
  }
  return true;
}

/**
 * `project` (a sidebar project key) and `machine` (an environment ID) are the
 * page's scope, named like the settings scope. `environmentId` and `taskId`
 * are a one-shot deep link that opens the editor; the page drops them once the
 * editor closes so Back never reopens it.
 */
export interface AutomationsSearch {
  readonly project?: string;
  readonly machine?: string;
  readonly environmentId?: EnvironmentId | undefined;
  readonly taskId?: ScheduledTaskId | undefined;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeScheduledTaskId = Schema.decodeUnknownOption(ScheduledTaskId);

export function validateAutomationsSearch(raw: Record<string, unknown>): AutomationsSearch {
  // A present but invalid key decodes to explicit undefined so the router's search merge cannot
  // keep the raw value; an absent key stays absent.
  return {
    ...automationsScopeSearch(validateSettingsScopeSearch(raw)),
    ...(Object.hasOwn(raw, "environmentId")
      ? { environmentId: Option.getOrUndefined(decodeEnvironmentId(raw.environmentId)) }
      : {}),
    ...(Object.hasOwn(raw, "taskId")
      ? { taskId: Option.getOrUndefined(decodeScheduledTaskId(raw.taskId)) }
      : {}),
  };
}

/** The page's scope, without a task link. */
export function automationsScopeSearch(search: SettingsScopeSearch): AutomationsSearch {
  return {
    ...(search.project === undefined ? {} : { project: search.project }),
    ...(search.machine === undefined ? {} : { machine: search.machine }),
  };
}

export const WEEKDAY_LABELS = [
  msg({ context: "abbreviated weekday name" })`Sun`,
  msg({ context: "abbreviated weekday name" })`Mon`,
  msg({ context: "abbreviated weekday name" })`Tue`,
  msg({ context: "abbreviated weekday name" })`Wed`,
  msg({ context: "abbreviated weekday name" })`Thu`,
  msg({ context: "abbreviated weekday name" })`Fri`,
  msg({ context: "abbreviated weekday name" })`Sat`,
] as const;

/**
 * Fixed times run on the environment's clock, which may not be this device's. An older
 * server sends no zone, so the label says the time is the environment's instead.
 */
export function scheduleLabel(
  schedule: ScheduledTaskSchedule,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  runAt?: string | null,
  resolve: MessageResolver = mSource,
): string {
  const summary = scheduleSummary(schedule, timestampFormat, timeZone, runAt, resolve);
  return schedule.type === "fixed_time" && scheduleTimeZoneLabel(timeZone, runAt) === undefined
    ? resolve(msg`${{ summary }} (environment time)`)
    : summary;
}

export function scheduleSummary(
  schedule: ScheduledTaskSchedule,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  runAt?: string | null,
  resolve: MessageResolver = mSource,
): string {
  if (schedule.type === "webhook") return resolve(msg("On webhook"));
  if (schedule.type === "once")
    return resolve(
      msg`Once, ${{ date: formatDateTimeTimestamp(schedule.runAt, timestampFormat) }}`,
    );
  if (schedule.type === "interval") {
    const everyMs = scheduledTaskEffectiveIntervalMs(schedule.everyMs);
    const minutes = everyMs / 60_000;
    if (!Number.isInteger(minutes))
      return resolve(msg`Every ${{ count: Math.round(everyMs / 1000) }} sec`);
    if (minutes % 1440 === 0)
      return minutes === 1440
        ? resolve(msg("Every day"))
        : resolve(
            msg`${plural({ count: minutes / 1440 }, { one: part`Every ${{ count: minutes / 1440 }} day`, other: part`Every ${{ count: minutes / 1440 }} days` })}`,
          );
    if (minutes % 60 === 0)
      return minutes === 60
        ? resolve(msg("Every hour"))
        : resolve(
            msg`${plural({ count: minutes / 60 }, { one: part`Every ${{ count: minutes / 60 }} hour`, other: part`Every ${{ count: minutes / 60 }} hours` })}`,
          );
    return resolve(msg`Every ${{ count: minutes }} min`);
  }
  const weekdays = [...new Set(schedule.weekdays ?? [])]
    .filter((day) => day >= 0 && day <= 6)
    .toSorted((a, b) => a - b);
  const days =
    weekdays.length === 0 || weekdays.length === 7
      ? resolve(msg("Daily"))
      : weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5)
        ? resolve(msg("Weekdays"))
        : weekdays.map((day) => resolve(WEEKDAY_LABELS[day])).join(", ");
  const zone = scheduleTimeZoneLabel(timeZone, runAt);
  const time = formatTimeOfDay(schedule.timeOfDay, timestampFormat);
  return resolve(msg`${{ days }} at ${{ time }}${{ zone: zone === undefined ? "" : ` ${zone}` }}`);
}

/** "in 5m" for upcoming instants, "5m ago" for past ones. */
export function relativeLabel(
  value: string,
  now: number,
  resolve: MessageResolver = mSource,
): string {
  const diffMs = Date.parse(value) - now;
  if (!(diffMs > 0)) return formatRelativeTimeLabel(value, resolve, now);
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes < 2) return resolve(msg("in under a minute"));
  if (minutes < 60) return resolve(msg`in ${{ minutes }}m`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return resolve(msg`in ${{ hours }}h`);
  return resolve(msg`in ${{ days: Math.round(hours / 24) }}d`);
}

export function nextRunLabel(
  task: Pick<ScheduledTask, "enabled" | "nextRunAt"> &
    Partial<Pick<ScheduledTask, "schedule" | "blockedByPolicy">>,
  now: number,
  resolve: MessageResolver = mSource,
): string {
  if (!task.enabled) return resolve(msg({ context: "automation status" })`Paused`);
  if (task.blockedByPolicy) return task.blockedByPolicy;
  if (task.schedule?.type === "webhook") return resolve(msg("Listening"));
  return task.nextRunAt
    ? resolve(msg`Next run ${{ time: relativeLabel(task.nextRunAt, now, resolve) }}`)
    : resolve(msg("Not scheduled"));
}

/**
 * A run succeeds once its prompt is delivered (a new thread, or a send that
 * may steer a turn already running), not when the agent finishes. Say "sent".
 */
export function lastRunLabel(
  task: Pick<ScheduledTask, "lastRunStatus" | "lastRunQueued" | "lastRunAt">,
  now: number,
  resolve: MessageResolver = mSource,
): string | null {
  switch (reportedScheduledRunStatus(task)) {
    case "never":
      return null;
    case "running":
      return resolve(msg("Sending…"));
    case "queued":
      return resolve(msg({ context: "scheduled task run status" })`Queued`);
    case "failed":
      return resolve(msg("Couldn't send"));
    case "succeeded":
      // Past-only: a run that finished after the last clock tick reads "just now".
      return task.lastRunAt
        ? resolve(msg`Sent ${{ time: formatRelativeTimeLabel(task.lastRunAt, resolve, now) }}`)
        : resolve(msg({ context: "automation run status" })`Sent`);
  }
}

type ScheduleMode = "webhook" | "fixed" | "once" | "interval";
export type WorkspaceMode = "root" | "worktree" | "existing_worktree";

export interface DraftState extends WebhookDedupeDraft {
  readonly editingId: string | null;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly scheduleMode: ScheduleMode;
  readonly intervalMinutes: string;
  readonly timeOfDay: string;
  /** Local date and time as a `datetime-local` input value, such as 2026-11-02T15:00. */
  readonly runAt: string;
  /** The stored ISO run time, sent back unchanged when the field was not edited. */
  readonly savedRunAt: { readonly iso: string; readonly local: string } | null;
  readonly weekdays: ReadonlySet<number>;
  readonly projectId: string;
  readonly threadId: string;
  /** The thread the form opened with, so a save can tell a cleared destination from an unbound one. */
  readonly savedThreadId: string;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly sendMode: ScheduledTaskSendMode;
  readonly workspaceMode: WorkspaceMode;
  readonly baseRef: string;
  readonly startFromOrigin: boolean;
  /** Tracked repositories the new worktree takes; undefined leaves the server's default. */
  readonly repositories: ReadonlyArray<string> | undefined;
  readonly existingWorktreePath: string;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode;
  readonly gateScript: string;
  readonly signatureEnabled: boolean;
  readonly signatureHeader: string;
  readonly signatureEncoding: "hex" | "base64";
  readonly signaturePrefix: string;
  /** Write-only: empty keeps the secret already stored on the server. */
  readonly signatureSecret: string;
  readonly maxDeliveryAgeMinutes: string;
  readonly filters: ReadonlyArray<WebhookFilterDraft>;
  /** The filter rows the form opened with. */
  readonly savedFilters: ReadonlyArray<WebhookFilterDraft>;
}

export const WEBHOOK_SIGNATURE_DEFAULTS = {
  signatureHeader: "x-hub-signature-256",
  signatureEncoding: "hex",
  signaturePrefix: "sha256=",
} as const;

export function scheduleDraftErrors(draft: DraftState, resolve: MessageResolver = mSource) {
  const invalidRunTime = (description: string) => [
    { title: resolve(msg("Invalid run time")), description },
  ];
  if (draft.scheduleMode === "once") {
    if (draft.savedRunAt?.local === draft.runAt) return [];
    const runAt = new Date(draft.runAt);
    if (Number.isNaN(runAt.getTime())) return invalidRunTime(resolve(msg("Pick a date and time.")));
    // A time skipped by a daylight saving change parses to a different clock time.
    if (toDateTimeLocalValue(runAt) !== draft.runAt)
      return invalidRunTime(resolve(msg("That time does not exist in your time zone.")));
    return [];
  }
  if (draft.scheduleMode === "fixed" && !draft.timeOfDay)
    return invalidRunTime(resolve(msg("Pick a time.")));
  if (draft.scheduleMode !== "webhook") return [];
  if (parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes) === undefined)
    return [
      {
        title: resolve(msg("Invalid age limit")),
        description: resolve(
          msg`Enter whole minutes from 1 to ${{ max: MAX_WEBHOOK_DELIVERY_AGE_MINUTES }}, or leave it blank.`,
        ),
      },
    ];
  const errors: Array<{ title: string; description: string }> = [];
  for (const [description, value] of [
    [msg("Duplicate request key must contain a valid request placeholder."), draft.replayKey],
    [msg("Coalesce key must contain a valid request placeholder."), draft.coalesceKey],
  ] as const) {
    if (value.trim() && !isWebhookDedupeTemplate(value.trim()))
      errors.push({
        title: resolve(msg("Invalid webhook settings")),
        description: resolve(description),
      });
  }
  const window = draft.coalesceWindowSeconds.trim();
  if (window && (!Number.isInteger(Number(window)) || Number(window) < 10 || Number(window) > 3600))
    errors.push({
      title: resolve(msg("Invalid webhook settings")),
      description: resolve(msg("Coalesce window must be whole seconds from 10 to 3600.")),
    });
  return errors;
}

const WEBHOOK_DELIVERY_LABELS: Record<string, string | Msg> = {
  dispatch_failed: msg("Run failed"),
  duplicate: msg({ context: "webhook delivery outcome" })`Duplicate`,
  coalesced: msg("Coalesced"),
  filtered: msg({ context: "webhook delivery outcome" })`Filtered`,
  rejected_signature: msg("Bad signature"),
  disabled: msg("Task paused"),
  rate_limited: msg("Rate limited"),
  expired: msg("Too old"),
};

export function webhookDeliveryLabel(
  delivery: {
    readonly outcome: string;
    readonly pendingWindow?: boolean | undefined;
  },
  resolve: MessageResolver = mSource,
) {
  if (delivery.outcome === "accepted") {
    return delivery.pendingWindow
      ? resolve(msg("Opened window"))
      : resolve(msg({ context: "webhook delivery outcome" })`Ran`);
  }
  const label = WEBHOOK_DELIVERY_LABELS[delivery.outcome];
  return label ? resolve(label) : delivery.outcome.replaceAll("_", " ");
}

export function scheduleFromDraft(
  draft: DraftState,
  m: MessageResolver = mSource,
  sendWebhookSettings = false,
): ScheduledTaskUpsertSchedule | null {
  if (scheduleDraftErrors(draft, m).length > 0) return null;
  if (draft.scheduleMode === "once") {
    const saved = draft.savedRunAt;
    if (saved?.local === draft.runAt) return { type: "once", runAt: saved.iso };
    // A `datetime-local` value has no offset. In an hour that repeats when clocks go
    // back, keep the saved time's offset; otherwise Date reads it as local time.
    const withSavedOffset =
      saved === null
        ? null
        : new Date(
            Date.parse(`${draft.runAt}Z`) + new Date(saved.iso).getTimezoneOffset() * 60_000,
          );
    return {
      type: "once",
      runAt:
        withSavedOffset !== null && toDateTimeLocalValue(withSavedOffset) === draft.runAt
          ? withSavedOffset.toISOString()
          : new Date(draft.runAt).toISOString(),
    };
  }
  if (draft.scheduleMode === "webhook") {
    const maxDeliveryAgeMinutes = parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes);
    const replayKey = draft.replayKey.trim();
    const coalesceKey = draft.coalesceKey.trim();
    const coalesceWindowSeconds = draft.coalesceWindowSeconds.trim()
      ? Number(draft.coalesceWindowSeconds)
      : undefined;
    if (maxDeliveryAgeMinutes === undefined) return null;
    const sendFilters =
      sendWebhookSettings || webhookFilterDraftsChanged(draft.savedFilters, draft.filters);
    const parsedFilters = sendFilters ? parseWebhookFilterDrafts(draft.filters) : null;
    if (parsedFilters !== null && !("filters" in parsedFilters)) return null;
    const secret = draft.signatureSecret.trim();
    return {
      type: "webhook",
      signature: draft.signatureEnabled
        ? {
            header: draft.signatureHeader.trim(),
            encoding: draft.signatureEncoding,
            prefix: draft.signaturePrefix,
            ...(secret ? { secret } : {}),
          }
        : null,
      maxDeliveryAgeMinutes,
      ...(sendWebhookSettings || webhookDedupeDraftChanged(draft)
        ? {
            dedupe: {
              ...(replayKey ? { replayKey } : {}),
              ...(coalesceKey ? { coalesceKey } : {}),
              ...(coalesceWindowSeconds === undefined ? {} : { coalesceWindowSeconds }),
            },
          }
        : {}),
      // Only edited filters are sent; the server keeps the stored ones otherwise.
      ...(parsedFilters !== null ? { filters: parsedFilters.filters } : {}),
    };
  }
  if (draft.scheduleMode === "interval") {
    const everyMs = Math.round(Number(draft.intervalMinutes) * 60_000);
    return { type: "interval", everyMs };
  }
  const selectedEveryDay = draft.weekdays.size === 0 || draft.weekdays.size === 7;
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(selectedEveryDay ? {} : { weekdays: [...draft.weekdays].toSorted() }),
  };
}

function workspaceDraft(strategy: ScheduledTask["workspaceStrategy"]) {
  return {
    workspaceMode: strategy.type,
    baseRef: strategy.type === "worktree" ? strategy.baseRef : "",
    startFromOrigin: strategy.type === "worktree" ? (strategy.startFromOrigin ?? false) : true,
    repositories:
      strategy.type === "worktree"
        ? strategy.repositories?.map((repository) => repository.path)
        : undefined,
    existingWorktreePath: strategy.type === "existing_worktree" ? strategy.worktreePath : "",
  } satisfies Partial<DraftState>;
}

export type AutomationTemplate = Pick<ScheduledTask, "title" | "prompt" | "schedule">;

export function scheduleDraft(schedule: ScheduledTaskSchedule) {
  const filters = webhookFilterDrafts(schedule.type === "webhook" ? schedule.filters : undefined);
  const weekdays =
    schedule.type === "fixed_time" && schedule.weekdays && schedule.weekdays.length > 0
      ? new Set(schedule.weekdays)
      : new Set([0, 1, 2, 3, 4, 5, 6]);
  return {
    scheduleMode: schedule.type === "fixed_time" ? "fixed" : schedule.type,
    intervalMinutes:
      schedule.type === "interval" ? String(Math.max(1, schedule.everyMs / 60_000)) : "15",
    // A time input shows nothing for an unpadded hour such as 9:05, which agents may save.
    timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay.padStart(5, "0") : "09:00",
    ...scheduledRunAtDraft(schedule.type === "once" ? schedule.runAt : undefined),
    ...(schedule.type === "webhook" && schedule.signature !== null
      ? {
          signatureEnabled: true,
          signatureHeader: schedule.signature.header,
          signatureEncoding: schedule.signature.encoding,
          signaturePrefix: schedule.signature.prefix,
        }
      : { signatureEnabled: false, ...WEBHOOK_SIGNATURE_DEFAULTS }),
    signatureSecret: "",
    ...webhookDedupeDraft(schedule.type === "webhook" ? schedule.dedupe : undefined),
    maxDeliveryAgeMinutes:
      schedule.type === "webhook" && schedule.maxDeliveryAgeMinutes != null
        ? String(schedule.maxDeliveryAgeMinutes)
        : "",
    filters,
    savedFilters: filters,
    weekdays,
  } satisfies Partial<DraftState>;
}

export function taskToDraft(task: ScheduledTask): DraftState {
  return {
    editingId: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    ...scheduleDraft(task.schedule),
    projectId: task.projectId,
    threadId: task.threadId ?? "",
    savedThreadId: task.threadId ?? "",
    threadMode: scheduledTaskThreadMode(task),
    sendMode: task.sendMode,
    ...workspaceDraft(task.workspaceStrategy),
    modelSelection: task.modelSelection,
    runtimeMode: task.runtimeMode,
    gateScript: task.gateScript ?? "",
  };
}

/** Leaves the thread but keeps the mode. Matches MCP: new threads stay out of the shared checkout. */
export function unbindDraftFromThread(draft: DraftState): DraftState {
  if (!draft.threadId) return draft;
  return {
    ...draft,
    threadId: "",
    ...(draft.workspaceMode === "root"
      ? { workspaceMode: "worktree" as const, startFromOrigin: true }
      : {}),
  };
}

export function changeDraftProject(
  draft: DraftState,
  projectId: string,
  saved: Pick<ScheduledTask, "projectId" | "threadId" | "workspaceStrategy"> | null = null,
): DraftState {
  if (projectId === draft.projectId) return draft;
  if (saved && projectId === saved.projectId) {
    const restored = {
      ...draft,
      ...workspaceDraft(saved.workspaceStrategy),
      projectId,
      threadId: saved.threadId ?? "",
    };
    return draft.threadMode === "new_thread" ? unbindDraftFromThread(restored) : restored;
  }
  return {
    ...unbindDraftFromThread(draft),
    projectId,
    repositories: undefined,
    baseRef: "",
    existingWorktreePath: "",
  };
}

/**
 * A new automation's project: a pinned open project, then any open one. An archived
 * project only when the page is scoped to it, so that scope can still save.
 */
export function defaultAutomationProjectId<
  TProject extends {
    readonly id: ProjectId;
    readonly pinnedAt?: string | null | undefined;
    readonly archivedAt?: string | null | undefined;
  },
>(scopedProjects: ReadonlyArray<TProject>, scope: ResolvedSettingsScope): ProjectId | "" {
  const open = scopedProjects.filter((project) => project.archivedAt == null);
  const scopedToProject = scope.kind === "project" || scope.kind === "checkout";
  return (
    (
      open.find((project) => project.pinnedAt != null) ??
      open[0] ??
      (scopedToProject ? scopedProjects[0] : undefined)
    )?.id ?? ""
  );
}
export function rebaseTaskDraft(
  session: RebasedDraft<DraftState>,
  task: ScheduledTask,
): RebasedDraft<DraftState> {
  const remote = taskToDraft(task);
  return rebaseScheduledTaskSchedule(
    "scheduleMode",
    [
      ["timeOfDay"],
      ["runAt", "savedRunAt"],
      ["weekdays"],
      ["intervalMinutes"],
      [
        "signatureEnabled",
        "signatureHeader",
        "signatureEncoding",
        "signaturePrefix",
        "signatureSecret",
      ],
      ["maxDeliveryAgeMinutes"],
      ["replayKey", "savedReplayKey"],
      ["coalesceKey", "savedCoalesceKey"],
      ["coalesceWindowSeconds", "savedCoalesceWindowSeconds"],
      ["filters", "savedFilters"],
    ],
    rebaseScheduledTaskFields(
      {
        fields: [
          ["title"],
          ["prompt"],
          ["enabled"],
          ["runtimeMode"],
          ["sendMode"],
          ["gateScript"],
          ["modelSelection"],
        ],
        destination: ["projectId", "threadId", "savedThreadId", "threadMode"],
        workspace: [
          "workspaceMode",
          "baseRef",
          "startFromOrigin",
          "existingWorktreePath",
          "repositories",
        ],
      },
      session,
      remote,
    ),
    remote,
  );
}
