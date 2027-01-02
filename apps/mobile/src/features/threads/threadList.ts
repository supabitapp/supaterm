import {
  groupInboxThreads,
  type InboxGrouping,
} from "@supaterm/client-runtime/state/thread-grouping";
import {
  adjacentGroupMembers,
  threadGroupIcons,
  threadGroups,
  resolveThreadGroupHeading,
  pinnedThreadsByGroup,
  threadGroupPinTargets,
  type ThreadGroupHeading,
  type ThreadGroupSection as ThreadListShelf,
  placePinnedGroups,
  placeWorkingThreads,
} from "@supaterm/client-runtime/state/thread-groups";
import type { SnoozePresetSetting } from "@supaterm/contracts/settings";
import {
  canSnooze,
  effectiveSnoozed,
  hasQueuedTurnStart,
  pickSnoozePreset,
  QUEUED_TURN_START_GRACE_MS,
  resolveSnoozePresets,
  snoozeWakeLabel,
  threadWokeAt,
} from "@supaterm/client-runtime/state/thread-snooze";
import type { SnoozePreset } from "@supaterm/client-runtime/state/thread-snooze";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { canMarkThreadUnread } from "@supaterm/client-runtime/state/thread-selection";
import {
  filterSearchableThreads,
  insertLead,
  newestSearchResults,
  threadSearchMatchKey,
  threadSearchSubject,
  type EnvironmentThreadSearchMatch,
} from "@supaterm/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  isMessageWordMatch,
  rankSearchItems,
  scoreThreadSearch,
  type ThreadSearchSubject,
} from "@supaterm/shared/paletteSearch";
import {
  captainsFirst,
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import {
  countsInNeedsYou,
  hasUnseenCompletion,
  resolveThreadRowShownStatus,
  threadsAttention,
  type ThreadAttention,
} from "@supaterm/client-runtime/state/thread-row-status";
import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@supaterm/client-runtime/relative-time";
import {
  createMemoizedDoneThreadSorter,
  createMemoizedSectionThreadSorters,
  resolveDoneThreadTimestamp,
  resolveThreadActivityTimestamp,
  sortSnoozedThreads,
} from "@supaterm/client-runtime/state/thread-sort";
import { ThreadId, type EnvironmentId, type ProjectId } from "@supaterm/contracts/baseSchemas";
import { isListedThreadLineage, sameThreadGroup } from "@supaterm/contracts/orchestrationV2";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, plural, part as gtPart, mSource, type M } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  DEFAULT_THREAD_SWIPES,
  hasDefaultThreadSwipes,
  type ThreadSwipePreferences,
} from "../../lib/threadSwipePreferences";
import type { ThreadRowPermissions } from "../../state/thread-row-permissions";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

/** When this device saw each thread leave the Working shelf. One instance for
    Home and the iPad sidebar, so both lists order the inbox the same way and
    the order survives screens that unmount. */
export const threadListInboxReturns = createInboxReturnTracker();

/** The minute snooze menus resolve their times against. */
export function threadListMinute(now: string) {
  return `${now.slice(0, 16)}:00.000Z`;
}

export type ThreadListSwipeAction = "archive" | "mark-done" | "reopen" | "snooze" | "unsnooze";

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  // By content: each machine decodes its own copy of settings that are mostly the same.
  const bySettings = new Map<string, ReadonlyArray<SnoozePreset>>();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      const key = JSON.stringify(settings ?? null);
      let presets = bySettings.get(key);
      if (!presets) {
        presets = resolveSnoozePresets(date, { ...presetOptions(settings), resolve });
        bySettings.set(key, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function resolveThreadListSnoozeMenuSelection(
  input: {
    readonly event: string;
    readonly displayedPresets: ReadonlyArray<SnoozePreset>;
    readonly now: Date;
    readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
  },
  m: M = mSource,
):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };
  const preset = pickSnoozePreset({
    shown: input.displayedPresets,
    id: input.event.slice("snooze:".length),
    now: input.now,
    ...(input.presets ? { presets: input.presets } : {}),
    resolve: m,
  });
  return preset ? { _tag: "selected", preset } : { _tag: "expired" };
}

export function resolveThreadListSwipeActions(input: {
  readonly variant: "card" | "slim";
  readonly markDoneSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  readonly snoozed?: boolean;
}): {
  readonly primary: Exclude<ThreadListSwipeAction, "snooze">;
  readonly secondary: "snooze" | "mark-done" | null;
} {
  if (input.snoozed === true) {
    return { primary: "unsnooze", secondary: input.markDoneSupported ? "mark-done" : null };
  }
  const primary = input.markDoneSupported
    ? input.variant === "slim"
      ? "reopen"
      : "mark-done"
    : "archive";
  return {
    primary,
    secondary: input.snoozeSupported && input.snoozable ? "snooze" : null,
  };
}

export function resolveThreadSwipeButtons(
  defaults: ReturnType<typeof resolveThreadListSwipeActions>,
  preferences: ThreadSwipePreferences = DEFAULT_THREAD_SWIPES,
  thread: Pick<EnvironmentThreadShell, "pinnedAt" | "latestRun" | "runtime" | "source">,
  canOperate: boolean,
  pinningSupported: boolean,
) {
  if (defaults.primary === "unsnooze" || hasDefaultThreadSwipes(preferences)) return defaults;
  function resolve(id: ThreadSwipePreferences["full"]) {
    if (id === "mark-done") return defaults.primary;
    if (id === "snooze") return defaults.secondary;
    if (!canOperate) return null;
    if (id === "pin") return pinningSupported ? (thread.pinnedAt == null ? "pin" : "unpin") : null;
    if (id === "mark-unread" && !canMarkThreadUnread(thread)) return null;
    return id;
  }
  // A missing primary leaves the second button tap-only.
  return {
    primary: resolve(preferences.full),
    secondary: resolve(preferences.secondary),
  } as const;
}

function submenuOrSingle(
  group: { readonly id: string; readonly title: string; readonly image: string },
  children: readonly MenuAction[],
): MenuAction[] {
  return children.length <= 1 ? [...children] : [{ ...group, subactions: [...children] }];
}

