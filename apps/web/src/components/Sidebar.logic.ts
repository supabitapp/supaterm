import type { EnvironmentId } from "@supaterm/contracts";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { backgroundWorkHoldsCompletion } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { threadPullRequestSearchTerms } from "@supaterm/shared/threadPullRequests";
import * as React from "react";
import { defaultAnimateLayoutChanges, type AnimateLayoutChanges } from "@dnd-kit/sortable";
import { threadKey as threadEntityKey } from "@supaterm/client-runtime/state/entities";
import { isShownUnderParent, movedThreadCopyKeys } from "@supaterm/client-runtime/state/threads";
import {
  type ContextMenuItem,
  isOrchestrationV2RunNotYetRunning,
  type ProjectId,
  type ResolvedKeybindingsConfig,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@supaterm/contracts";
import type { SidebarProjectSortOrder, SidebarThreadSortOrder } from "@supaterm/contracts/settings";
import {
  isThreadRowConnectionStatus,
  resolveThreadRowShownStatus,
  resolveThreadRowStatus,
  type ThreadRowConnectionStatus,
  type ThreadRowStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
  type ThreadSnoozeShell,
} from "@supaterm/client-runtime/state/thread-snooze";
import {
  activeOrderKeyAt,
  getThreadSortTimestamp,
  pinOrderKeyBetween,
  planPinnedReorder,
  sortThreads,
  toSortableTimestamp,
  type ThreadSortInput,
} from "@supaterm/client-runtime/state/thread-sort";
import { ALL_SIDEBAR_SCOPE, isInSidebarScope, type SidebarScope } from "../sidebarProjectGrouping";
import type { SidebarThreadSummary, Thread } from "../types";
import type { DraftId } from "../draftId";
import { normalizeSearchText } from "../lib/utils";
import { THREAD_STATUS_TEXT } from "@supaterm/client-runtime/state/thread-activity-announcement";
import { observeIntersection } from "../lib/observeIntersection";
import { deadlineAfter, deadlineStore, type ClockStore } from "@supaterm/client-runtime/clock";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { isElectron } from "../env";
import { shouldShowThreadJumpHintsForModifiers } from "../keybindings";
import { isTerminalFocused, subscribeToTerminalFocusChanges } from "../lib/terminalFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isModelPickerOpen, subscribeToModelPickerVisibility } from "../modelPickerVisibility";
import { shortcutModifierStore } from "../shortcutModifierState";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { msg } from "gt-react";
import { m, type MessageResolver } from "../i18n/messages";

export {
  formatWorkingDurationLabel,
  resolveThreadListDurationStartedAt as resolveSidebarV2DurationStartedAt,
  resolveThreadTotalWorkMs,
} from "@supaterm/client-runtime/state/thread-timing";

export function shouldNavigateAfterThreadPark(input: {
  readonly threadKey: string;
  readonly currentThreadKey: string | null;
  readonly action: "mark-done" | "snooze";
  readonly now: string;
  readonly thread: (ThreadSnoozeShell & Pick<SidebarThreadSummary, "doneOverride">) | null;
}): boolean {
  return (
    input.threadKey === input.currentThreadKey &&
    input.thread !== null &&
    (input.action === "mark-done"
      ? input.thread.doneOverride === "done"
      : effectiveSnoozed(input.thread, { now: input.now }))
  );
}

const THREAD_JUMP_HINT_SHOW_DELAY_MS = 200;

export function resolveSidebarRowAccessibility(input: {
  readonly title: string;
  readonly statusLabel: string | null;
  readonly projectDisplayName: string | null;
  readonly isActive: boolean;
}): { readonly label: string; readonly current: "page" | undefined } {
  return {
    label: [input.title, input.statusLabel, input.projectDisplayName].filter(Boolean).join(", "),
    current: input.isActive ? "page" : undefined,
  };
}

const SIDEBAR_ROW_SUBSCRIPTION_OVERSCAN_PX = 160;

export function useSidebarRowSubscriptionLease(isActive: boolean): {
  readonly leaseLiveStatus: boolean;
  readonly rowRef: (row: HTMLElement | null) => (() => void) | undefined;
} {
  const [isNearViewport, setIsNearViewport] = React.useState(isActive);
  if (isActive && !isNearViewport) setIsNearViewport(true);
  const canObserve = typeof IntersectionObserver !== "undefined";

  return {
    leaseLiveStatus: isActive || isNearViewport || !canObserve,
    rowRef: (row) => {
      if (row === null || isActive || !canObserve) return undefined;
      // The overscan has to apply to the sidebar's own scroller; a viewport-rooted
      // margin is still clipped by it.
      return observeIntersection(row, (entry) => setIsNearViewport(entry.isIntersecting), {
        root: row.closest('[data-slot="scroll-area-viewport"]'),
        rootMargin: `${SIDEBAR_ROW_SUBSCRIPTION_OVERSCAN_PX}px 0px`,
      });
    },
  };
}

const fileDragClears = new Set<(active: false) => void>();
function clearFileDrags() {
  const clears = [...fileDragClears];
  fileDragClears.clear();
  for (const clear of clears) clear(false);
}

/**
 * A file drag that ends outside every drop target (Escape, or a drop elsewhere)
 * sends no dragleave to the row it last entered, so the window's dragend clears it.
 */
export function setFileDragActive(setActive: (active: boolean) => void, active: boolean) {
  setActive(active);
  if (typeof window === "undefined") return;
  if (!active) {
    if (fileDragClears.delete(setActive) && fileDragClears.size === 0) {
      window.removeEventListener("dragend", clearFileDrags);
    }
    return;
  }
  if (fileDragClears.size === 0) window.addEventListener("dragend", clearFileDrags, { once: true });
  fileDragClears.add(setActive);
}

/**
 * A clock that advances exactly when a snooze wake time passes, so a woken
 * thread leaves the shelf on time without a per-second clock.
 */
export function useSnoozeWakeClock(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null | undefined }>,
): number {
  const [clockMs, setClockMs] = React.useState(() => Date.now());
  const wakeTimes: number[] = [];
  let nextWakeAt: number | null = null;
  for (const thread of threads) {
    const wakeAt = thread.snoozedUntil == null ? Number.NaN : Date.parse(thread.snoozedUntil);
    if (!(wakeAt > clockMs)) continue;
    wakeTimes.push(wakeAt);
    if (nextWakeAt === null || wakeAt < nextWakeAt) nextWakeAt = wakeAt;
  }
  const woke = useDeadlinePassed(nextWakeAt);
  // Advancing to the latest wake that has passed skips every wake that elapsed
  // meanwhile, e.g. across a laptop sleep. Stepping one wake at a time would
  // re-render once per elapsed wake and hit React's limit.
  if (woke && nextWakeAt !== null) {
    let nextClockMs = nextWakeAt;
    for (const wakeAt of wakeTimes) {
      if (wakeAt > nextClockMs && deadlineStore(wakeAt).getSnapshot()) nextClockMs = wakeAt;
    }
    setClockMs(nextClockMs);
    return nextClockMs;
  }
  return clockMs;
}

// Live status that says the cwd is not a repository means the checkout was removed. A worktree
// thread of a project with tracked folders may sit in a plain task folder, which never is one.
export function withoutRemovedCheckout<
  T extends { readonly branch: string | null; readonly worktreePath: string | null },
>(
  thread: T,
  gitStatus: { readonly isRepo?: boolean | undefined } | null,
  project: { readonly trackedFolders?: ReadonlyArray<unknown> | undefined } | null,
): T {
  if (gitStatus?.isRepo !== false) return thread;
  if (thread.worktreePath !== null && (project?.trackedFolders?.length ?? 0) > 0) return thread;
  return { ...thread, branch: null, worktreePath: null };
}

