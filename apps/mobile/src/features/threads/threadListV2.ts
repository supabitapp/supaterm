import {
  collapseThreadGroups,
  groupInboxThreadsByProject,
  type ThreadGroupingProject,
} from "@supaterm/client-runtime/state/thread-grouping";
import {
  adjacentGroupMembers,
  threadGroups,
  threadGroupCollapsed,
  threadHasVisiblePullRequest,
  type ThreadGroupSection as ThreadListV2Shelf,
  placeInboxGroups,
  threadGroupDifferences,
  type GroupDifferences,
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
import { resolveThreadProviderStack } from "@supaterm/client-runtime/state/models";
import {
  filterSearchableThreads,
  threadSearchMatchKey,
  threadSearchSubject,
} from "@supaterm/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  rankSearchItems,
  scoreThreadSearch,
} from "@supaterm/shared/paletteSearch";
import {
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import { resolveThreadRowShownStatus } from "@supaterm/client-runtime/state/thread-row-status";
import {
  sortActiveThreadsByOrderKey,
  resolveDoneThreadTimestamp,
  resolveThreadActivityTimestamp,
  sortPinnedThreadsByOrderKey,
  sortDoneThreads,
} from "@supaterm/client-runtime/state/thread-sort";
import type { SidebarThreadGrouping, ThreadGroup } from "@supaterm/contracts";
import { isListedThreadLineage, type EnvironmentId, type ProjectId } from "@supaterm/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, plural, part as gtPart } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

import type { ThreadListProvider } from "../../state/thread-list-environments";

import { relativeTime } from "../../lib/time";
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

export function resolveThreadListV2ProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
  providers: ReadonlyArray<ThreadListProvider> | undefined,
): ReadonlyArray<ThreadListProvider> {
  if (providers === undefined) return [];
  const stack = resolveThreadProviderStack(thread).flatMap((instanceId) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    return provider === undefined ? [] : [provider];
  });
  const currentInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return stack.at(-1)?.instanceId === currentInstanceId ? stack : [];
}

export type ThreadListV2SwipeAction = "archive" | "mark-done" | "reopen" | "snooze" | "unsnooze";

export function resolveThreadListV2SnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, { ...presetOptions(settings), resolve });
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function resolveThreadListV2SnoozeMenuSelection(input: {
  readonly event: string;
  readonly displayedPresets: ReadonlyArray<SnoozePreset>;
  readonly now: Date;
  readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
}):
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

export function resolveThreadListV2SwipeActions(input: {
  readonly variant: "card" | "slim";
  readonly markDoneSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  readonly snoozed?: boolean;
}): {
  readonly primary: Exclude<ThreadListV2SwipeAction, "snooze">;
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

function submenuOrSingle(
  group: { readonly id: string; readonly title: string; readonly image: string },
  children: readonly MenuAction[],
): MenuAction[] {
  return children.length <= 1 ? [...children] : [{ ...group, subactions: [...children] }];
}

export function layoutThreadListV2RowMenuActions(
  input: {
    readonly direct: readonly MenuAction[];
    readonly secondary?: readonly MenuAction[];
    readonly organize?: readonly MenuAction[];
    readonly trailing?: readonly MenuAction[];
    readonly destructive?: readonly MenuAction[];
  },
  resolve: MessageResolver = m,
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

export function resolveThreadListV2SnoozeGateExpiryMs(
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
export function threadListV2LayoutTime(input: {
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
export const THREAD_LIST_V2_DONE_INITIAL_COUNT = 10;
export const THREAD_LIST_V2_DONE_PAGE_COUNT = 25;

export function threadHasUnseenCompletion(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  const status = thread.latestRun?.status;
  if (status === "interrupted" || status === "cancelled") return false;
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

export function resolveThreadListV2WokeAt(
  thread: EnvironmentThreadShell,
  options: { readonly now: string },
): string | null {
  if (thread.doneOverride === "done") return null;
  const wokeAt = threadWokeAt(thread, options);
  const wokeAtMs = Date.parse(wokeAt ?? "");
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs)
    ? wokeAt
    : null;
}

export function threadListV2ShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = m,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_V2_DONE_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_V2_DONE_PAGE_COUNT) }} more Done thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_V2_DONE_PAGE_COUNT) }} more Done threads`,
      },
    )}`,
  );
}

export function threadListV2RowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: "card" | "slim";
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasUnsentDraft: boolean;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = m,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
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