export function layoutThreadListRowMenuActions(
  input: {
    readonly direct: readonly MenuAction[];
    readonly secondary?: readonly MenuAction[];
    readonly organize?: readonly MenuAction[];
    readonly trailing?: readonly MenuAction[];
    readonly destructive?: readonly MenuAction[];
  },
  resolve: MessageResolver = mSource,
): MenuAction[] {
  const moreSubactions: MenuAction[] = [
    ...(input.secondary ?? []),
    ...submenuOrSingle(
      {
        id: "organize-menu",
        title: resolve(
          msg({ context: "submenu of thread actions that move or arrange a thread" })`Organize`,
        ),
        image: "folder",
      },
      input.organize ?? [],
    ),
    ...(input.trailing ?? []),
  ];
  return [
    ...input.direct,
    ...submenuOrSingle(
      {
        id: "more",
        title: resolve(msg({ context: "menu that holds more thread actions" })`More`),
        image: "ellipsis.circle",
      },
      moreSubactions,
    ),
    ...(input.destructive ?? []),
  ];
}

export function resolveThreadListSnoozeGateExpiryMs(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "latestRun"
    | "latestUserMessageAt"
    | "runtime"
  >,
  options: { readonly now: string },
): number | null {
  if (thread.hasPendingApprovals) return null;
  if (thread.pendingSubagentRequest != null) return null;
  if (!hasQueuedTurnStart(thread, options)) return null;
  const messageAtMs = Date.parse(thread.latestUserMessageAt ?? "");
  if (Number.isNaN(messageAtMs)) return null;
  return messageAtMs + QUEUED_TURN_START_GRACE_MS;
}

/** The earliest `snoozedUntil` strictly after `nowMs`, in epoch ms. */
export function nextSnoozeWakeAfter(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>,
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAtMs = Date.parse(thread.snoozedUntil);
    if (wakeAtMs > nowMs && (next === null || wakeAtMs < next)) next = wakeAtMs;
  }
  return next;
}

// Outside search, the clock only changes list membership/order at snooze deadlines.
export function threadListLayoutTime(input: {
  readonly threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>;
  readonly now: string;
  readonly searchQuery: string;
}) {
  if (input.searchQuery !== "") return input.now;
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) return input.now;
  let previousWakeAt: number | undefined;
  let nextWakeAt: number | undefined;
  for (const thread of input.threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAt = Date.parse(thread.snoozedUntil);
    if (!Number.isFinite(wakeAt)) continue;
    if (wakeAt <= nowMs) previousWakeAt = Math.max(previousWakeAt ?? wakeAt, wakeAt);
    else nextWakeAt = Math.min(nextWakeAt ?? wakeAt, wakeAt);
  }
  return new Date(previousWakeAt ?? (nextWakeAt === undefined ? 0 : nextWakeAt - 1)).toISOString();
}

// Done-tail paging: recent history is the common lookup; the deep tail
// stays behind an explicit Show more. Shared by the compact Home list and
// the iPad sidebar so both page identically.
export const THREAD_LIST_DONE_INITIAL_COUNT = 10;
export const THREAD_LIST_DONE_PAGE_COUNT = 25;