export function useRetainedValue<T>(key: string | null, value: T | null): T | null {
  const [retained, setRetained] = React.useState<{
    readonly key: string;
    readonly value: T;
  } | null>(null);
  if (key !== null && value !== null && (retained?.key !== key || retained.value !== value)) {
    setRetained({ key, value });
  }
  if (value !== null) return value;
  return key !== null && retained?.key === key ? retained.value : null;
}

// Sidebar.motion handles ordinary section changes. Sortable transforms own
// dragging; replaying their committed DOM order would animate the drop twice.
export const animateSidebarLayoutChanges: AnimateLayoutChanges = (args) =>
  args.isSorting ? defaultAnimateLayoutChanges(args) : false;

// Rows and section markers share one sortable list; the separators resolve the lifecycle action.
// Dropping into the snoozed shelf is unsupported because snoozing needs a wake time, and Working
// follows live status, so its rows only drag out as chat context.

export type SidebarSection = "pinned" | "active" | "working" | "snoozed" | "done";

/** Resolve the shelf a visible thread belongs to. Snooze is temporary and
 * wins until its wake boundary; completion then wins over a stale pin. */
export function resolveSidebarThreadSection(input: {
  readonly snoozed: boolean;
  readonly done: boolean;
  readonly pinned: boolean;
}): SidebarSection {
  if (input.snoozed) return "snoozed";
  if (input.done) return "done";
  if (input.pinned) return "pinned";
  return "active";
}

const SIDEBAR_MARKER_PREFIX = "sidebar-marker-";

export type SidebarListMarker =
  | "pinned-header"
  | "drafts-block"
  | "active-placeholder"
  | "done-placeholder"
  | "pinned-divider"
  | "working-header"
  | "snoozed-header"
  | "done-header";

export function sidebarMarkerId(marker: SidebarListMarker): string {
  return `${SIDEBAR_MARKER_PREFIX}${marker}`;
}

export type SidebarListItem =
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly section: SidebarSection;
      /** The thread group this row lists under. */
      readonly threadGroup?: string;
      /** A member of a collapsed thread group. It keeps its place in the order and draws no row. */
      readonly hidden?: true;
    }
  | {
      /** A thread group's heading. Its members follow it. */
      readonly kind: "thread-group";
      readonly key: string;
      readonly section: SidebarSection;
      readonly threadGroup: string;
    }
  | {
      readonly kind: "group";
      readonly key: string;
      readonly label: string;
      readonly projectKey: string | null;
      readonly count: number;
      readonly collapsed: boolean;
    }
  | { readonly kind: "marker"; readonly marker: SidebarListMarker };

const SIDEBAR_GROUP_PREFIX = "sidebar-group:";

export function sidebarListItemId(item: SidebarListItem): string {
  if (item.kind === "marker") return sidebarMarkerId(item.marker);
  return item.kind === "group" ? `${SIDEBAR_GROUP_PREFIX}${item.key}` : item.key;
}

/** The row id of a thread group's heading in one section. */
export function threadGroupRowId(section: SidebarSection, groupId: string): string {
  return `thread-group:${section}:${groupId}`;
}

// Pinned, Active and Working cannot list one group apart, so they share its bare id and keep
// collapse state across pin and unpin. Snoozed and Done fold on their own, so a parked shelf
// never folds the group above the viewport.
export function threadGroupCollapseKey(section: SidebarSection, groupId: string): string {
  return section === "snoozed" || section === "done" ? threadGroupRowId(section, groupId) : groupId;
}

export function isSidebarGroupId(id: string): boolean {
  return id.startsWith(SIDEBAR_GROUP_PREFIX);
}

/** The section a slot belongs to, read off the markers around it: from
    the top down, everything before the pinned divider is pinned, then the
    inbox until the first shelf header, each shelf until the next header,
    then done. */
function sectionAtSidebarSlot(items: readonly SidebarListItem[], index: number): SidebarSection {
  let section: SidebarSection = "pinned";
  for (let i = 0; i < index && i < items.length; i += 1) {
    const item = items[i]!;
    if (item.kind !== "marker") continue;
    if (item.marker === "pinned-divider") section = "active";
    else if (item.marker === "working-header") section = "working";
    else if (item.marker === "snoozed-header") section = "snoozed";
    else if (item.marker === "done-header") section = "done";
  }
  return section;
}

/** Resolve the destination section and pointer order from an arrayMove across
 * the separators. Only the pinned order is kept on drop. The working and
 * snoozed shelves are never destinations. */
type SidebarDropTarget = {
  readonly section: "pinned" | "active" | "done";
  readonly pinnedOrder: readonly string[];
  readonly activeOrder: readonly string[];
  /** The headings and threads of the target section, in the order the drop gives them. */
  readonly rows: readonly string[];
  /** The thread group the dropped thread ends in. */
  readonly threadGroup: string | null;
  /**
   * The threads whose order keys bound the dropped rows. Set when the target section lists a
   * thread group: a group takes the place of its first member, so the rows next to the drop are
   * not always the bounds.
   */
  readonly bounds?: { readonly before: string | null; readonly after: string | null };
  /** The member that becomes first in the dragged thread's group once the thread moves. */
  readonly heir?: string;
  /** The members that list above the dropped thread in the group it ends in, in order. */
  readonly above?: readonly string[];
  /** The row keeps its place and its group, so the drop changes nothing. */
  readonly stays?: true;
};

const inThreadGroup = (item: SidebarListItem | undefined, group: string) =>
  item?.kind === "thread" && item.threadGroup === group;
const hiddenInThreadGroup = (item: SidebarListItem | undefined, group: string) =>
  item?.kind === "thread" && item.threadGroup === group && item.hidden === true;

/** The list as a drop over `overIndex` leaves it, with the slot the dragged rows take. */
function resolveSidebarDropSlot(
  items: readonly SidebarListItem[],
  activeIndex: number,
  overIndex: number,
) {
  const active = items[activeIndex];
  const over = items[overIndex];
  if (!active || !over || (active.kind !== "thread" && active.kind !== "thread-group")) {
    return null;
  }
  let end = activeIndex + 1;
  if (active.kind === "thread-group") {
    while (inThreadGroup(items[end], active.threadGroup)) end += 1;
  }
  const block = items.slice(activeIndex, end);
  const rest = [...items.slice(0, activeIndex), ...items.slice(end)];
  const down = overIndex > activeIndex;
  let at = down ? Math.max(activeIndex, overIndex - block.length + 1) : overIndex;
  const prior = rest[at - 1];
  if (active.kind === "thread-group") {
    const host =
      prior?.kind === "thread" || prior?.kind === "thread-group" ? prior.threadGroup : undefined;
    if (host !== undefined && inThreadGroup(rest[at], host)) {
      if (down) while (inThreadGroup(rest[at], host)) at += 1;
      else {
        while (inThreadGroup(rest[at - 1], host)) at -= 1;
        at -= 1;
      }
    }
  } else if (over.kind === "thread-group" && !down) {
    // A collapsed heading with no visible member has no row to drop between, so it takes the drop.
    let member = overIndex + 1;
    while (hiddenInThreadGroup(items[member], over.threadGroup)) member += 1;
    if (!inThreadGroup(items[member], over.threadGroup)) at += 1;
  } else if (down && over.kind === "thread" && over.threadGroup !== undefined) {
    // Below a collapsed group's visible row, the drop lands past the rows it hides.
    while (hiddenInThreadGroup(rest[at], over.threadGroup)) at += 1;
  }
  const moved = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  return { active, block, moved, at };
}