/** Canonical card section for arranging, independent of search or scope. */
export function getThreadListV2OrderedSection(input: {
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
    return (thread.pinnedAt != null) === (input.section === "pinned");
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads, undefined, visible);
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

export type ThreadGroupDot = "attention" | "failed" | "unread" | "working";

function threadGroupDot(threads: ReadonlyArray<EnvironmentThreadShell>): ThreadGroupDot | null {
  let hasFailed = false;
  let hasUnread = false;
  let hasWorking = false;
  for (const thread of threads) {
    const status = resolveThreadRowShownStatus(thread);
    if (status === "input" || status === "approval" || status === "limited") return "attention";
    if (status === "failed") hasFailed = true;
    else if (status === "ready" && threadHasUnseenCompletion(thread)) hasUnread = true;
    else if (status === "working" || status === "waiting") hasWorking = true;
  }
  return hasFailed ? "failed" : hasUnread ? "unread" : hasWorking ? "working" : null;
}

export interface ThreadListV2GroupHeading {
  readonly key: string;
  readonly group: ThreadGroup;
  readonly section: ThreadListV2Shelf;
  readonly count: number;
  readonly partial: boolean;
  readonly collapsed: boolean;
  readonly active: boolean;
  readonly dot: ThreadGroupDot | null;
  readonly pullRequestCount: number;
  readonly sharedWakeAt: string | null;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}

interface ThreadListV2GroupHeadingPlacement {
  readonly index: number;
  readonly heading: ThreadListV2GroupHeading;
}

function threadGroupHeadingsEqual(a: ThreadListV2GroupHeading, b: ThreadListV2GroupHeading) {
  return (
    a.key === b.key &&
    a.group.name === b.group.name &&
    a.count === b.count &&
    a.partial === b.partial &&
    a.collapsed === b.collapsed &&
    a.active === b.active &&
    a.dot === b.dot &&
    a.pullRequestCount === b.pullRequestCount &&
    a.sharedWakeAt === b.sharedWakeAt &&
    a.environmentIds.length === b.environmentIds.length &&
    a.environmentIds.every((id, index) => id === b.environmentIds[index])
  );
}

interface ThreadListV2GroupListItem {
  readonly type: "v2-group";
  readonly key: string;
  readonly heading: ThreadListV2GroupHeading;
  readonly sharedWakeLabelText: string | undefined;
}

export interface ThreadListV2Item {
  readonly outline?: GroupDifferences | undefined;
  readonly groupEnd?: boolean | undefined;
  readonly groupActive?: boolean | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
}

export interface ThreadListV2InboxGroup {
  readonly key: string;
  readonly label: string;
  readonly projectKey: string | null;
  /** Threads in the group, including rows hidden by collapse. */
  readonly count: number;
  readonly collapsed: boolean;
  /** Rows of `items` the group renders, starting where the previous group ended. */
  readonly rowCount: number;
}

interface ThreadListV2Shelves {
  readonly groupHeadings: readonly ThreadListV2GroupHeadingPlacement[];
  readonly pinnedRowCount: number;
  /** Done threads beyond the render limit (behind "Show more"). */
  readonly hiddenDoneCount: number;
  /** The done rows the shelf may list, before its visible limit. */
  readonly listedDoneThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Pinned threads in scope, including collapsed rows. */
  readonly pinnedCount: number;
  readonly activeCount: number;
  /** Working threads folded into the Working shelf. */
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  /** Headers for the inbox rows when grouping by project or update time. */
  readonly inboxGroups: readonly ThreadListV2InboxGroup[] | null;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  /** Total done threads in scope, including rows hidden by collapse/paging. */
  readonly doneCount: number;
  /** Index in `items` where the Done shelf header belongs. */
  readonly doneShelfHeaderIndex: number | null;
}

interface ThreadListV2Rows {
  readonly items: ThreadListV2Item[];
  /** Soonest wake time among snoozed threads, or null. Callers arm
      a timeout at this boundary so the list re-partitions the moment a
      snooze expires instead of on the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
}

type ThreadListV2ShelfLayout = ThreadListV2Rows &
  ThreadListV2Shelves & { readonly kind: "shelves" };

/** `items` are one ranked list of search matches; a search has no shelves. */
type ThreadListV2SearchLayout = ThreadListV2Rows & { readonly kind: "search" };

export type ThreadListV2Layout = ThreadListV2ShelfLayout | ThreadListV2SearchLayout;

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  readonly showProjectIcon: boolean;
  /**
   * Carried on the item so an outbox write (which never touches the thread
   * shell) reaches the row through recycled-list equality instead of leaving a
   * stale icon.
   */
  readonly hasQueuedMessages: boolean;
}

export interface ThreadListV2PendingListItem {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListV2PinnedShelfListItem {
  readonly type: "v2-pinned-shelf";
  readonly key: "v2-pinned-shelf"; // gitleaks:allow -- static list item identity
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2ActiveHeaderListItem {
  readonly type: "v2-active-header";
  readonly key: "v2-active-header";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2ShowMoreListItem {
  readonly type: "v2-show-more";
  readonly key: "v2-show-more";
  readonly hiddenCount: number;
  /** Older done threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
}

export interface ThreadListV2WorkingShelfListItem {
  readonly type: "v2-working-shelf";
  readonly key: "v2-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2SnoozedShelfListItem {
  readonly type: "v2-snoozed-shelf";
  readonly key: "v2-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
  /**
   * Carried on the item because a recycled cell ignores the render closure —
   * without it the header would stay visibly disabled (or enabled too early)
   * after the preference load lands.
   */
  readonly disabled: boolean;
}

export interface ThreadListV2DoneShelfListItem {
  readonly type: "v2-done-shelf";
  readonly key: "v2-done-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2GroupHeaderListItem {
  readonly type: "v2-group-header";
  readonly key: string;
  readonly groupKey: string;
  readonly label: string;
  readonly projectKey: string | null;
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export type ThreadListV2ListItem =
  | ThreadListV2GroupHeaderListItem
  | ThreadListV2GroupListItem
  | ThreadListV2ThreadListItem
  | ThreadListV2PendingListItem
  | ThreadListV2PinnedShelfListItem
  | ThreadListV2ActiveHeaderListItem
  | ThreadListV2WorkingShelfListItem
  | ThreadListV2SnoozedShelfListItem
  | ThreadListV2DoneShelfListItem
  | ThreadListV2ShowMoreListItem;

/**
 * Item objects are rebuilt on every minute tick and every partition run;
 * without this the lists would consider every mounted row changed and re-render
 * all of them (each carrying a swipeable + a PR subscription).
 */
export function threadListV2ListItemsAreEqual(
  previous: ThreadListV2ListItem,
  item: ThreadListV2ListItem,
): boolean {
  switch (item.type) {
    case "v2-group-header":
      return (
        previous.type === item.type &&
        previous.key === item.key &&
        previous.label === item.label &&
        previous.projectKey === item.projectKey &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "v2-thread":
      return (
        previous.type === "v2-thread" &&
        previous.key === item.key &&
        previous.item.thread === item.item.thread &&
        previous.item.outline === item.item.outline &&
        previous.item.groupEnd === item.item.groupEnd &&
        previous.item.groupActive === item.item.groupActive &&
        previous.item.variant === item.item.variant &&
        previous.item.snoozed === item.item.snoozed &&
        previous.item.pinned === item.item.pinned &&
        previous.item.wokeAt === item.item.wokeAt &&
        previous.snoozeWakeLabelText === item.snoozeWakeLabelText &&
        previous.timeLabel === item.timeLabel &&
        previous.snoozePresetMinute === item.snoozePresetMinute &&
        previous.showTrailingDivider === item.showTrailingDivider &&
        previous.showProjectIcon === item.showProjectIcon &&
        previous.hasQueuedMessages === item.hasQueuedMessages
      );
    case "v2-group":
      return (
        previous.type === "v2-group" &&
        previous.sharedWakeLabelText === item.sharedWakeLabelText &&
        threadGroupHeadingsEqual(previous.heading, item.heading)
      );
    case "v2-pending":
      return (
        previous.type === "v2-pending" &&
        previous.key === item.key &&
        previous.pendingTask === item.pendingTask &&
        previous.showPendingDivider === item.showPendingDivider &&
        previous.showTrailingDivider === item.showTrailingDivider
      );
    case "v2-active-header":
    case "v2-pinned-shelf":
    case "v2-working-shelf":
    case "v2-snoozed-shelf":
    case "v2-done-shelf":
      return (
        previous.type === item.type &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "v2-show-more":
      return (
        previous.type === item.type &&
        previous.hiddenCount === item.hiddenCount &&
        previous.state === item.state
      );
  }
}

/** The timestamp a row renders when it shows no status label: the done
    stamp on done slim rows, otherwise the latest activity. Blank for
    status-labelled cards and snoozed rows with a wake countdown — those
    never draw a time, so their minute tick must not invalidate the cell. */
function resolveThreadListV2ItemTimeLabel(
  item: ThreadListV2Item,
  showSnoozeWakeLabel: boolean,
  resolve: MessageResolver,
): string {
  const { thread, variant, snoozed } = item;
  if (showSnoozeWakeLabel) return "";
  if (
    variant === "card" &&
    (resolveThreadRowShownStatus(thread) !== "ready" ||
      item.wokeAt !== null ||
      threadHasUnseenCompletion(thread))
  )
    return "";
  const doneTimestamp = variant === "slim" && !snoozed ? resolveDoneThreadTimestamp(thread) : null;
  return relativeTime(
    doneTimestamp ?? resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
    undefined,
    resolve,
  );
}

interface ThreadListV2ListOptions {
  readonly items: ReadonlyArray<ThreadListV2Item>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly pinnedShelfExpanded?: boolean;
  readonly activeShelfExpanded?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly snoozedShelfExpanded?: boolean;
  readonly doneShelfExpanded?: boolean;
  readonly olderDoneState?: "loading" | "failed";
  readonly snoozeLabelNow?: string;
  readonly loadedEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly shelfPreferencesLoading?: boolean;
  readonly resolve?: MessageResolver;
}

type ThreadListV2ShelfListInput = ThreadListV2ListOptions &
  Omit<ThreadListV2Shelves, "listedDoneThreads"> & { readonly kind: "shelves" };

export function buildThreadListV2ListItems(
  input: ThreadListV2ShelfListInput | (ThreadListV2ListOptions & { readonly kind: "search" }),
): ThreadListV2ListItem[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const resolve = input.resolve ?? m;
  const sharedWakeGroups = new Set(
    input.kind === "shelves"
      ? input.groupHeadings.flatMap(({ heading }) =>
          heading.sharedWakeAt === null ? [] : [heading.group.id],
        )
      : [],
  );
  const threadItems = input.items.map((item): ThreadListV2ThreadListItem => {
    const snoozeWakeLabelText =
      !(item.thread.group && sharedWakeGroups.has(item.thread.group.id)) &&
      item.snoozed &&
      item.thread.snoozedUntil != null &&
      input.snoozeLabelNow !== undefined
        ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow }, resolve)
        : undefined;
    // The minute clock belongs on the item, not the list's extraData, so the
    // recycler's equality can confine the per-minute re-render to rows whose
    // snooze menu actually shows preset times.
    const snoozePresetMinute =
      !item.snoozed &&
      input.snoozeLabelNow !== undefined &&
      (input.loadedEnvironmentIds?.has(item.thread.environmentId) ?? true) &&
      canSnooze(item.thread, { now: input.snoozeLabelNow })
        ? input.snoozeLabelNow
        : undefined;
    return {
      type: "v2-thread",
      key: `v2-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: resolveThreadListV2ItemTimeLabel(item, snoozeWakeLabelText !== undefined, resolve),
      snoozePresetMinute,
      showTrailingDivider: false,
      showProjectIcon: true,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
    };
  });
  const draftItems: ThreadListV2PendingListItem[] = [];
  const queuedItems: ThreadListV2PendingListItem[] = [];
  for (const pendingTask of input.pendingTasks) {
    const sectionItems = pendingTask.kind === "draft" ? draftItems : queuedItems;
    sectionItems.push({
      type: "v2-pending",
      key: `v2-${pendingTask.key}`,
      pendingTask,
      showPendingDivider: input.kind === "shelves" && sectionItems.length === 0,
      showTrailingDivider: false,
    });
  }
  const pendingItems = [...draftItems, ...queuedItems];
  return withTrailingDividers(
    input.kind === "search"
      ? [...pendingItems, ...threadItems]
      : buildShelfListItems(input, threadItems, pendingItems),
  );
}

function buildShelfListItems(
  input: ThreadListV2ShelfListInput,
  threadItems: ReadonlyArray<ThreadListV2ThreadListItem>,
  pendingItems: ReadonlyArray<ThreadListV2PendingListItem>,
): ThreadListV2ListItem[] {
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
  const result: ThreadListV2ListItem[] = [];
  const appendSection = (section: ThreadListV2Shelf, start: number, end: number) => {
    let cursor = start;
    for (const { index, heading } of input.groupHeadings) {
      if (heading.section !== section) continue;
      while (cursor < index) result.push(threadItems[cursor++]!);
      result.push({
        type: "v2-group",
        key: `v2-${heading.key}`,
        heading,
        sharedWakeLabelText:
          heading.sharedWakeAt !== null && input.snoozeLabelNow !== undefined
            ? snoozeWakeLabel(
                heading.sharedWakeAt,
                { now: input.snoozeLabelNow },
                input.resolve ?? m,
              )
            : undefined,
      });
    }
    while (cursor < end) result.push(threadItems[cursor++]!);
  };
  if (pinnedCount > 0) {
    result.push({
      type: "v2-pinned-shelf",
      key: "v2-pinned-shelf", // gitleaks:allow -- static list item identity
      count: pinnedCount,
      expanded: input.pinnedShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    appendSection("pinned", 0, pinnedEnd);
  }
  result.push(...pendingItems);
  if (activeCount > 0) {
    result.push({
      type: "v2-active-header",
      key: "v2-active-header",
      count: activeCount,
      expanded: input.activeShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    if (input.inboxGroups === null) {
      appendSection("active", pinnedEnd, activeEnd);
    } else {
      let index = pinnedEnd;
      for (const group of input.inboxGroups) {
        result.push({
          type: "v2-group-header",
          key: `v2-group:${group.key}`,
          groupKey: group.key,
          label: group.label,
          projectKey: group.projectKey,
          count: group.count,
          expanded: !group.collapsed,
          disabled: shelfDisabled,
        });
        const rows = threadItems.slice(index, index + group.rowCount);
        result.push(
          ...(group.projectKey === null
            ? rows
            : rows.map((row) => ({ ...row, showProjectIcon: false }))),
        );
        index += group.rowCount;
      }
    }
  }
  if (workingShelfHeaderIndex !== null && workingCount > 0) {
    result.push({
      type: "v2-working-shelf",
      key: "v2-working-shelf",
      count: workingCount,
      expanded: input.workingShelfExpanded === true,
      disabled: shelfDisabled,
    });
    appendSection("working", workingShelfHeaderIndex, workingEnd);
  }
  if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
    result.push({
      type: "v2-snoozed-shelf",
      key: "v2-snoozed-shelf",
      count: snoozedCount,
      expanded: input.snoozedShelfExpanded === true,
      disabled: shelfDisabled,
    });
    appendSection("snoozed", snoozedShelfHeaderIndex, snoozedEnd);
  }
  if (doneShelfHeaderIndex !== null && doneCount > 0) {
    result.push({
      type: "v2-done-shelf",
      key: "v2-done-shelf",
      count: doneCount,
      expanded: input.doneShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    appendSection("done", doneShelfHeaderIndex, threadItems.length);
    if (input.doneShelfExpanded !== false && hiddenDoneCount > 0) {
      result.push({
        type: "v2-show-more",
        key: "v2-show-more",
        hiddenCount: hiddenDoneCount,
        ...(input.olderDoneState === undefined ? {} : { state: input.olderDoneState }),
      });
    }
  }
  return result;
}

function withTrailingDividers(result: ThreadListV2ListItem[]): ThreadListV2ListItem[] {
  return result.map((entry, index) => {
    if (entry.type !== "v2-thread" && entry.type !== "v2-pending") return entry;
    const next = result[index + 1];
    const showTrailingDivider =
      next?.type === "v2-thread" || (next?.type === "v2-pending" && !next.showPendingDivider);
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

let lastDoneInput: ReadonlyArray<EnvironmentThreadShell> = [];
let lastDoneOutput: ReadonlyArray<EnvironmentThreadShell> = [];

function sortDoneThreadsReusingLast(
  done: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  if (done.length === lastDoneInput.length) {
    let same = true;
    for (let index = 0; index < done.length; index += 1) {
      if (done[index] !== lastDoneInput[index]) {
        same = false;
        break;
      }
    }
    if (same) return lastDoneOutput;
  }
  lastDoneInput = done;
  lastDoneOutput = sortDoneThreads(done);
  return lastDoneOutput;
}

interface ThreadListV2ItemsInput {
  readonly grouping?: SidebarThreadGrouping;
  readonly groupingProjects?: readonly ThreadGroupingProject[];
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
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
  /** Group keys collapsed to their header. The selected row stays visible. */
  readonly collapsedGroups?: readonly string[];
  readonly toggledGroupKeys?: ReadonlySet<string> | undefined;
  /** Returns this device observed but the server does not stamp, such as an
      approval request mid-turn. */
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  readonly snoozedShelfExpanded?: boolean;
  /** Expands the done shelf into rows. Expanded is the default. */
  readonly doneShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  /** Thread keys (`environmentId:threadId`) with a message waiting in the
      outbox. Such a thread has work the user is waiting on, so it stays in
      the active block even when the server has done it. */
  readonly queuedThreadKeys?: ReadonlySet<string>;
}

function resolveThreadListV2Shelf(
  thread: EnvironmentThreadShell,
  input: Pick<ThreadListV2ItemsInput, "now" | "isWorking" | "queuedThreadKeys">,
): ThreadListV2Shelf {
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
  return (input.isWorking ?? isThreadWorking)(thread) ? "working" : "active";
}

function threadListV2Item(
  thread: EnvironmentThreadShell,
  shelf: ThreadListV2Shelf,
  now: string,
): ThreadListV2Item {
  const slim = shelf === "snoozed" || shelf === "done";
  return {
    thread,
    variant: slim ? "slim" : "card",
    snoozed: shelf === "snoozed",
    // A pinned group brings its unpinned members into Pinned.
    pinned: shelf === "pinned" && thread.pinnedAt != null,
    wokeAt: slim ? null : resolveThreadListV2WokeAt(thread, { now }),
    isLast: false,
  };
}

function withLastItem(items: ThreadListV2Item[]): ThreadListV2Item[] {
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

export function buildThreadListV2Items(input: ThreadListV2ItemsInput): ThreadListV2Layout {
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
    ? buildThreadListV2SearchLayout(input, listedThreads, query)
    : buildThreadListV2ShelfLayout(input, listedThreads);
}

/**
 * Lists every match by rank across shelves, as the palette does, then threads
 * listed for their messages in the server's order. Each row keeps its shelf's look.
 */
function buildThreadListV2SearchLayout(
  input: ThreadListV2ItemsInput,
  listedThreads: ReadonlyArray<EnvironmentThreadShell>,
  query: string,
): ThreadListV2SearchLayout {
  const nowMs = Date.parse(input.now);
  const searchableThreads = filterSearchableThreads(listedThreads);
  // The same matches as the command palette, typo fallback included. Only
  // listed threads are ranked: a hidden exact match must not turn typos off.
  const rankedMatches = rankSearchItems(searchableThreads, (thread, options) =>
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
  ).map(({ item }) => item);
  const rankedThreads = new Set(rankedMatches);
  // Threads listed only because their messages match; only their rows show
  // the message and open at it.
  const contentOnlyByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of searchableThreads) {
    if (rankedThreads.has(thread)) continue;
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    if (input.matchedThreadKeys?.has(key) === true) contentOnlyByKey.set(key, thread);
  }
  const contentOnly = [...(input.matchedThreadKeys ?? [])].flatMap((key) => {
    const thread = contentOnlyByKey.get(key);
    return thread ? [thread] : [];
  });
  const results = [...rankedMatches, ...contentOnly].map((thread) => ({
    thread,
    shelf: resolveThreadListV2Shelf(thread, input),
  }));
  return {
    kind: "search",
    items: withLastItem(
      results.map(({ thread, shelf }) => threadListV2Item(thread, shelf, input.now)),
    ),
    nextSnoozeWakeAt: soonestSnoozeWake(
      results.flatMap(({ thread, shelf }) => (shelf === "snoozed" ? [thread] : [])),
    ),
    contentOnlyThreadKeys: new Set(contentOnlyByKey.keys()),
  };
}

function buildThreadListV2ShelfLayout(
  input: ThreadListV2ItemsInput,
  listedThreads: ReadonlyArray<EnvironmentThreadShell>,
): ThreadListV2ShelfLayout {
  const now = input.now;
  const shelves: Record<ThreadListV2Shelf, EnvironmentThreadShell[]> = {
    pinned: [],
    active: [],
    working: [],
    snoozed: [],
    done: [],
  };
  for (const thread of listedThreads) shelves[resolveThreadListV2Shelf(thread, input)].push(thread);
  placeInboxGroups(shelves.pinned, shelves.active, shelves.working);
  const { pinned, active, working, snoozed, done } = shelves;
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListV2OrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );

  // The inbox orders by when each thread came back to the user, not the saved
  // arrangement.
  const grouping = input.grouping ?? "status";
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const isSelected = (thread: EnvironmentThreadShell) =>
    `${thread.environmentId}:${thread.id}` === selectedThreadKey;
  const groups =
    grouping === "status"
      ? null
      : collapseThreadGroups(
          groupInboxThreadsByProject(
            {
              threads: [...active, ...working],
              projects: input.groupingProjects ?? [],
            },
            m,
          ),
          new Set(input.collapsedGroups),
          isSelected,
        );
  const orderedInbox =
    groups === null
      ? adjacentGroupMembers(
          sortInboxThreadsByReturn(active, input.inboxReturnAt, listedThreads),
          true,
        )
      : groups.flatMap((group) => group.threads);
  const inboxCount = groups === null ? active.length : active.length + working.length;
  const orderedWorking =
    groups === null ? adjacentGroupMembers(sortWorkingThreadsBySend(working), true) : [];
  const orderedSnoozed = adjacentGroupMembers(
    [...snoozed].sort(
      (left, right) =>
        parseTimestampMs(left.snoozedUntil ?? "") - parseTimestampMs(right.snoozedUntil ?? ""),
    ),
    true,
  );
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
    applyPendingThreadOrder(sortPinnedThreadsByOrderKey(pinned), "pinned", pending),
  );

  const items: ThreadListV2Item[] = [];
  const groupHeadings: ThreadListV2GroupHeadingPlacement[] = [];
  const addRows = (
    shelf: ThreadListV2Shelf,
    threads: ReadonlyArray<EnvironmentThreadShell>,
    expanded: boolean,
  ) => {
    if (!expanded || (shelf === "active" && groups !== null)) {
      for (const thread of threads) {
        if (expanded || isSelected(thread)) items.push(threadListV2Item(thread, shelf, now));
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
        items.push(threadListV2Item(thread, shelf, now));
        continue;
      }
      const members = grouped.get(group.id);
      if (!members) continue;
      grouped.delete(group.id);
      const collapsed = threadGroupCollapsed(shelf, group.id, input.toggledGroupKeys);
      const selected = members.find(isSelected);
      const wake = members[0]!.snoozedUntil ?? null;
      groupHeadings.push({
        index: items.length,
        heading: {
          key: `group:${shelf}:${group.id}`,
          group,
          section: shelf,
          count: members.length,
          partial: (loaded?.get(group.id)?.length ?? 0) > members.length,
          collapsed,
          active: selected !== undefined,
          dot: collapsed ? threadGroupDot(members) : null,
          pullRequestCount: members.filter(threadHasVisiblePullRequest).length,
          sharedWakeAt:
            shelf === "snoozed" && members.every((member) => member.snoozedUntil === wake)
              ? wake
              : null,
          environmentIds: [...new Set(members.map((member) => member.environmentId))].sort(),
        },
      });
      if (collapsed && !selected) continue;
      const outline = threadGroupDifferences(members);
      const shown = collapsed && selected ? [selected] : members;
      for (const member of shown) {
        items.push({
          ...threadListV2Item(member, shelf, now),
          outline,
          groupEnd: member === shown.at(-1),
          groupActive: selected !== undefined,
        });
      }
    }
  };
  addRows("pinned", orderedPinned, input.pinnedShelfExpanded !== false);
  const pinnedRowCount = items.length;
  addRows("active", orderedInbox, input.activeShelfExpanded !== false);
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
    activeCount: inboxCount,
    hiddenDoneCount: Math.max(0, doneTotal - pagedDone.length),
    listedDoneThreads: listedDone,
    workingCount: orderedWorking.length,
    workingShelfHeaderIndex,
    inboxGroups:
      groups === null || input.activeShelfExpanded === false
        ? null
        : groups.map((group) => ({
            key: group.key,
            label: group.label,
            projectKey: group.projectKey,
            count: group.count,
            collapsed: group.collapsed,
            rowCount: group.threads.length,
          })),
    snoozedCount: orderedSnoozed.length,
    snoozedShelfHeaderIndex,
    doneCount: doneTotal,
    doneShelfHeaderIndex,
    nextSnoozeWakeAt: soonestSnoozeWake(snoozed),
    contentOnlyThreadKeys: new Set(),
  };
}