export function resolveThreadListWokeAt(
  thread: EnvironmentThreadShell,
  options: { readonly now: string },
): string | null {
  if (thread.doneOverride === "done") return null;
  const wokeAt = threadWokeAt(thread, options);
  if (wokeAt === null) return null;
  const wokeAtMs = Date.parse(wokeAt);
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs)
    ? wokeAt
    : null;
}

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_DONE_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_DONE_PAGE_COUNT) }} more Done thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_DONE_PAGE_COUNT) }} more Done threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozed: boolean;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasUnsentDraft: boolean;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the end of the row: Woke, else its status, else when it wakes or was last active.
  const meta = input.woke
    ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
    : (input.statusLabel ??
      (input.snoozed
        ? [resolve(msg({ context: "thread status" })`Snoozed`), input.snoozeWakeLabel]
            .filter(Boolean)
            .join(", ")
        : input.timeLabel));
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasUnsentDraft ? resolve(msg("unsent draft")) : null,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function parseTimestampMs(isoDate: string): number {
  const parsed = Date.parse(isoDate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// Shared by getThreadListOrderedSection and the layout so a shell update sorts each section once.
const sortSectionsReusingLast = createMemoizedSectionThreadSorters<EnvironmentThreadShell>();

/** Canonical card section for arranging, independent of search or scope. */
export function getThreadListOrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const visible = input.threads.filter(
    (thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage),
  );
  const pinnedGroups = pinnedThreadsByGroup(visible);
  const threads = visible.filter((thread) => {
    if (
      thread.doneOverride === "done" &&
      queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true
    ) {
      return false;
    }
    if (effectiveSnoozed(thread, { now: input.now })) {
      return false;
    }
    if (thread.pinnedAt == null && thread.group && pinnedGroups.has(thread.group.id)) return false;
    return (thread.pinnedAt != null) === (input.section === "pinned");
  });
  const ordered =
    input.section === "pinned"
      ? sortSectionsReusingLast.pinned(threads)
      : sortSectionsReusingLast.active(threads, visible);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  // Moves plan against the visible order, which keeps group members together.
  return [
    ...adjacentGroupMembers(
      applyPendingThreadOrder(ordered, input.section, pending),
      input.section !== "pinned",
    ),
  ];
}

export interface ThreadListGroupHeading extends ThreadGroupHeading {
  readonly key: string;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  /** `<environment id>:<thread id>` of the threads under the heading, also while collapsed. */
  readonly threadKeys: ReadonlyArray<string>;
}

export type ThreadGroupHeadingAction = "pin" | "mark-done" | "snooze" | "wake";

type ThreadGroupHeadingActionPlan =
  | {
      readonly kind: "pin" | "unpin" | "mark-done" | "reopen" | "snooze" | "unsnooze";
      readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    }
  /** A thread under the heading cannot snooze yet, so the group keeps its threads together. */
  | {
      readonly kind: "cannot-snooze";
      readonly thread: EnvironmentThreadShell;
      readonly reason: string;
    }
  /** Unpin also reaches members the heading hides, and this connection cannot change one of them. */
  | { readonly kind: "cannot-unpin" };

// The order canSnooze checks in: what waits on the user, then a turn starting.
export function snoozeBlockedReason(thread: EnvironmentThreadShell) {
  const request = thread.source?.pendingRuntimeRequest;
  if (
    thread.hasPendingApprovals ||
    thread.pendingSubagentRequest != null ||
    (request != null && request.kind !== "user_input")
  ) {
    return msg("This thread is waiting on you. Respond to the pending request before snoozing it.");
  }
  return msg("This thread is still starting a turn. Try again once it's running.");
}

/** Which of a group heading's menu items this connection may use on every machine under it. */
export function threadGroupHeadingPermissions(input: {
  readonly heading: Pick<ThreadListGroupHeading, "environmentIds">;
  readonly permissions: ReadonlyMap<EnvironmentId, ThreadRowPermissions>;
  readonly loadedEnvironmentIds: ReadonlySet<EnvironmentId>;
}) {
  const every = (allowed: (permissions: ThreadRowPermissions) => boolean) =>
    input.heading.environmentIds.every((id) => {
      const permissions = input.permissions.get(id);
      return permissions !== undefined && allowed(permissions);
    });
  const loaded = input.heading.environmentIds.every((id) => input.loadedEnvironmentIds.has(id));
  return {
    canEdit: every(({ canGroupThreads }) => canGroupThreads),
    canPin: loaded && every(({ canOperateThread }) => canOperateThread),
    canTriage:
      loaded && every(({ canOperateThread, triageOnly }) => canOperateThread || triageOnly),
  };
}

/**
 * What a group heading's menu item does to the current threads under it, as the web sidebar's
 * group menu does: Pin and Mark as Done turn into Unpin and Reopen in their own sections.
 */
export function resolveThreadGroupHeadingAction(input: {
  readonly heading: Pick<ThreadListGroupHeading, "section" | "group" | "threadKeys">;
  readonly action: ThreadGroupHeadingAction;
  /** Every loaded thread shell. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly permissions: ReadonlyMap<EnvironmentId, Pick<ThreadRowPermissions, "canOperateThread">>;
  readonly now: string;
}): ThreadGroupHeadingActionPlan {
  const { heading, action } = input;
  const byKey = new Map<string, EnvironmentThreadShell>(
    input.threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]),
  );
  // In the heading's order, so pinning keeps the group's order. The keys date from the last
  // render, so a thread that has since left the group is dropped.
  const members = heading.threadKeys.flatMap((key) => {
    const thread = byKey.get(key);
    return thread?.group?.id === heading.group.id ? [thread] : [];
  });
  switch (action) {
    case "pin": {
      const threads = threadGroupPinTargets(
        { section: heading.section, groupId: heading.group.id },
        members,
        pinnedThreadsByGroup(input.threads),
      );
      if (heading.section !== "pinned") return { kind: "pin", threads };
      return threads.every(
        (thread) => input.permissions.get(thread.environmentId)?.canOperateThread === true,
      )
        ? { kind: "unpin", threads }
        : { kind: "cannot-unpin" };
    }
    case "mark-done":
      return { kind: heading.section === "done" ? "reopen" : "mark-done", threads: members };
    case "wake":
      return { kind: "unsnooze", threads: members };
    case "snooze": {
      const blocked = members.find((thread) => !canSnooze(thread, { now: input.now }));
      return blocked
        ? { kind: "cannot-snooze", thread: blocked, reason: snoozeBlockedReason(blocked) }
        : { kind: "snooze", threads: members };
    }
  }
}

interface ThreadListGroupHeadingPlacement {
  readonly index: number;
  readonly heading: ThreadListGroupHeading;
}

function threadGroupHeadingsEqual(a: ThreadListGroupHeading, b: ThreadListGroupHeading) {
  return (
    a.key === b.key &&
    sameThreadGroup(a.group, b.group) &&
    a.count === b.count &&
    a.partial === b.partial &&
    a.collapsed === b.collapsed &&
    a.active === b.active &&
    a.status === b.status &&
    a.pullRequestCount === b.pullRequestCount &&
    a.sharedWakeAt === b.sharedWakeAt &&
    a.projectKeys.length === b.projectKeys.length &&
    a.projectKeys.every((key, index) => key === b.projectKeys[index]) &&
    a.environmentIds.length === b.environmentIds.length &&
    a.environmentIds.every((id, index) => id === b.environmentIds[index]) &&
    a.threadKeys.length === b.threadKeys.length &&
    a.threadKeys.every((key, index) => key === b.threadKeys[index])
  );
}

interface ThreadListGroupListItem {
  readonly type: "list-group";
  readonly key: string;
  readonly heading: ThreadListGroupHeading;
  readonly sharedWakeLabelText: string | undefined;
  /** The minute the heading's snooze menu shows preset times for. */
  readonly snoozePresetMinute: string | undefined;
}

export interface ThreadListItem {
  readonly searchTimestamp?: string;
  readonly shelf: ThreadListShelf;
  /** The row lists under a thread group heading. */
  readonly grouped?: boolean | undefined;
  readonly groupEnd?: boolean | undefined;
  readonly groupActive?: boolean | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
}

export interface ThreadListInboxGroup {
  readonly key: string;
  readonly label: string;
  readonly projectKey: string | null;
  readonly environmentId: EnvironmentId | null;
  /** Threads and unsent tasks in the group, including rows hidden by collapse. */
  readonly count: number;
  readonly collapsed: boolean;
  /** Unsent tasks listed above the group's threads. */
  readonly pendingTasks: readonly PendingNewTask[];
  /** Rows of `items` the group renders, starting where the previous group ended. */
  readonly rowCount: number;
  /** What the threads hidden by collapse want from the user, most urgent first. */
  readonly attention: readonly ThreadAttention[];
}

interface ThreadListShelves {
  readonly groupHeadings: readonly ThreadListGroupHeadingPlacement[];
  readonly pinnedRowCount: number;
  /** Done threads beyond the render limit (behind "Show more"). */
  readonly hiddenDoneCount: number;
  /** The done rows the shelf may list, before its visible limit. */
  readonly listedDoneThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Pinned threads in scope, including collapsed rows. */
  readonly pinnedCount: number;
  /** Threads that need the user. */
  readonly activeCount: number;
  /** Threads listed under Needs you. A group can also hold working threads. */
  readonly listedActiveCount: number;
  /** Working threads folded into the Working shelf. */
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  /** What replaces the Needs you section. Thread groups list whole, above these. */
  readonly inboxGroups: readonly ThreadListInboxGroup[] | null;
  /** Index in `items` of the first row of `inboxGroups`, below the thread groups. */
  readonly inboxGroupsIndex: number;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  /** Done threads in scope, including rows hidden by collapse/paging. */
  readonly doneCount: number;
  /** Index in `items` where the Done shelf header belongs. */
  readonly doneShelfHeaderIndex: number | null;
}

interface ThreadListRows {
  readonly items: ThreadListItem[];
  /** Soonest wake time among snoozed threads, or null. Callers arm
      a timeout at this boundary so the list re-partitions the moment a
      snooze expires instead of on the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
}

type ThreadListShelfLayout = ThreadListRows & ThreadListShelves & { readonly kind: "shelves" };

/** `items` are one ranked list of search matches; a search has no shelves. */
type ThreadListSearchLayout = ThreadListRows & { readonly kind: "search" };

export type ThreadListLayout = ThreadListShelfLayout | ThreadListSearchLayout;

export interface ThreadListThreadRow {
  readonly type: "list-thread";
  readonly key: string;
  readonly item: ThreadListItem;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly showProjectIcon: boolean;
  /**
   * Carried on the item so an outbox write (which never touches the thread
   * shell) reaches the row through recycled-list equality instead of leaving a
   * stale icon.
   */
  readonly hasQueuedMessages: boolean;
}

export interface ThreadListPendingListItem {
  readonly type: "list-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showProjectIcon: boolean;
}

export interface ThreadListPinnedShelfListItem {
  readonly type: "list-pinned-shelf";
  readonly key: "list-pinned-shelf"; // gitleaks:allow -- static list item identity
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListActiveHeaderListItem {
  readonly type: "list-active-header";
  readonly key: "list-active-header";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListShowMoreListItem {
  readonly type: "list-show-more";
  readonly key: "list-show-more";
  readonly hiddenCount: number;
  /** Older done threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
}

export interface ThreadListWorkingShelfListItem {
  readonly type: "list-working-shelf";
  readonly key: "list-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListSnoozedShelfListItem {
  readonly type: "list-snoozed-shelf";
  readonly key: "list-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListDoneShelfListItem {
  readonly type: "list-done-shelf";
  readonly key: "list-done-shelf";
  readonly count: number;
  readonly expanded: boolean;
  /**
   * Carried on the item because a recycled cell ignores the render closure —
   * without it the header would stay visibly disabled (or enabled too early)
   * after the preference load lands.
   */
  readonly disabled: boolean;
}

export interface ThreadListGroupHeaderListItem {
  readonly type: "list-group-header";
  readonly key: string;
  readonly groupKey: string;
  readonly label: string;
  readonly projectKey: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly count: number;
  readonly attention: readonly ThreadAttention[];
  readonly expanded: boolean;
  readonly disabled: boolean;
}

/** Ends the Pinned section, which has no other boundary when the list is grouped. */
interface ThreadListDividerListItem {
  readonly type: "list-divider";
  readonly key: "list-divider";
}

export type ThreadListRowItem =
  | ThreadListDividerListItem
  | ThreadListGroupHeaderListItem
  | ThreadListGroupListItem
  | ThreadListThreadRow
  | ThreadListPendingListItem
  | ThreadListPinnedShelfListItem
  | ThreadListActiveHeaderListItem
  | ThreadListWorkingShelfListItem
  | ThreadListSnoozedShelfListItem
  | ThreadListDoneShelfListItem
  | ThreadListShowMoreListItem;

/**
 * Item objects are rebuilt on every minute tick and every partition run;
 * without this the lists would consider every mounted row changed and re-render
 * all of them (each carrying a swipeable + a PR subscription).
 */
export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  switch (item.type) {
    case "list-divider":
      return previous.type === item.type;
    case "list-group-header":
      return (
        previous.type === item.type &&
        previous.key === item.key &&
        previous.label === item.label &&
        previous.projectKey === item.projectKey &&
        previous.count === item.count &&
        previous.attention.join() === item.attention.join() &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "list-thread":
      return (
        previous.type === "list-thread" &&
        previous.key === item.key &&
        previous.item.thread === item.item.thread &&
        previous.item.grouped === item.item.grouped &&
        previous.item.groupEnd === item.item.groupEnd &&
        previous.item.groupActive === item.item.groupActive &&
        previous.item.variant === item.item.variant &&
        previous.item.snoozed === item.item.snoozed &&
        previous.item.pinned === item.item.pinned &&
        previous.item.wokeAt === item.item.wokeAt &&
        previous.snoozeWakeLabelText === item.snoozeWakeLabelText &&
        previous.timeLabel === item.timeLabel &&
        previous.showProjectIcon === item.showProjectIcon &&
        previous.hasQueuedMessages === item.hasQueuedMessages
      );
    case "list-group":
      return (
        previous.type === "list-group" &&
        previous.sharedWakeLabelText === item.sharedWakeLabelText &&
        previous.snoozePresetMinute === item.snoozePresetMinute &&
        threadGroupHeadingsEqual(previous.heading, item.heading)
      );
    case "list-pending":
      return (
        previous.type === "list-pending" &&
        previous.key === item.key &&
        previous.pendingTask === item.pendingTask &&
        previous.showProjectIcon === item.showProjectIcon
      );
    case "list-active-header":
    case "list-pinned-shelf":
    case "list-working-shelf":
    case "list-snoozed-shelf":
    case "list-done-shelf":
      return (
        previous.type === item.type &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "list-show-more":
      return (
        previous.type === item.type &&
        previous.hiddenCount === item.hiddenCount &&
        previous.state === item.state
      );
  }
}

const threadTimeLabelSources = new WeakMap<
  EnvironmentThreadShell,
  Pick<ThreadListItem, "variant" | "snoozed"> & { readonly timestampMs: number | null }
>();

/** The timestamp a row renders when it shows no status label: the done
    stamp on done slim rows, otherwise the latest activity. Null for
    status-labelled cards. A shell never changes, so its result is reused. */
function threadTimeLabelTimestampMs({ thread, variant, snoozed }: ThreadListItem): number | null {
  const cached = threadTimeLabelSources.get(thread);
  if (cached?.variant === variant && cached.snoozed === snoozed) return cached.timestampMs;
  const timestampMs =
    variant === "card" &&
    (resolveThreadRowShownStatus(thread) !== "ready" || hasUnseenCompletion(thread))
      ? null
      : Date.parse(
          (variant === "slim" && !snoozed ? resolveDoneThreadTimestamp(thread) : null) ??
            resolveThreadActivityTimestamp(thread) ??
            thread.createdAt,
        );
  threadTimeLabelSources.set(thread, { variant, snoozed, timestampMs });
  return timestampMs;
}

/**
 * Resolves row time labels for one list build. Rows share few distinct elapsed times, so each
 * is translated once per resolver; make a new one per build so the clock and language stay current.
 * Blank for woken cards and snoozed rows with a wake countdown: those never draw a time, so their
 * minute tick must not invalidate the cell.
 */
function createThreadListTimeLabelResolver(resolve: MessageResolver) {
  const elapsedLabels = new Map<number, string>();
  return (item: ThreadListItem, showSnoozeWakeLabel: boolean): string => {
    if (showSnoozeWakeLabel || (item.variant === "card" && item.wokeAt !== null)) return "";
    const timestampMs = item.searchTimestamp
      ? Date.parse(item.searchTimestamp)
      : threadTimeLabelTimestampMs(item);
    if (timestampMs === null) return "";
    const elapsedMs = relativeTimeElapsedMs(timestampMs);
    if (elapsedMs === null) return "";
    let label = elapsedLabels.get(elapsedMs);
    if (label === undefined) {
      label = formatCompactRelativeElapsed(elapsedMs, resolve);
      elapsedLabels.set(elapsedMs, label);
    }
    return label;
  };
}

interface ThreadListListOptions {
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly pinnedShelfExpanded?: boolean;
  readonly activeShelfExpanded?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly snoozedShelfExpanded?: boolean;
  readonly doneShelfExpanded?: boolean;
  readonly olderDoneState?: "loading" | "failed";
  readonly snoozeLabelNow?: string;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly shelfPreferencesLoading?: boolean;
  readonly resolve?: MessageResolver;
}

type ThreadListShelfListInput = ThreadListListOptions &
  Omit<ThreadListShelves, "listedDoneThreads"> & { readonly kind: "shelves" };

export function buildThreadListRowItems(
  input: ThreadListShelfListInput | (ThreadListListOptions & { readonly kind: "search" }),
): ThreadListRowItem[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const resolve = input.resolve ?? mSource;
  const timeLabel = createThreadListTimeLabelResolver(resolve);
  const sharedWakeGroups = new Set(
    input.kind === "shelves"
      ? input.groupHeadings.flatMap(({ heading }) =>
          heading.sharedWakeAt === null ? [] : [heading.group.id],
        )
      : [],
  );
  const threadItems = input.items.map((item): ThreadListThreadRow => {
    const snoozeWakeLabelText =
      !(item.thread.group && sharedWakeGroups.has(item.thread.group.id)) &&
      item.snoozed &&
      item.thread.snoozedUntil != null &&
      input.snoozeLabelNow !== undefined
        ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow }, resolve)
        : undefined;
    return {
      type: "list-thread",
      key: `list-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: timeLabel(item, snoozeWakeLabelText !== undefined),
      showProjectIcon: true,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
    };
  });
  return input.kind === "search"
    ? [
        ...pendingRows(input.pendingTasks, { expanded: true, showProjectIcon: true }),
        ...threadItems,
      ]
    : buildShelfListItems(input, threadItems);
}

/** Drafts first, then the tasks that wait to send, which stay listed when their section folds. */
function pendingRows(
  tasks: ReadonlyArray<PendingNewTask>,
  options: { readonly expanded: boolean; readonly showProjectIcon: boolean },
): ThreadListPendingListItem[] {
  return [
    ...(options.expanded ? tasks.filter((task) => task.kind === "draft") : []),
    ...tasks.filter((task) => task.kind === "pending"),
  ].map((pendingTask) => ({
    type: "list-pending",
    key: `list-${pendingTask.key}`,
    pendingTask,
    showProjectIcon: options.showProjectIcon,
  }));
}

function buildShelfListItems(
  input: ThreadListShelfListInput,
  threadItems: ReadonlyArray<ThreadListThreadRow>,
): ThreadListRowItem[] {
  const {
    pinnedCount,
    activeCount,
    workingCount,
    workingShelfHeaderIndex,
    snoozedCount,
    snoozedShelfHeaderIndex,
    doneCount,
    doneShelfHeaderIndex,
    hiddenDoneCount,
  } = input;
  const snoozedEnd = doneShelfHeaderIndex ?? threadItems.length;
  const workingEnd = snoozedShelfHeaderIndex ?? snoozedEnd;
  const activeEnd = workingShelfHeaderIndex ?? workingEnd;
  const pinnedEnd = input.pinnedRowCount;
  const shelfDisabled = input.shelfPreferencesLoading === true;
  const result: ThreadListRowItem[] = [];
  const appendSection = (shelf: ThreadListShelf, start: number, end: number) => {
    let cursor = start;
    for (const { index, heading } of input.groupHeadings) {
      if (heading.section !== shelf) continue;
      while (cursor < index) result.push(threadItems[cursor++]!);
      result.push({
        type: "list-group",
        key: `list-${heading.key}`,
        heading,
        sharedWakeLabelText:
          heading.sharedWakeAt !== null && input.snoozeLabelNow !== undefined
            ? snoozeWakeLabel(
                heading.sharedWakeAt,
                { now: input.snoozeLabelNow },
                input.resolve ?? mSource,
              )
            : undefined,
        snoozePresetMinute: heading.section === "snoozed" ? undefined : input.snoozeLabelNow,
      });
    }
    while (cursor < end) result.push(threadItems[cursor++]!);
  };
  if (pinnedCount > 0) {
    result.push({
      type: "list-pinned-shelf",
      key: "list-pinned-shelf", // gitleaks:allow -- static list item identity
      count: pinnedCount,
      expanded: input.pinnedShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    appendSection("pinned", 0, pinnedEnd);
  }
  if (input.inboxGroups !== null) {
    let index = input.inboxGroupsIndex;
    if (pinnedCount > 0 && input.listedActiveCount + input.pendingTasks.length > 0) {
      result.push({ type: "list-divider", key: "list-divider" });
    }
    appendSection("active", pinnedEnd, index);
    for (const group of input.inboxGroups) {
      result.push({
        type: "list-group-header",
        key: `list-group:${group.key}`,
        groupKey: group.key,
        label: group.label,
        projectKey: group.projectKey,
        environmentId: group.environmentId,
        count: group.count,
        attention: group.attention,
        expanded: !group.collapsed,
        disabled: shelfDisabled,
      });
      const showProjectIcon = group.projectKey === null;
      result.push(
        ...pendingRows(group.pendingTasks, { expanded: !group.collapsed, showProjectIcon }),
      );
      for (const row of threadItems.slice(index, index + group.rowCount)) {
        result.push(showProjectIcon ? row : { ...row, showProjectIcon });
      }
      index += group.rowCount;
    }
  } else if (input.listedActiveCount + input.pendingTasks.length > 0) {
    const expanded = input.activeShelfExpanded !== false;
    result.push({
      type: "list-active-header",
      key: "list-active-header",
      count: activeCount + input.pendingTasks.length,
      expanded,
      disabled: shelfDisabled,
    });
    result.push(...pendingRows(input.pendingTasks, { expanded, showProjectIcon: true }));
    appendSection("active", pinnedEnd, activeEnd);
  }
  if (workingShelfHeaderIndex !== null && workingCount > 0) {
    result.push({
      type: "list-working-shelf",
      key: "list-working-shelf",
      count: workingCount,
      expanded: input.workingShelfExpanded === true,
      disabled: shelfDisabled,
    });
    appendSection("working", workingShelfHeaderIndex, workingEnd);
  }
  if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
    result.push({
      type: "list-snoozed-shelf",
      key: "list-snoozed-shelf",
      count: snoozedCount,
      expanded: input.snoozedShelfExpanded === true,
      disabled: shelfDisabled,
    });
    appendSection("snoozed", snoozedShelfHeaderIndex, snoozedEnd);
  }
  if (doneShelfHeaderIndex !== null && doneCount > 0) {
    result.push({
      type: "list-done-shelf",
      key: "list-done-shelf",
      count: doneCount,
      expanded: input.doneShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    appendSection("done", doneShelfHeaderIndex, threadItems.length);
    if (input.doneShelfExpanded !== false && hiddenDoneCount > 0) {
      result.push({
        type: "list-show-more",
        key: "list-show-more",
        hiddenCount: hiddenDoneCount,
        ...(input.olderDoneState === undefined ? {} : { state: input.olderDoneState }),
      });
    }
  }
  return result;
}

const sortDoneThreadsReusingLast = createMemoizedDoneThreadSorter<EnvironmentThreadShell>();

/** Message matches by `threadSearchMatchKey`, best first; `leads` marks `leadFor`. */
export type ThreadListMessageMatches = ReadonlyMap<
  string,
  { readonly leads?: boolean; readonly messageCreatedAt?: string | null }
>;

const NO_MESSAGE_MATCHES: ThreadListMessageMatches = new Map();

interface ThreadListItemsInput {
  readonly grouping?: InboxGrouping | null;
  /** Unsent tasks in scope, which list in their groups. */
  readonly pendingTasks?: ReadonlyArray<PendingNewTask>;
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly messageMatches?: ThreadListMessageMatches;
  readonly newestFirst?: boolean;
  readonly projectTitleByKey?: ReadonlyMap<string, string>;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string>;
  /** Max done rows to render; the rest are counted, not built. */
  readonly doneLimit?: number;
  /** Whether the shelf may list a done row yet; older done rows load in pages. */
  readonly isListedDone?: (thread: EnvironmentThreadShell) => boolean;
  /** Done threads in scope that are not local (older done threads not loaded). */
  readonly unloadedDoneCount?: number;
  readonly now: string;
  /** Pins are expanded by default. The selected row stays visible when collapsed. */
  readonly pinnedShelfExpanded?: boolean;
  readonly activeShelfExpanded?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly snoozedShelfExpanded?: boolean;
  /** Group keys collapsed to their header. The selected row stays visible. */
  readonly collapsedGroups?: readonly string[];
  readonly toggledGroupKeys?: ReadonlySet<string> | undefined;
  /** Returns this device observed but the server does not stamp, such as an
      approval request mid-turn. */
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  /** Expands the done shelf into rows. Expanded is the default. */
  readonly doneShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  /** Thread keys (`environmentId:threadId`) with a message waiting in the
      outbox. Such a thread has work the user is waiting on, so it stays in
      the active block even when the server has done it. */
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly resolve?: MessageResolver;
}

/** A captain is always at work, and its row is where the user finds everything it runs. */
const runsInWorking = (
  thread: EnvironmentThreadShell,
  { isWorking = isThreadWorking }: Pick<ThreadListItemsInput, "isWorking">,
) => !thread.captain && isWorking(thread);

function resolveThreadListShelf(
  thread: EnvironmentThreadShell,
  input: Pick<ThreadListItemsInput, "now" | "isWorking" | "queuedThreadKeys">,
): ThreadListShelf {
  // Snooze outranks completion and pinning until the thread wakes.
  if (effectiveSnoozed(thread, { now: input.now })) return "snoozed";
  // The server stamps doneOverride for the tail.
  if (
    thread.doneOverride === "done" &&
    input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true
  ) {
    return "done";
  }
  if (thread.pinnedAt != null) return "pinned";
  return runsInWorking(thread, input) ? "working" : "active";
}

function threadListItem(
  thread: EnvironmentThreadShell,
  shelf: ThreadListShelf,
  now: string,
): ThreadListItem {
  const slim = shelf === "snoozed" || shelf === "done";
  return {
    thread,
    shelf,
    variant: slim ? "slim" : "card",
    snoozed: shelf === "snoozed",
    // A pinned group brings its unpinned members into Pinned.
    pinned: shelf === "pinned" && thread.pinnedAt != null,
    wokeAt: slim ? null : resolveThreadListWokeAt(thread, { now }),
    isLast: false,
  };
}

function withLastItem(items: ThreadListItem[]): ThreadListItem[] {
  const last = items.at(-1);
  if (last) items[items.length - 1] = { ...last, isLast: true };
  return items;
}

function soonestSnoozeWake(snoozed: ReadonlyArray<EnvironmentThreadShell>): string | null {
  let soonest: string | null = null;
  for (const thread of snoozed) {
    if (
      thread.snoozedUntil != null &&
      (soonest === null || parseTimestampMs(thread.snoozedUntil) < parseTimestampMs(soonest))
    ) {
      soonest = thread.snoozedUntil;
    }
  }
  return soonest;
}

export function buildThreadListItems(input: ThreadListItemsInput): ThreadListLayout {
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const listedThreads = input.threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      isListedThreadLineage(thread.lineage) &&
      (input.environmentId === null || thread.environmentId === input.environmentId) &&
      (projectKeys === null || projectKeys.has(`${thread.environmentId}:${thread.projectId}`)),
  );
  const query = foldSearchQuery(input.searchQuery);
  return query.length > 0
    ? buildThreadListSearchLayout(input, listedThreads, query)
    : buildThreadListShelfLayout(input, listedThreads);
}

/**
 * Whether a message match may lead the list (`nextShownOrder`'s `canLead`): not one for the
 * open thread, nor for a thread the list already shows for its title, links, project or environment.
 */
export function canLeadThreadList(input: {
  readonly match: EnvironmentThreadSearchMatch | undefined;
  readonly subject: ThreadSearchSubject | undefined;
  readonly openThreadKey: string | null;
  readonly query: string;
  readonly now: number;
}): boolean {
  const { match, subject } = input;
  return (
    match !== undefined &&
    subject !== undefined &&
    isMessageWordMatch(match.quality) &&
    scopedThreadKey(match.environmentId, match.threadId) !== input.openThreadKey &&
    scoreThreadSearch(foldSearchQuery(input.query), subject, input.now, { picks: false }) === null
  );
}

/**
 * Lists every match by rank across shelves, as the palette does, then threads
 * listed for their messages in the server's order. The one that leads goes above threads matched
 * only by project or environment name. Each row keeps its shelf's look.
 */
function buildThreadListSearchLayout(
  input: ThreadListItemsInput,
  listedThreads: ReadonlyArray<EnvironmentThreadShell>,
  query: string,
): ThreadListSearchLayout {
  const nowMs = Date.parse(input.now);
  const searchableThreads = filterSearchableThreads(listedThreads);
  // The same matches as the command palette, typo fallback included. Only
  // listed threads are ranked: a hidden exact match must not turn typos off.
  const rankedMatches = rankSearchItems(
    searchableThreads,
    (thread, options) =>
      scoreThreadSearch(
        query,
        threadSearchSubject(
          thread,
          input.projectTitleByKey?.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
          input.environmentLabelById?.get(thread.environmentId) ?? null,
        ),
        nowMs,
        {
          ...options,
          picks: false,
        },
      ),
    input.newestFirst ? "input" : "ranked",
  );
  const rankedThreads = new Set(rankedMatches.map(({ item }) => item));
  const threadByKey = new Map(
    searchableThreads.map((thread) => [
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread,
    ]),
  );
  // Threads listed only because their messages match; only their rows show
  // the message and open at it.
  const contentOnlyThreadKeys = new Set<string>();
  const contentOnly: EnvironmentThreadShell[] = [];
  let lead: { readonly key: string; readonly thread: EnvironmentThreadShell } | undefined;
  for (const [key, { leads }] of input.messageMatches ?? NO_MESSAGE_MATCHES) {
    const thread = threadByKey.get(key);
    if (thread === undefined) continue;
    if (leads) lead = { key, thread };
    if (rankedThreads.has(thread)) continue;
    contentOnlyThreadKeys.add(key);
    contentOnly.push(thread);
  }
  let rows: ReadonlyArray<EnvironmentThreadShell> = [...rankedThreads, ...contentOnly];
  if (!input.newestFirst && lead !== undefined) {
    const byName = new Set(
      rankedMatches.flatMap(({ item, match }) => (match.contextOnly ? [item] : [])),
    );
    const led = insertLead(rows, lead.thread, (thread) => byName.has(thread));
    // A title one typo away lists the lead too. Moved up for its messages, it shows one.
    if (led !== rows) contentOnlyThreadKeys.add(lead.key);
    rows = led;
  }
  const results = rows.map((thread) => {
    const item = threadListItem(thread, resolveThreadListShelf(thread, input), input.now);
    if (!input.newestFirst) return item;
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const match = contentOnlyThreadKeys.has(key) ? input.messageMatches?.get(key) : undefined;
    return {
      ...item,
      searchTimestamp:
        match?.messageCreatedAt ?? resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
    };
  });
  return {
    kind: "search",
    items: withLastItem(
      input.newestFirst ? newestSearchResults(results, (item) => item.searchTimestamp) : results,
    ),
    nextSnoozeWakeAt: soonestSnoozeWake(
      results.flatMap(({ thread, shelf }) => (shelf === "snoozed" ? [thread] : [])),
    ),
    contentOnlyThreadKeys,
  };
}

/** The groups with a thread that needs the user or an unsent task, and the rows each lists. */
function groupNeedsYou(
  input: Pick<ThreadListItemsInput, "pendingTasks" | "collapsedGroups" | "resolve"> & {
    readonly grouping: InboxGrouping;
    readonly active: ReadonlyArray<EnvironmentThreadShell>;
    readonly isSelected: (thread: EnvironmentThreadShell) => boolean;
  },
) {
  const collapsedKeys = new Set(input.collapsedGroups);
  return groupInboxThreads(
    [
      ...(input.pendingTasks ?? []).map((task) => ({
        task,
        id: ThreadId.make(task.key),
        environmentId: task.environmentId,
        projectId: task.projectId,
        createdAt: task.createdAt,
        reopenedAt: null,
        latestUserMessageAt: null,
        latestRun: null,
      })),
      ...input.active,
    ],
    input.grouping,
    input.resolve ?? mSource,
  ).map(({ threads: rows, ...group }) => {
    const threads = captainsFirst(rows.flatMap((row) => ("task" in row ? [] : [row])));
    const collapsed = collapsedKeys.has(group.key);
    return {
      ...group,
      count: rows.length,
      collapsed,
      pendingTasks: rows.flatMap((row) => ("task" in row ? [row.task] : [])),
      threads: collapsed ? threads.filter(input.isSelected) : threads,
      attention: collapsed
        ? threadsAttention(threads.filter((thread) => !input.isSelected(thread)))
        : [],
    };
  });
}

function buildThreadListShelfLayout(
  input: ThreadListItemsInput,
  listedThreads: ReadonlyArray<EnvironmentThreadShell>,
): ThreadListShelfLayout {
  const now = input.now;
  const shelves: Record<ThreadListShelf, EnvironmentThreadShell[]> = {
    pinned: [],
    active: [],
    working: [],
    snoozed: [],
    done: [],
  };
  for (const thread of listedThreads) {
    const shelf = resolveThreadListShelf(thread, input);
    shelves[shelf === "working" ? "active" : shelf].push(thread);
  }
  const { pinned, active, working, snoozed, done } = shelves;
  const grouping = input.grouping ?? null;
  const isWorking = input.isWorking ?? isThreadWorking;
  placePinnedGroups(pinned, active);
  placeWorkingThreads(active, working, (thread) => runsInWorking(thread, input));
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListOrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );

  // The inbox orders by when each thread came back to the user, not the saved
  // arrangement.
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const isSelected = (thread: EnvironmentThreadShell) =>
    `${thread.environmentId}:${thread.id}` === selectedThreadKey;
  const groups =
    grouping === null
      ? null
      : groupNeedsYou({
          ...input,
          grouping,
          active: active.filter((thread) => !thread.group),
          isSelected,
        });
  const returnedInbox = captainsFirst(
    adjacentGroupMembers(
      sortInboxThreadsByReturn(active, input.inboxReturnAt, listedThreads),
      true,
    ),
  );
  const orderedWorking = adjacentGroupMembers(sortWorkingThreadsBySend(working), true);
  const orderedSnoozed = adjacentGroupMembers(sortSnoozedThreads(snoozed), true);
  const orderedDone = sortDoneThreadsReusingLast(done);
  const listedDone =
    input.isListedDone === undefined ? orderedDone : orderedDone.filter(input.isListedDone);
  const doneTotal = orderedDone.length + (input.unloadedDoneCount ?? 0);
  const doneLimit = input.doneLimit ?? Number.POSITIVE_INFINITY;
  const limitedDone = listedDone.length > doneLimit ? listedDone.slice(0, doneLimit) : listedDone;
  const selectedDone =
    selectedThreadKey === null || limitedDone.some(isSelected)
      ? undefined
      : orderedDone.find(isSelected);
  // The limit counts threads in done order; a group's shown members then list together.
  const pagedDone = adjacentGroupMembers(
    selectedDone === undefined ? limitedDone : [...limitedDone, selectedDone],
  );
  // A pending reorder can split a group, so its members are put back together.
  const orderedPinned = adjacentGroupMembers(
    applyPendingThreadOrder(sortSectionsReusingLast.pinned(pinned), "pinned", pending),
  );

  const items: ThreadListItem[] = [];
  const groupHeadings: ThreadListGroupHeadingPlacement[] = [];
  const groupIcons = threadGroupIcons(input.threads);
  const addRows = (
    shelf: ThreadListShelf,
    threads: ReadonlyArray<EnvironmentThreadShell>,
    expanded: boolean,
  ) => {
    if (!expanded) {
      for (const thread of threads) {
        if (isSelected(thread)) items.push(threadListItem(thread, shelf, now));
      }
      return;
    }
    const grouped = threadGroups(threads);
    const loaded =
      shelf === "done" && grouped.size > 0 && threads.length < orderedDone.length
        ? threadGroups(orderedDone)
        : null;
    for (const thread of threads) {
      const group = thread.group;
      if (!group) {
        items.push(threadListItem(thread, shelf, now));
        continue;
      }
      const members = grouped.get(group.id);
      if (!members) continue;
      grouped.delete(group.id);
      const { heading, selected } = resolveThreadGroupHeading({
        section: shelf,
        members,
        groupIcons,
        toggledGroupKeys: input.toggledGroupKeys,
        selectedThreadKey,
        loadedGroups: loaded,
      });
      groupHeadings.push({
        index: items.length,
        heading: {
          ...heading,
          key: `group:${shelf}:${group.id}`,
          environmentIds: [...new Set(members.map((member) => member.environmentId))].sort(),
          threadKeys: members.map((member) => `${member.environmentId}:${member.id}`),
        },
      });
      if (heading.collapsed && !selected) continue;
      const shown = heading.collapsed && selected ? [selected] : members;
      for (const member of shown) {
        items.push({
          ...threadListItem(member, shelf, now),
          grouped: true,
          groupEnd: member === shown.at(-1),
          groupActive: heading.active,
        });
      }
    }
  };
  addRows("pinned", orderedPinned, input.pinnedShelfExpanded !== false);
  const pinnedRowCount = items.length;
  addRows(
    "active",
    groups === null ? returnedInbox : returnedInbox.filter((thread) => thread.group),
    groups !== null || input.activeShelfExpanded !== false,
  );
  const inboxGroupsIndex = items.length;
  if (groups !== null)
    addRows(
      "active",
      groups.flatMap((group) => group.threads),
      true,
    );
  const workingShelfHeaderIndex = orderedWorking.length > 0 ? items.length : null;
  addRows("working", orderedWorking, input.workingShelfExpanded === true);
  const snoozedShelfHeaderIndex = orderedSnoozed.length > 0 ? items.length : null;
  addRows("snoozed", orderedSnoozed, input.snoozedShelfExpanded === true);
  const doneShelfHeaderIndex = doneTotal > 0 ? items.length : null;
  addRows("done", pagedDone, input.doneShelfExpanded !== false);
  return {
    kind: "shelves",
    items: withLastItem(items),
    groupHeadings,
    pinnedRowCount,
    pinnedCount: pinned.length,
    activeCount: active.filter((thread) => countsInNeedsYou(thread, isWorking)).length,
    listedActiveCount: active.length,
    hiddenDoneCount: Math.max(0, doneTotal - pagedDone.length),
    listedDoneThreads: listedDone,
    workingCount: orderedWorking.length,
    workingShelfHeaderIndex,
    inboxGroups:
      groups?.map(({ threads, ...group }) => ({ ...group, rowCount: threads.length })) ?? null,
    inboxGroupsIndex,
    snoozedCount: orderedSnoozed.length,
    snoozedShelfHeaderIndex,
    doneCount: doneTotal,
    doneShelfHeaderIndex,
    nextSnoozeWakeAt: soonestSnoozeWake(snoozed),
    contentOnlyThreadKeys: new Set(),
  };
}