/** The list order a drag over `overId` previews. Null when the dragged row cannot move there. */
export function previewSidebarDropOrder(
  items: readonly SidebarListItem[],
  activeKey: string,
  overId: string,
): readonly SidebarListItem[] | null {
  return resolveSidebarDropTarget(items, activeKey, overId) === null
    ? null
    : (resolveSidebarDropSlot(
        items,
        items.findIndex((item) => sidebarListItemId(item) === activeKey),
        items.findIndex((item) => sidebarListItemId(item) === overId),
      )?.moved ?? null);
}

/**
 * Where a drag over `overId` puts the dragged row. A thread dropped under a thread group's
 * heading or between its members joins the group; dropped anywhere else in Pinned or Active, it
 * leaves its group. A heading moves with its members, within its section and never into another
 * group.
 */
export function resolveSidebarDropTarget(
  items: readonly SidebarListItem[],
  activeKey: string,
  overId: string,
): SidebarDropTarget | null {
  const activeIndex = items.findIndex((item) => sidebarListItemId(item) === activeKey);
  const overIndex = items.findIndex((item) => sidebarListItemId(item) === overId);
  const slot = resolveSidebarDropSlot(items, activeIndex, overIndex);
  if (slot === null) return null;
  const { active, block, moved, at } = slot;
  const section = sectionAtSidebarSlot(moved, at);
  if (section === "working" || section === "snoozed") return null;
  if (active.kind === "thread-group" && (section !== active.section || section === "done")) {
    return null;
  }
  const pinnedOrder: string[] = [];
  const activeOrder: string[] = [];
  const pinnedRows: string[] = [];
  const activeRows: string[] = [];
  let listsGroup = active.kind === "thread-group" || active.threadGroup !== undefined;
  let currentSection: SidebarSection = "pinned";
  for (const item of moved) {
    if (item.kind === "marker") {
      if (item.marker === "pinned-divider") currentSection = "active";
      else if (
        item.marker === "working-header" ||
        item.marker === "snoozed-header" ||
        item.marker === "done-header"
      )
        break;
      continue;
    }
    if (item.kind === "group") continue;
    (currentSection === "pinned" ? pinnedRows : activeRows).push(item.key);
    if (item.kind === "thread") {
      (currentSection === "pinned" ? pinnedOrder : activeOrder).push(item.key);
    } else if (currentSection === section) listsGroup = true;
  }
  const before = moved[at - 1];
  const after = moved[at + block.length];
  const own = active.threadGroup ?? null;
  const threadGroup =
    active.kind === "thread-group" || section === "done" || overIndex === activeIndex
      ? own
      : before?.kind === "thread-group"
        ? before.threadGroup
        : before?.kind === "thread" &&
            before.threadGroup !== undefined &&
            (inThreadGroup(after, before.threadGroup) || before.threadGroup === own)
          ? before.threadGroup
          : null;
  const loose = (item: SidebarListItem | undefined) =>
    item?.kind === "thread" && item.threadGroup === undefined;
  const below = moved
    .slice(at + block.length)
    .find((item, index, rest) =>
      item.kind === "marker"
        ? !item.marker.endsWith("-placeholder")
        : item.kind === "thread" ||
          (item.kind === "thread-group" && inThreadGroup(rest[index + 1], item.threadGroup)),
    );
  // Active lists groups before ungrouped threads, so a row cannot land on the other side of that line.
  const crosses =
    threadGroup === null
      ? below?.kind === "thread-group" || (below?.kind === "thread" && !loose(below))
      : loose(before);
  if (section === "active" && crosses) return null;
  // The first member of a row's unit: the row itself, or the first member of its group.
  const lead = (index: number, step: 1 | -1): string | null => {
    const item = moved[index];
    if (!item) return null;
    if (item.kind === "marker") {
      // The Pinned label and the placeholders sit inside a section, before its rows. A drop on
      // one still has the section's first row as its bound; without it the keys sort last.
      return item.marker === "pinned-header" || item.marker.endsWith("-placeholder")
        ? lead(index + step, step)
        : null;
    }
    if (item.kind === "group") return lead(index + step, step);
    if (section === "active" && loose(item) === (threadGroup !== null))
      return lead(index + step, step);
    if (item.kind === "thread" && item.threadGroup === undefined) return item.key;
    const group = item.threadGroup!;
    let first = index;
    while (inThreadGroup(moved[first - 1], group)) first -= 1;
    if (item.kind === "thread-group") first += 1;
    const member = moved[first];
    // A heading that lost its only member to this drag has no unit.
    return inThreadGroup(member, group) ? sidebarListItemId(member!) : lead(index + step, step);
  };
  const joins = active.kind === "thread" && threadGroup !== null;
  const next = items[activeIndex + 1];
  const heir =
    active.kind === "thread" &&
    active.threadGroup !== undefined &&
    items[activeIndex - 1]?.kind === "thread-group" &&
    inThreadGroup(next, active.threadGroup) &&
    !(threadGroup === active.threadGroup && before?.kind === "thread-group")
      ? sidebarListItemId(next!)
      : undefined;
  let top = at;
  if (joins && threadGroup !== null) while (inThreadGroup(moved[top - 1], threadGroup)) top -= 1;
  return {
    ...(heir === undefined ? {} : { heir }),
    ...(joins ? { above: moved.slice(top, at).map(sidebarListItemId) } : {}),
    ...(at === activeIndex && threadGroup === own ? { stays: true as const } : {}),
    section,
    pinnedOrder,
    activeOrder,
    rows: section === "pinned" ? pinnedRows : section === "active" ? activeRows : [],
    threadGroup,
    ...(listsGroup && section !== "done"
      ? {
          bounds: {
            before:
              joins && before?.kind === "thread" ? before.key : lead(at - (joins ? 2 : 1), -1),
            after: joins
              ? inThreadGroup(after, threadGroup)
                ? sidebarListItemId(after!)
                : null
              : lead(at + block.length, 1),
          },
        }
      : {}),
  };
}

type SidebarThreadDropPlan =
  | { readonly kind: "none" }
  | {
      readonly kind: "reorder-pinned";
      readonly order: readonly string[];
      readonly assignments: ReadonlyArray<{ readonly id: string; readonly orderKey: string }>;
    }
  | {
      readonly kind: "pin";
      readonly order: readonly string[];
      readonly orderKey: string | undefined;
      readonly extraAssignments: ReadonlyArray<{ readonly id: string; readonly orderKey: string }>;
    }
  /** Into the inbox. A null order is the time-ordered inbox, with no placement to write. */
  | {
      readonly kind: "move-active";
      readonly order: readonly string[] | null;
      readonly assignments: ReadonlyArray<{ readonly id: string; readonly orderKey: string }>;
      readonly unpin: boolean;
      readonly reopen: boolean;
      readonly unsnooze: boolean;
    }
  | { readonly kind: "mark-done" };

export type SidebarSweepAction = "mark-done" | "reopen" | "unsnooze";

export type SidebarDropVerb = "pin" | "unpin" | "mark-done" | "reopen" | "wake";

export function resolveSidebarDropVerb(
  from: SidebarSection,
  to: SidebarSection | null,
): SidebarDropVerb | null {
  if (to === null || to === from || to === "working" || to === "snoozed") return null;
  if (to === "pinned") return "pin";
  if (to === "done") return "mark-done";
  if (from === "pinned") return "unpin";
  if (from === "done") return "reopen";
  return "wake";
}

export function resolveSidebarSweepKeys(
  orderedKeys: readonly string[],
  originKey: string,
  targetKey: string,
  canApply: (key: string) => boolean,
): string[] {
  const origin = orderedKeys.indexOf(originKey);
  const target = orderedKeys.indexOf(targetKey);
  if (origin === -1 || target === -1) return [];
  return orderedKeys.slice(Math.min(origin, target), Math.max(origin, target) + 1).filter(canApply);
}

export function sidebarThreadKeyAtY(list: HTMLElement, y: number): string | null {
  const viewport = list.closest('[data-slot="scroll-area-viewport"]')?.getBoundingClientRect();
  const visibleY = viewport ? Math.min(Math.max(y, viewport.top), viewport.bottom - 1) : y;
  let key: string | null = null;
  for (const row of list.querySelectorAll<HTMLElement>("li[data-thread-item]")) {
    if (key !== null && row.getBoundingClientRect().top > visibleY) break;
    key = row.dataset.threadItem ?? null;
  }
  return key;
}

export function resolveSidebarReorderableThreadKeys(input: {
  readonly threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId" | "id">>;
  /** Threads the server holds; optimistic rows have nothing to write to yet. */
  readonly serverThreadKeys: ReadonlySet<string>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, unknown>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
}) {
  const connectedEnvironmentIds = new Set(input.connectedEnvironmentIds);
  const draggableThreadKeys = new Set<string>();
  for (const thread of input.threads) {
    // Config is cached for offline rendering, so its presence does not make a row writable.
    if (
      !connectedEnvironmentIds.has(thread.environmentId) ||
      !input.serverConfigs.has(thread.environmentId)
    ) {
      continue;
    }
    const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (input.serverThreadKeys.has(threadKey)) draggableThreadKeys.add(threadKey);
  }
  return { draggableThreadKeys };
}

/**
 * `count` new order keys, in order, for rows dropped between the `bounds` threads. Null when a
 * bounding thread has no stored key or the keys leave no room.
 */
function orderKeysWithin(
  bounds: NonNullable<SidebarDropTarget["bounds"]>,
  keysById: ReadonlyMap<string, string | null | undefined>,
  count: number,
  section: SidebarDropTarget["section"],
): string[] | null {
  const keyOf = (id: string | null) => (id === null ? null : (keysById.get(id) ?? undefined));
  const before = keyOf(bounds.before);
  // A keyless row sorts after every keyed row, so it bounds nothing from above.
  const after =
    bounds.after !== null && keysById.get(bounds.after) === null ? null : keyOf(bounds.after);
  if (before === undefined || after === undefined) return null;
  const taken = new Set(keysById.values());
  // Leave space above the first Active row for future returns.
  const topKey = section === "active" ? activeOrderKeyAt(Date.now()) : null;
  let lower =
    before === null && topKey !== null && (after === null || topKey < after) ? topKey : before;
  const keys: string[] = [];
  while (keys.length < count) {
    let key = pinOrderKeyBetween(lower, after);
    while (key !== null && taken.has(key)) key = pinOrderKeyBetween(key, after);
    if (key === null) return null;
    keys.push(key);
    lower = key;
  }
  return keys;
}

/**
 * The key writes that move a thread group to `target`. `members` are the group's threads that
 * hold a place in the section, in order. They take new keys in a row, so the group stays one
 * block.
 */
export function planSidebarGroupMove(input: {
  readonly members: readonly string[];
  readonly target: Pick<SidebarDropTarget, "section" | "bounds">;
  readonly keysById: ReadonlyMap<string, string | null | undefined>;
  readonly reorderableKeys: ReadonlySet<string>;
}): ReadonlyArray<{ readonly id: string; readonly orderKey: string }> | null {
  const { members, target } = input;
  if (!target.bounds || members.some((key) => !input.reorderableKeys.has(key))) return null;
  const keys = orderKeysWithin(target.bounds, input.keysById, members.length, target.section);
  return keys && keys.map((orderKey, index) => ({ id: members[index]!, orderKey }));
}

export function planSidebarThreadDrop(input: {
  readonly activeKey: string;
  readonly activeSection: SidebarSection;
  /** Snoozed threads can retain pinning and completion beneath the shelf. */
  readonly activePinned?: boolean;
  readonly activeDone?: boolean;
  readonly supportsMarkDone?: boolean;
  readonly target: Pick<
    SidebarDropTarget,
    "section" | "pinnedOrder" | "activeOrder" | "bounds" | "heir" | "above" | "stays"
  >;
  readonly pinnedOrder: readonly string[];
  readonly pinnedKeysById: ReadonlyMap<string, string | null | undefined>;
  readonly reorderableKeys: ReadonlySet<string>;
  readonly activeOrder: readonly string[];
  readonly activeKeysById: ReadonlyMap<string, string | null | undefined>;
  readonly activeTimeOrdered?: boolean;
}): SidebarThreadDropPlan {
  const {
    activeKey,
    activeSection,
    activePinned = activeSection === "pinned",
    activeDone = activeSection === "done",
    target,
    pinnedOrder,
    pinnedKeysById,
    reorderableKeys: writable,
    activeOrder,
    activeKeysById,
  } = input;
  // An unpinned member of a pinned group has a section other than its row's. Without this, a
  // drop back on its own place would pin it.
  if (activeSection === "working" || target.stays) return { kind: "none" };
  if (input.supportsMarkDone === false && (target.section === "done" || activeDone)) {
    return { kind: "none" };
  }
  // With an heir, a drop that keeps the thread order still writes keys: see `arrange`.
  const arrange = (
    order: readonly string[],
    keysById: ReadonlyMap<string, string | null | undefined>,
  ) => {
    if (!writable.has(activeKey)) return null;
    if (target.bounds) {
      // A group sits at its first member. The next member takes that key, so the group stays put.
      // In Pinned the next member can be unpinned: the key pins it, and the group stays pinned.
      const own = keysById.get(activeKey);
      const heir =
        target.heir !== undefined &&
        activeSection === target.section &&
        own != null &&
        (target.section === "pinned" || keysById.get(target.heir) != null)
          ? { id: target.heir, orderKey: own }
          : null;
      // An heir on an offline machine cannot take the key, so the group would move with the thread.
      if (heir && !writable.has(heir.id)) return null;
      if (heir && own != null && target.section === "pinned") {
        // Machines choose pin keys alone, so a row next to the group can hold the same key. Equal
        // keys order by thread identity, and the heir's differs. It takes a key on its own side.
        const at = order.indexOf(heir.id);
        const tied = (id: string) => id !== activeKey && id !== heir.id && keysById.get(id) === own;
        const above = order.slice(0, at).some(tied);
        const below = order.slice(at + 1).some(tied);
        if (above || below) {
          let lower: string | null = null;
          let upper: string | null = null;
          for (const key of keysById.values()) {
            if (key == null) continue;
            if (key < own && (lower === null || key > lower)) lower = key;
            if (key > own && (upper === null || key < upper)) upper = key;
          }
          // Tied rows on both sides leave no key that holds the place.
          const orderKey =
            above && below
              ? null
              : above
                ? pinOrderKeyBetween(own, upper)
                : pinOrderKeyBetween(lower, own);
          if (orderKey === null) return null;
          heir.orderKey = orderKey;
        }
      }
      const placed = heir ? new Map([...keysById, [heir.id, heir.orderKey]]) : keysById;
      // A pinned group lists its members with no key last, oldest first. Each one above the
      // drop takes a key, so the thread can list below it.
      const above = target.section === "pinned" ? target.above : undefined;
      const from = above?.findIndex((id) => placed.get(id) == null) ?? -1;
      const run = above && from !== -1 ? [...above.slice(from), activeKey] : [activeKey];
      const { before, after } = target.bounds;
      const open = from > 0 || (above && after !== null && placed.get(after) == null);
      const keys =
        from === 0 || run.some((id) => !writable.has(id))
          ? null
          : orderKeysWithin(
              {
                before: above && from > 0 ? above[from - 1]! : before,
                after: open ? null : after,
              },
              placed,
              run.length,
              target.section,
            );
      if (keys) {
        const moved = run.map((id, index) => ({ id, orderKey: keys[index]! }));
        return [moved.at(-1)!, ...(heir ? [heir] : []), ...moved.slice(0, -1)];
      }
      // With no key to write, a thread that changes section takes that section's default place.
      return activeSection === target.section ? null : [];
    }
    const assignments = planPinnedReorder({
      orderedIds: order.filter((key) => writable.has(key) || keysById.get(key) != null),
      keysById,
      movedId: activeKey,
      writableIds: writable,
      // Leave space above the first Active row for future returns.
      topKey: target.section === "active" ? activeOrderKeyAt(Date.now()) : null,
    });
    if (assignments.some(({ id }) => !writable.has(id))) return null;
    // Keyless pinned rows sort after keyed rows, so a row materialized after a frozen keyless row
    // cannot persist that position.
    const assignedIds = new Set(assignments.map(({ id }) => id));
    let hasFrozenKeylessBefore = false;
    for (const id of order) {
      if (hasFrozenKeylessBefore && assignedIds.has(id)) return null;
      hasFrozenKeylessBefore ||= !writable.has(id) && keysById.get(id) == null;
    }
    return assignments;
  };
  switch (target.section) {
    case "active": {
      if (input.activeTimeOrdered) {
        // Grouped by project, the inbox stays time-ordered: threads can enter it, not be
        // arranged inside it.
        return activeSection === "active"
          ? { kind: "none" }
          : {
              kind: "move-active",
              order: null,
              assignments: [],
              unpin: activePinned,
              reopen: activeDone,
              unsnooze: activeSection === "snoozed",
            };
      }
      const order = target.activeOrder;
      if (
        activeSection === "active" &&
        target.heir === undefined &&
        order.length === activeOrder.length &&
        order.every((key, index) => key === activeOrder[index])
      ) {
        return { kind: "none" };
      }
      const assignments = arrange(order, activeKeysById);
      if (assignments === null) return { kind: "none" };
      return {
        kind: "move-active",
        order,
        assignments,
        unpin: activePinned,
        reopen: activeDone,
        unsnooze: activeSection === "snoozed",
      };
    }
    case "done":
      return activeSection === "done" ? { kind: "none" } : { kind: "mark-done" };
    case "pinned": {
      const order = target.pinnedOrder;
      if (
        activeSection === "pinned" &&
        target.heir === undefined &&
        order.length === pinnedOrder.length &&
        order.every((key, index) => key === pinnedOrder[index])
      ) {
        return { kind: "none" };
      }
      const assignments = arrange(order, pinnedKeysById);
      if (assignments === null) return { kind: "none" };
      if (activeSection === "pinned") {
        return assignments.length === 0
          ? { kind: "none" }
          : { kind: "reorder-pinned", order, assignments };
      }
      return {
        kind: "pin",
        order,
        orderKey: assignments.find((assignment) => assignment.id === activeKey)?.orderKey,
        extraAssignments: activePinned
          ? assignments
          : assignments.filter((assignment) => assignment.id !== activeKey),
      };
    }
  }
}

export function applySidebarThreadDrop<
  T extends Pick<
    SidebarThreadSummary,
    | "pinnedAt"
    | "pinOrderKey"
    | "activeOrderKey"
    | "snoozedAt"
    | "snoozedUntil"
    | "doneAt"
    | "doneOverride"
    | "reopenedAt"
  >,
>(thread: T, section: "pinned" | "active" | "done", now: string, orderKey?: string): T {
  const wasDone = thread.doneOverride === "done";
  const awake = { ...thread, snoozedAt: null, snoozedUntil: null };
  if (section === "done") {
    return {
      ...awake,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      doneOverride: "done",
      doneAt: wasDone ? (thread.doneAt ?? now) : now,
      reopenedAt: null,
    };
  }
  const resumed = wasDone
    ? { ...awake, doneOverride: "active" as const, doneAt: null, reopenedAt: now }
    : awake;
  return {
    ...resumed,
    pinnedAt: section === "pinned" ? (thread.pinnedAt ?? now) : null,
    pinOrderKey: section === "pinned" ? (orderKey ?? thread.pinOrderKey) : null,
    ...(section === "active" && orderKey !== undefined ? { activeOrderKey: orderKey } : {}),
  };
}

type SidebarProject = {
  id: string;
  title: string;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
};

type ScopedSidebarProject = SidebarProject & {
  environmentId: string;
};

type ScopedSidebarThread = ThreadSortInput & {
  environmentId: string;
  projectId: string;
  archivedAt: string | null;
};

type LogicalSidebarProject = SidebarProject & {
  projectKey: string;
  memberProjectRefs: readonly {
    environmentId: string;
    projectId: string;
  }[];
};

type ThreadTraversalDirection = "previous" | "next";

/**
 * Whether lists leave a thread out because it shows under its parent. `delegatedUnderParent`
 * holds the tasks linked environments run for a listed thread, by thread key.
 */
function isSidebarHiddenThread(
  thread: Pick<SidebarThreadSummary, "environmentId" | "id" | "lineage">,
  delegatedUnderParent: ReadonlySet<string>,
): boolean {
  return isShownUnderParent(
    { environmentId: thread.environmentId, threadId: thread.id },
    thread.lineage,
    delegatedUnderParent,
  );
}

export function filterSidebarV2VisibleThreads<
  T extends Pick<SidebarThreadSummary, "archivedAt" | "environmentId" | "id" | "lineage"> & {
    projectId: string;
    handoff?: SidebarThreadSummary["handoff"];
  },
>(threads: readonly T[], scope: SidebarScope, delegatedUnderParent: ReadonlySet<string>): T[] {
  const listed = threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      !isSidebarHiddenThread(thread, delegatedUnderParent) &&
      isInSidebarScope(scope, thread.environmentId, thread.projectId),
  );
  const movedCopies = movedThreadCopyKeys(listed);
  return listed.filter(
    (thread) =>
      !movedCopies.has(
        threadEntityKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
  );
}

export function buildBulkTitleRegenerationContextMenuItem(input: {
  supportedCount: number;
  actionableCount: number;
}): ContextMenuItem<"regenerate-title"> | null {
  if (input.supportedCount === 0) return null;
  if (input.actionableCount === 0) {
    return {
      id: "regenerate-title",
      label: m(msg`Regenerating… (${{ count: input.supportedCount }})`),
      disabled: true,
    };
  }
  return {
    id: "regenerate-title",
    label: m(msg`Regenerate titles (${{ count: input.actionableCount }})`),
  };
}

export function buildBulkUnpinContextMenuItem(input: {
  pinnedCount: number;
}): ContextMenuItem<"unpin"> | null {
  if (input.pinnedCount === 0) return null;
  return { id: "unpin", label: m(msg`Unpin (${{ count: input.pinnedCount }})`) };
}

export interface ThreadStatusPill {
  label:
    | "Working"
    | "Connecting"
    | "Completed"
    | "Failed"
    | "Pending Approval"
    | "Awaiting Input"
    | "Waiting"
    | "Reconnecting"
    | "Offline";
  colorClass: string;
  dotClass: string;
  pulse: boolean;
}

type ThreadStatusInput = Pick<
  SidebarThreadSummary,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "latestRun"
  | "runtime"
  | "connectionPhase"
  | "remoteWorking"
  | "blockedOnThreadWait"
> & {
  lastVisitedAt?: string | null | undefined;
  pendingBackgroundTasks?: SidebarThreadSummary["pendingBackgroundTasks"];
};

// Read at event time: subscribing Sidebar to terminal or modifier state re-renders every row.
export function threadShortcutContext(routeThreadRef: ScopedThreadRef | null) {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen:
      routeThreadRef !== null &&
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        routeThreadRef,
      ).terminalOpen,
    previewFocus: isPreviewFocused(),
    previewOpen:
      selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, routeThreadRef) ===
      "preview",
    rightPanelOpen: isRightPanelOpen(routeThreadRef),
    modelPickerOpen: isModelPickerOpen(),
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

/** Whether the current modifier combination, including none, has been held unchanged for `delayMs`. */
function createModifierHoldStore(delayMs: number): ClockStore<boolean> {
  const listeners = new Set<() => void>();
  let held = false;
  let stopDeadline = () => {};
  let stopModifiers: (() => void) | null = null;

  const setHeld = (next: boolean) => {
    if (held === next) return;
    held = next;
    for (const listener of listeners) listener();
  };
  const onModifiersChange = () => {
    stopDeadline();
    const deadline = deadlineStore(deadlineAfter(delayMs));
    stopDeadline = deadline.subscribe(() => setHeld(true));
    // A deadline another subscriber already passed never notifies a late joiner.
    setHeld(deadline.getSnapshot());
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      if (stopModifiers === null) {
        stopModifiers = shortcutModifierStore.subscribe(onModifiersChange);
        onModifiersChange();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopModifiers?.();
        stopModifiers = null;
        stopDeadline();
        stopDeadline = () => {};
        held = false;
      };
    },
    getSnapshot: () => held,
  };
}

const threadJumpModifierHold = createModifierHoldStore(THREAD_JUMP_HINT_SHOW_DELAY_MS);

function subscribeToThreadJumpHintInputs(listener: () => void): () => void {
  const unsubscribeHold = threadJumpModifierHold.subscribe(listener);
  // The snapshot reads the modifiers; the hold stays silent when it is true across a change.
  const unsubscribeModifiers = shortcutModifierStore.subscribe(listener);
  const unsubscribeFocus = subscribeToTerminalFocusChanges(listener);
  const unsubscribeTerminals = useTerminalUiStateStore.subscribe(listener);
  const unsubscribeRightPanels = useRightPanelStore.subscribe(listener);
  const unsubscribeModelPicker = subscribeToModelPickerVisibility(listener);
  return () => {
    unsubscribeHold();
    unsubscribeModifiers();
    unsubscribeFocus();
    unsubscribeTerminals();
    unsubscribeRightPanels();
    unsubscribeModelPicker();
  };
}

/**
 * Thread jump hints appear once the jump modifier has been held for a moment,
 * so a quick shortcut never flashes them, and hide as soon as it is released.
 * The snapshot is the visibility itself, so a quick shortcut never re-renders the caller.
 */
export function useThreadJumpHintsVisible(
  keybindings: ResolvedKeybindingsConfig,
  routeThreadRef: ScopedThreadRef | null,
): boolean {
  return React.useSyncExternalStore(
    subscribeToThreadJumpHintInputs,
    () =>
      threadJumpModifierHold.getSnapshot() &&
      shouldShowThreadJumpHintsForModifiers(shortcutModifierStore.getSnapshot(), keybindings, {
        platform: navigator.platform,
        context: threadShortcutContext(routeThreadRef),
      }),
  );
}

export function hasUnseenCompletion(thread: ThreadStatusInput): boolean {
  if (!thread.latestRun?.completedAt) return false;
  if (thread.latestRun.status === "interrupted" || thread.latestRun.status === "cancelled") {
    return false;
  }
  const completedAt = Date.parse(thread.latestRun.completedAt);
  if (Number.isNaN(completedAt)) return false;
  if (!thread.lastVisitedAt) return false;

  const lastVisitedAt = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAt)) return true;
  return completedAt > lastVisitedAt;
}

// A double-click dispatches a second `click` with `detail === 2` before `dblclick`; it must not
// navigate, or double-click-to-rename would too. Keyboard activations have `detail === 0`.
export function isTrailingDoubleClick(detail: number): boolean {
  return detail > 1;
}

function nodeClosest(node: object | null, selector: string): unknown {
  if (node === null || !("closest" in node) || typeof node.closest !== "function") return null;
  return node.closest(selector);
}

export function isSidebarNestedLinkClick(target: EventTarget | null): boolean {
  if (target == null || typeof target !== "object") return false;
  if (nodeClosest(target, "a[href]") !== null) return true;
  const parent =
    "parentElement" in target &&
    target.parentElement !== null &&
    typeof target.parentElement === "object"
      ? target.parentElement
      : null;
  return nodeClosest(parent, "a[href]") !== null;
}

export type SidebarRow =
  | { readonly type: "thread"; readonly key: string }
  | { readonly type: "draft"; readonly key: string; readonly draftId: DraftId };

export const draftRowKey = (draftId: DraftId): string => `draft:${draftId}`;

const threadRow = (key: string): SidebarRow => ({ type: "thread", key });

/**
 * Jumps, traversal and Codex Micro's sidebar keys follow the rows as listed: draft rows sit
 * between the pinned threads and the rest.
 */
export function orderSidebarRows(input: {
  orderedThreadKeys: readonly string[];
  sectionByThreadKey: ReadonlyMap<string, string>;
  draftIds: readonly DraftId[];
}): SidebarRow[] {
  const firstUnpinned = input.orderedThreadKeys.findIndex(
    (key) => input.sectionByThreadKey.get(key) !== "pinned",
  );
  const draftIndex = firstUnpinned === -1 ? input.orderedThreadKeys.length : firstUnpinned;
  return [
    ...input.orderedThreadKeys.slice(0, draftIndex).map(threadRow),
    ...input.draftIds.map((draftId): SidebarRow => ({
      type: "draft",
      key: draftRowKey(draftId),
      draftId,
    })),
    ...input.orderedThreadKeys.slice(draftIndex).map(threadRow),
  ];
}

/**
 * A sidebar filtered to one project already says where the next thread belongs,
 * so New skips the picker there. A project grouped across environments keeps the
 * viewed thread's environment when that thread belongs to the group.
 */
export function resolveScopedNewThreadProjectRef<
  TRef extends { readonly environmentId: string; readonly projectId: string },
>(input: {
  shiftKey: boolean;
  scopedProjectGroups: readonly {
    readonly environmentId: string;
    readonly id: string;
    readonly memberProjectRefs: readonly TRef[];
  }[];
  viewed: { readonly environmentId: string; readonly projectId: string } | null | undefined;
}): TRef | null {
  const [group, ...otherGroups] = input.scopedProjectGroups;
  if (input.shiftKey || !group || otherGroups.length > 0) return null;
  const memberAt = (environmentId: string, projectId: string) =>
    group.memberProjectRefs.find(
      (ref) => ref.environmentId === environmentId && ref.projectId === projectId,
    );
  return (
    (input.viewed && memberAt(input.viewed.environmentId, input.viewed.projectId)) ??
    memberAt(group.environmentId, group.id) ??
    null
  );
}

export function orderItemsByPreferredIds<TItem, TId>(input: {
  items: readonly TItem[];
  preferredIds: readonly TId[];
  getId: (item: TItem) => TId;
}): TItem[] {
  const { getId, items, preferredIds } = input;
  if (preferredIds.length === 0) {
    return [...items];
  }

  const indexesById = new Map<TId, number[]>();
  for (const [index, item] of items.entries()) {
    const id = getId(item);
    const indexes = indexesById.get(id);
    if (indexes) {
      indexes.push(index);
    } else {
      indexesById.set(id, [index]);
    }
  }

  const emittedIndexes = new Set<number>();
  const ordered = preferredIds.flatMap((id) => {
    const index = indexesById.get(id)?.find((candidate) => !emittedIndexes.has(candidate));
    if (index === undefined) {
      return [];
    }
    emittedIndexes.add(index);
    return [items[index]!];
  });
  const remaining = items.filter((_, index) => !emittedIndexes.has(index));
  return [...ordered, ...remaining];
}

export function resolveAdjacentThreadId<T>(input: {
  threadIds: readonly T[];
  currentThreadId: T | null;
  direction: ThreadTraversalDirection;
}): T | null {
  const { currentThreadId, direction, threadIds } = input;

  if (threadIds.length === 0) {
    return null;
  }

  if (currentThreadId === null) {
    return direction === "previous" ? (threadIds.at(-1) ?? null) : (threadIds[0] ?? null);
  }

  const currentIndex = threadIds.indexOf(currentThreadId);
  if (currentIndex === -1) {
    return null;
  }

  if (direction === "previous") {
    return currentIndex > 0 ? (threadIds[currentIndex - 1] ?? null) : null;
  }

  return currentIndex < threadIds.length - 1 ? (threadIds[currentIndex + 1] ?? null) : null;
}

export type SidebarThreadStatus = ThreadRowStatus | "preparing";

export type ThreadGroupDot = "attention" | "failed" | "unread" | "working";

/** The dot a collapsed thread group shows for what its hidden threads are doing. */
export function resolveThreadGroupDot(
  threads: ReadonlyArray<Parameters<typeof resolveSidebarRowStatus>[0] & ThreadStatusInput>,
): ThreadGroupDot | null {
  let hasFailed = false;
  let hasUnread = false;
  let hasWorking = false;
  for (const thread of threads) {
    const status = resolveSidebarRowStatus(thread);
    if (status === "input" || status === "approval" || status === "limited") return "attention";
    if (status === "failed") hasFailed = true;
    else if (status === "ready" && hasUnseenCompletion(thread)) hasUnread = true;
    else if (status === "working" || status === "preparing" || status === "waiting") {
      hasWorking = true;
    }
  }
  return hasFailed ? "failed" : hasUnread ? "unread" : hasWorking ? "working" : null;
}

export function shouldRecedeSidebarThread(input: {
  status: SidebarThreadStatus;
  isUnread: boolean;
  isWoke: boolean;
  isActive: boolean;
  isSelected: boolean;
}): boolean {
  if (input.isActive || input.isSelected || input.status === "input") return false;
  if (input.status === "preparing" || input.status === "working" || input.status === "waiting") {
    return true;
  }
  if (input.status === "ready" || input.status === "approval") {
    return !input.isUnread && !input.isWoke;
  }
  return false;
}

/** The shared row status, with worktree setup told apart from other work on web. */
export function resolveSidebarThreadStatus(
  thread: Parameters<typeof resolveThreadRowStatus>[0],
): SidebarThreadStatus {
  const status = resolveThreadRowStatus(thread);
  return status === "working" && thread.runtime?.status === "preparing" ? "preparing" : status;
}

/** Sidebar row status: a failure the user has already opened settles to ready, like Done. */
export function resolveSidebarRowStatus(
  thread: Parameters<typeof resolveThreadRowShownStatus>[0],
): SidebarThreadStatus {
  const status = resolveThreadRowShownStatus(thread);
  return status === "working" && thread.runtime?.status === "preparing" ? "preparing" : status;
}

/** What the window title says the open thread is doing, in the words its announcer uses. */
export function resolveWindowTitleThreadStatus(
  thread: Parameters<typeof resolveThreadRowStatus>[0],
  resolve: MessageResolver = m,
): string | null {
  switch (resolveSidebarThreadStatus(thread)) {
    case "approval":
      return resolve(THREAD_STATUS_TEXT.approval);
    case "input":
      return resolve(THREAD_STATUS_TEXT.input);
    case "preparing":
    case "working":
      return resolve(THREAD_STATUS_TEXT.working);
    case "waiting":
      // Waiting on a child thread is still this turn, so it must not read as finished.
      return thread.runtime?.status === "running" ? resolve(THREAD_STATUS_TEXT.working) : null;
    default:
      return null;
  }
}

export type SidebarV2TopStatusKind =
  | ThreadRowConnectionStatus
  | "approval"
  | "ready"
  | "failed"
  | "limited"
  | "input"
  | "waiting"
  | "woke"
  | "working";

export function resolveSidebarV2TopStatus(input: {
  readonly status: SidebarThreadStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
}): SidebarV2TopStatusKind | null {
  if (isThreadRowConnectionStatus(input.status)) return input.status;
  if (input.status === "preparing" || input.status === "working") {
    return "working";
  }
  if (input.status === "waiting") {
    return "waiting";
  }
  if (input.status === "approval") {
    return "approval";
  }
  if (input.status === "input") {
    return "input";
  }
  if (input.status === "failed" || input.status === "limited") {
    return input.status;
  }
  if (input.isWoke) {
    return "woke";
  }
  return input.isUnread ? "ready" : null;
}

export function shouldShowSidebarV2Duration(status: SidebarThreadStatus): boolean {
  return status === "preparing" || status === "working" || status === "waiting";
}

export function firstValidTimestampMs(
  ...candidates: ReadonlyArray<string | null | undefined>
): number {
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

// The Working section folds and orders the inbox the same way on mobile.
export {
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";

export { pinOrderKeyBetween };
export { sortPinnedThreadsByOrderKey as sortPinnedThreadsForSidebar } from "@supaterm/client-runtime/state/thread-sort";

export function pullRequestMatchesSearchQuery(
  pullRequest: Parameters<typeof threadPullRequestSearchTerms>[0],
  query: string,
): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return false;
  const haystack = normalizeSearchText(threadPullRequestSearchTerms(pullRequest).join(" "));
  return normalizedQuery.split(" ").every((token) => haystack.includes(token));
}

export function resolveThreadStatusPill(input: {
  thread: ThreadStatusInput;
}): ThreadStatusPill | null {
  const { thread } = input;
  const rowStatus = resolveThreadRowStatus(thread);

  if (rowStatus === "approval") {
    return {
      label: msg("Pending Approval"),
      colorClass: "text-amber-600 dark:text-amber-300/90",
      dotClass: "bg-amber-500 dark:bg-amber-300/90",
      pulse: false,
    };
  }

  if (rowStatus === "input") {
    return {
      label: msg("Awaiting Input"),
      colorClass: "text-indigo-600 dark:text-indigo-300/90",
      dotClass: "bg-indigo-500 dark:bg-indigo-300/90",
      pulse: false,
    };
  }

  if (isThreadRowConnectionStatus(rowStatus)) {
    return {
      label:
        rowStatus === "connecting"
          ? msg("Connecting")
          : rowStatus === "reconnecting"
            ? msg("Reconnecting")
            : msg("Offline"),
      colorClass: "text-sidebar-muted-foreground",
      dotClass: "bg-sidebar-muted-foreground",
      pulse: false,
    };
  }

  if (
    thread.remoteWorking ||
    (thread.runtime?.status === "running" && thread.blockedOnThreadWait !== true) ||
    thread.runtime?.status === "waiting"
  ) {
    return {
      label: msg("Working"),
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: true,
    };
  }

  if (isOrchestrationV2RunNotYetRunning(thread.runtime?.status)) {
    return {
      label: msg("Connecting"),
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: true,
    };
  }

  const waiting: ThreadStatusPill = {
    label: msg("Waiting"),
    colorClass: "text-sky-600 dark:text-sky-300/80",
    dotClass: "bg-sky-500 dark:bg-sky-300/80",
    pulse: false,
  };
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) return waiting;

  // A failed run goes to the inbox even while background work holds the thread.
  if (hasUnseenRunFailure(thread)) {
    return {
      label: msg("Failed"),
      colorClass: "text-red-600 dark:text-red-300/90",
      dotClass: "bg-red-500 dark:bg-red-300/90",
      pulse: false,
    };
  }

  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) return waiting;

  if (hasUnseenCompletion(thread)) {
    return {
      label: msg("Completed"),
      colorClass: "text-emerald-600 dark:text-emerald-300/90",
      dotClass: "bg-emerald-500 dark:bg-emerald-300/90",
      pulse: false,
    };
  }

  return null;
}

export function getFallbackThreadIdAfterDelete<
  T extends Pick<
    Thread,
    "id" | "projectId" | "createdAt" | "updatedAt" | "doneOverride" | "lineage"
  > &
    ThreadSortInput &
    ThreadSnoozeShell &
    Pick<Thread, "environmentId">,
>(input: {
  threads: readonly T[];
  deletedThreadId: T["id"];
  sortOrder: SidebarThreadSortOrder;
  now: string;
  deletedThreadIds?: ReadonlySet<T["id"]>;
  delegatedUnderParent: ReadonlySet<string>;
}): T["id"] | null {
  const { deletedThreadId, deletedThreadIds, sortOrder, now, threads, delegatedUnderParent } =
    input;
  const deletedThread = threads.find((thread) => thread.id === deletedThreadId);
  if (!deletedThread) {
    return null;
  }

  return (
    sortThreads(
      threads.filter(
        (thread) =>
          thread.projectId === deletedThread.projectId &&
          thread.id !== deletedThreadId &&
          !deletedThreadIds?.has(thread.id) &&
          thread.doneOverride !== "done" &&
          !effectiveSnoozed(thread, { now }) &&
          !isSidebarHiddenThread(thread, delegatedUnderParent),
      ),
      sortOrder,
    )[0]?.id ?? null
  );
}
function getProjectSortTimestamp(
  project: SidebarProject,
  projectThreads: readonly ThreadSortInput[],
  sortOrder: Exclude<SidebarProjectSortOrder, "manual">,
): number {
  if (projectThreads.length > 0) {
    return projectThreads.reduce(
      (latest, thread) => Math.max(latest, getThreadSortTimestamp(thread, sortOrder)),
      Number.NEGATIVE_INFINITY,
    );
  }

  if (sortOrder === "created_at") {
    return toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY;
  }
  return toSortableTimestamp(project.updatedAt ?? project.createdAt) ?? Number.NEGATIVE_INFINITY;
}

function sortProjectsByActivity<TProject extends SidebarProject>(
  projects: readonly TProject[],
  sortOrder: SidebarProjectSortOrder,
  getProjectThreads: (project: TProject) => readonly ThreadSortInput[],
  compareTies: (left: TProject, right: TProject) => number,
): TProject[] {
  if (sortOrder === "manual") {
    return [...projects];
  }

  // Each project's timestamp walks all of its threads, so compute it once
  // per project instead of once per comparison.
  return projects
    .map((project) => ({
      project,
      timestamp: getProjectSortTimestamp(project, getProjectThreads(project), sortOrder),
    }))
    .sort((left, right) => {
      const byTimestamp =
        right.timestamp === left.timestamp ? 0 : right.timestamp > left.timestamp ? 1 : -1;
      return byTimestamp || compareTies(left.project, right.project);
    })
    .map(({ project }) => project);
}

export function sortLogicalProjectsForSidebar<
  TProject extends LogicalSidebarProject,
  TThread extends ScopedSidebarThread,
>(
  projects: readonly TProject[],
  threads: readonly TThread[],
  sortOrder: SidebarProjectSortOrder,
): TProject[] {
  const groupKeyByProjectRef = new Map(
    projects.flatMap((project) =>
      project.memberProjectRefs.map(
        (projectRef) =>
          [`${projectRef.environmentId}\0${projectRef.projectId}`, project.projectKey] as const,
      ),
    ),
  );
  const threadsByProjectKey = new Map<string, TThread[]>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const projectKey = groupKeyByProjectRef.get(`${thread.environmentId}\0${thread.projectId}`);
    if (!projectKey) continue;
    const existing = threadsByProjectKey.get(projectKey);
    if (existing) {
      existing.push(thread);
    } else {
      threadsByProjectKey.set(projectKey, [thread]);
    }
  }

  return sortProjectsByActivity(
    projects,
    sortOrder,
    (project) => threadsByProjectKey.get(project.projectKey) ?? [],
    (left, right) =>
      left.title.localeCompare(right.title) || left.projectKey.localeCompare(right.projectKey),
  );
}

export function sortSidebarV2ProjectGroups<
  TProject extends LogicalSidebarProject,
  TThread extends ScopedSidebarThread &
    Pick<SidebarThreadSummary, "environmentId" | "id" | "lineage">,
>(
  projects: readonly TProject[],
  threads: readonly TThread[],
  sortOrder: SidebarProjectSortOrder,
  delegatedUnderParent: ReadonlySet<string>,
): TProject[] {
  return sortLogicalProjectsForSidebar(
    projects,
    filterSidebarV2VisibleThreads(threads, ALL_SIDEBAR_SCOPE, delegatedUnderParent),
    sortOrder,
  );
}

export function sortScopedProjectsForSidebar<
  TProject extends ScopedSidebarProject,
  TThread extends ScopedSidebarThread,
>(
  projects: readonly TProject[],
  threads: readonly TThread[],
  sortOrder: SidebarProjectSortOrder,
): TProject[] {
  const scopedKey = (environmentId: string, projectId: string) =>
    `${environmentId}\u0000${projectId}`;
  const threadsByProject = new Map<string, TThread[]>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) {
      continue;
    }
    const key = scopedKey(thread.environmentId, thread.projectId);
    const existing = threadsByProject.get(key) ?? [];
    existing.push(thread);
    threadsByProject.set(key, existing);
  }

  return sortProjectsByActivity(
    projects,
    sortOrder,
    (project) => threadsByProject.get(scopedKey(project.environmentId, project.id)) ?? [],
    (left, right) =>
      left.title.localeCompare(right.title) ||
      left.environmentId.localeCompare(right.environmentId) ||
      left.id.localeCompare(right.id),
  );
}

export interface ThreadGroupDestination {
  readonly projectRef: ScopedProjectRef;
  readonly projectLabel: string;
  /** The machine's name, when the destinations are on more than one machine. */
  readonly environmentLabel: string | null;
}

/**
 * Where "New thread in group" can start a thread: each project and machine that holds a member
 * of the group, in member order. `projectLabel` returns null where a thread cannot start: the
 * project is gone or archived, or its machine is offline, has Thread groups off, or does not
 * let this client start threads.
 */
export function threadGroupDestinations(input: {
  readonly members: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }>;
  readonly projectLabel: (projectRef: ScopedProjectRef) => string | null;
  readonly environmentLabel: (environmentId: EnvironmentId) => string | null;
}): ThreadGroupDestination[] {
  const seen = new Set<string>();
  const destinations: Array<Omit<ThreadGroupDestination, "environmentLabel">> = [];
  for (const { environmentId, projectId } of input.members) {
    const key = `${environmentId}:${projectId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const projectRef = { environmentId, projectId };
    const projectLabel = input.projectLabel(projectRef);
    if (projectLabel !== null) destinations.push({ projectRef, projectLabel });
  }
  const machines = new Set(destinations.map(({ projectRef }) => projectRef.environmentId));
  return destinations.map((destination) => ({
    ...destination,
    environmentLabel:
      machines.size > 1 ? input.environmentLabel(destination.projectRef.environmentId) : null,
  }));
}
