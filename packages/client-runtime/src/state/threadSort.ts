import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { SidebarProjectSortOrder, SidebarThreadSortOrder } from "@supaterm/contracts/settings";
import {
  generateSpreadPinOrderKeys,
  LEADING_ORDER_TIER,
  pinOrderKeyBetween,
} from "@supaterm/shared/pinOrderKey";
import { scopedProjectKey } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";

export { generateSpreadPinOrderKeys, pinOrderKeyBetween } from "@supaterm/shared/pinOrderKey";

export interface ThreadSortInput {
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly latestUserMessageAt?: string | null;
  readonly latestUserAuthoredMessageAt?: string | null;
  readonly messages?: ReadonlyArray<{
    readonly createdAt: string;
    readonly role: string;
  }>;
}

export function toSortableTimestamp(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export type DoneThreadTimestampInput = Pick<
  EnvironmentThreadShell,
  "doneAt" | "latestUserMessageAt" | "latestRun" | "updatedAt"
>;

function maxTimestampMs(current: number, iso: string | null | undefined): number {
  if (iso == null) return current;
  const parsed = toSortableTimestamp(iso);
  return parsed !== null && parsed > current ? parsed : current;
}

function resolveThreadActivityTimestampMs(
  thread: Pick<EnvironmentThreadShell, "latestUserMessageAt" | "latestRun" | "updatedAt">,
): number {
  let latestMs = maxTimestampMs(Number.NEGATIVE_INFINITY, thread.latestUserMessageAt);
  const run = thread.latestRun;
  if (run != null) {
    latestMs = maxTimestampMs(latestMs, run.requestedAt);
    latestMs = maxTimestampMs(latestMs, run.startedAt);
    latestMs = maxTimestampMs(latestMs, run.completedAt);
  }
  if (latestMs !== Number.NEGATIVE_INFINITY) return latestMs;
  return toSortableTimestamp(thread.updatedAt) ?? 0;
}

/** The timestamp a done row sorts and labels by on every client: doneAt
    when stamped, otherwise the latest message or turn stamp, then updatedAt. */
export function resolveDoneThreadTimestamp(thread: DoneThreadTimestampInput): string | null {
  if (thread.doneAt != null && toSortableTimestamp(thread.doneAt) !== null) {
    return thread.doneAt;
  }
  return resolveThreadActivityTimestamp(thread);
}

export function resolveThreadActivityTimestamp(
  thread: Pick<EnvironmentThreadShell, "latestUserMessageAt" | "latestRun" | "updatedAt">,
): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const candidate of [
    thread.latestUserMessageAt,
    thread.latestRun?.requestedAt,
    thread.latestRun?.startedAt,
    thread.latestRun?.completedAt,
  ]) {
    const parsed = toSortableTimestamp(candidate ?? undefined);
    if (candidate != null && parsed !== null && parsed > latestMs) {
      latest = candidate;
      latestMs = parsed;
    }
  }
  if (latest !== null) return latest;
  return toSortableTimestamp(thread.updatedAt) === null ? null : thread.updatedAt;
}

/** Done rows are history, so they order by when the work ENDED, newest
    first, with an id tiebreak. Each key resolves once per sort, not once
    per comparison. Shared by web and mobile so both render the same order. */
export function sortDoneThreads<T extends DoneThreadTimestampInput & { readonly id: string }>(
  threads: readonly T[],
): T[] {
  const len = threads.length;
  if (len < 2) return [...threads];
  const decorated = new Array<{ readonly thread: T; readonly timestampMs: number }>(len);
  for (let i = 0; i < len; i += 1) {
    const thread = threads[i]!;
    let timestampMs: number;
    if (thread.doneAt != null) {
      const doneMs = toSortableTimestamp(thread.doneAt);
      timestampMs = doneMs !== null ? doneMs : resolveThreadActivityTimestampMs(thread);
    } else {
      timestampMs = resolveThreadActivityTimestampMs(thread);
    }
    decorated[i] = { thread, timestampMs };
  }
  decorated.sort(
    (left, right) =>
      right.timestampMs - left.timestampMs ||
      // Plain order, as the server pages ties (ids mix upper and lower case).
      (left.thread.id < right.thread.id ? -1 : left.thread.id > right.thread.id ? 1 : 0),
  );
  const result = new Array<T>(len);
  for (let i = 0; i < len; i += 1) {
    result[i] = decorated[i]!.thread;
  }
  return result;
}

function sameElements<T>(left: readonly T[], right: readonly T[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/** Reuses the last sorted array while the input (and context) hold the same objects in order. */
function reuseLastSort<T>(sort: (threads: readonly T[], context: readonly T[]) => readonly T[]) {
  let last: { input: readonly T[]; context: readonly T[]; output: readonly T[] } | undefined;
  return (threads: readonly T[], context: readonly T[] = threads): readonly T[] => {
    if (
      last !== undefined &&
      sameElements(threads, last.input) &&
      sameElements(context, last.context)
    ) {
      return last.output;
    }
    const output = sort(threads, context);
    last = { input: threads, context, output };
    return output;
  };
}

/** Reuses the last sorted done array when input elements are reference-identical. */
export function createMemoizedDoneThreadSorter<
  T extends DoneThreadTimestampInput & { readonly id: string },
>(): (done: readonly T[]) => readonly T[] {
  return reuseLastSort<T>((done) => sortDoneThreads(done));
}

/**
 * Section order and the list layout sort the same pinned and active threads on each shell
 * update; sharing these lets the second sort reuse the first while nothing in it changed.
 */
export function createMemoizedSectionThreadSorters<
  T extends Parameters<typeof sortPinnedThreadsByOrderKey>[0][number] & ActiveOrderRow,
>() {
  return {
    pinned: reuseLastSort<T>((threads) => sortPinnedThreadsByOrderKey(threads)),
    active: reuseLastSort<T>((threads, context) =>
      sortActiveThreadsByOrderKey(threads, undefined, context),
    ),
  };
}

// Indefinite snoozes share one wake time, so ties list the latest snooze first.
// Threads with no known snooze time keep input order after the dated ones.
export function sortSnoozedThreads<
  T extends {
    readonly snoozedUntil?: string | null | undefined;
    readonly snoozedAt?: string | null | undefined;
  },
>(threads: readonly T[]): T[] {
  if (threads.length < 2) return [...threads];
  return threads
    .map((thread) => ({
      thread,
      wake: Date.parse(thread.snoozedUntil ?? "") || 0,
      snoozed: Date.parse(thread.snoozedAt ?? "") || 0,
    }))
    .sort((left, right) => left.wake - right.wake || right.snoozed - left.snoozed)
    .map(({ thread }) => thread);
}

function getFirstSortableTimestamp(...values: Array<string | null | undefined>): number | null {
  for (const value of values) {
    const timestamp = toSortableTimestamp(value ?? undefined);
    if (timestamp !== null) {
      return timestamp;
    }
  }

  return null;
}

function getLatestUserMessageTimestamp(thread: ThreadSortInput): number {
  // Agents also post in the user role; only what the user wrote counts. A thread
  // the user never wrote in counts from its creation; older servers omit the field.
  if (thread.latestUserAuthoredMessageAt !== undefined) {
    return (
      getFirstSortableTimestamp(
        thread.latestUserAuthoredMessageAt,
        thread.createdAt,
        thread.updatedAt,
      ) ?? Number.NEGATIVE_INFINITY
    );
  }

  if (thread.latestUserMessageAt) {
    const latestUserMessageTimestamp = toSortableTimestamp(thread.latestUserMessageAt);
    if (latestUserMessageTimestamp !== null) {
      return latestUserMessageTimestamp;
    }
  }

  let latestUserMessageTimestamp: number | null = null;

  for (const message of thread.messages ?? []) {
    if (message.role !== "user") continue;
    const messageTimestamp = toSortableTimestamp(message.createdAt);
    if (messageTimestamp === null) continue;
    latestUserMessageTimestamp =
      latestUserMessageTimestamp === null
        ? messageTimestamp
        : Math.max(latestUserMessageTimestamp, messageTimestamp);
  }

  if (latestUserMessageTimestamp !== null) {
    return latestUserMessageTimestamp;
  }

  return getFirstSortableTimestamp(thread.updatedAt, thread.createdAt) ?? Number.NEGATIVE_INFINITY;
}

export function getThreadSortTimestamp(
  thread: ThreadSortInput,
  sortOrder: SidebarThreadSortOrder | Exclude<SidebarProjectSortOrder, "manual">,
): number {
  if (sortOrder === "created_at") {
    return (
      getFirstSortableTimestamp(thread.createdAt, thread.updatedAt) ?? Number.NEGATIVE_INFINITY
    );
  }
  return getLatestUserMessageTimestamp(thread);
}

/**
 * When each project's newest thread last heard from its user, by `scopedProjectKey`. Archived and
 * unloaded older threads do not count, so a missing project may still have some.
 */
export function projectLastActiveTimes(
  threads: ReadonlyArray<
    ThreadSortInput & ScopedProjectRef & { readonly archivedAt: string | null }
  >,
): ReadonlyMap<string, number> {
  const times = new Map<string, number>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const timestamp = getThreadSortTimestamp(thread, "updated_at");
    if (!Number.isFinite(timestamp)) continue;
    const key = scopedProjectKey(thread);
    times.set(key, Math.max(timestamp, times.get(key) ?? timestamp));
  }
  return times;
}

/** The newest of these checkouts' times, or null when none has one. */
export function lastActiveTime(
  times: ReadonlyMap<string, number>,
  refs: ReadonlyArray<ScopedProjectRef>,
): number | null {
  let latest: number | null = null;
  for (const ref of refs) {
    const time = times.get(scopedProjectKey(ref));
    if (time !== undefined && (latest === null || time > latest)) latest = time;
  }
  return latest;
}

/** Rows without a time stay last in both directions; ties keep their order. */
export function sortByLastActive<T extends { readonly lastActive: number | null }>(
  rows: ReadonlyArray<T>,
  direction: "ascending" | "descending",
): T[] {
  return [...rows].sort((left, right) => {
    if (left.lastActive === null || right.lastActive === null) {
      return Number(left.lastActive === null) - Number(right.lastActive === null);
    }
    return direction === "ascending"
      ? left.lastActive - right.lastActive
      : right.lastActive - left.lastActive;
  });
}

/**
 * Creation time, re-anchored to reopenedAt when the thread re-entered the active
 * list, so the list stays static between lifecycle transitions while an un-done
 * thread surfaces at the top. Malformed timestamps sink to 0.
 */
export function activeThreadAnchorTimestampMs(thread: {
  readonly createdAt: string;
  readonly reopenedAt?: string | null | undefined;
}): number {
  return Math.max(
    toSortableTimestamp(thread.createdAt) ?? 0,
    toSortableTimestamp(thread.reopenedAt ?? undefined) ?? 0,
  );
}

export function sortThreads<T extends { readonly id: string } & ThreadSortInput>(
  threads: readonly T[],
  sortOrder: SidebarThreadSortOrder,
): T[] {
  if (threads.length < 2) return [...threads];
  return threads
    .map((thread) => ({ thread, timestamp: getThreadSortTimestamp(thread, sortOrder) }))
    .sort(
      (left, right) =>
        right.timestamp - left.timestamp ||
        (left.thread.id < right.thread.id ? 1 : left.thread.id > right.thread.id ? -1 : 0),
    )
    .map(({ thread }) => thread);
}

export function getLatestThreadForProject<
  T extends {
    readonly id: string;
    readonly projectId: ProjectId;
    readonly archivedAt: string | null;
  } & ThreadSortInput,
>(threads: readonly T[], projectId: ProjectId, sortOrder: SidebarThreadSortOrder): T | null {
  let latest: T | null = null;
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  for (const thread of threads) {
    if (thread.projectId !== projectId || thread.archivedAt !== null) continue;
    const timestamp = getThreadSortTimestamp(thread, sortOrder);
    if (
      latest === null ||
      timestamp > latestTimestamp ||
      (timestamp === latestTimestamp && thread.id > latest.id)
    ) {
      latest = thread;
      latestTimestamp = timestamp;
    }
  }
  return latest;
}

export function planPinnedReorder(input: {
  readonly orderedIds: readonly string[];
  /** Include retained keys from hidden rows; only orderedIds receive writes. */
  readonly keysById: ReadonlyMap<string, string | null | undefined>;
  readonly movedId: string;
  readonly writableIds?: ReadonlySet<string>;
  readonly topKey?: string | null;
}): ReadonlyArray<{ readonly id: string; readonly orderKey: string }> {
  const { orderedIds, keysById, movedId, writableIds, topKey } = input;
  const visibleIds = new Set(orderedIds);
  const reservedKeys = new Set(
    [...keysById].flatMap(([id, key]) => (!visibleIds.has(id) && key != null ? [key] : [])),
  );
  const movedIndex = orderedIds.indexOf(movedId);
  if (movedIndex === -1) return [];
  const beforeId = movedIndex > 0 ? orderedIds[movedIndex - 1] : null;
  const afterId = movedIndex < orderedIds.length - 1 ? orderedIds[movedIndex + 1] : null;
  const beforeKey = beforeId != null ? (keysById.get(beforeId) ?? null) : null;
  const afterKey = afterId != null ? (keysById.get(afterId) ?? null) : null;
  const beforeUsable = beforeId === null || beforeKey != null;
  const afterUsable = afterId === null || afterKey != null;
  const between = (before: string | null, after: string | null) => {
    const lower = before === null && topKey && (after === null || topKey < after) ? topKey : before;
    let key = pinOrderKeyBetween(lower, after);
    while (key !== null && reservedKeys.has(key)) key = pinOrderKeyBetween(key, after);
    return key;
  };
  if (beforeUsable && afterUsable) {
    const key = between(beforeKey, afterKey);
    if (key !== null) return [{ id: movedId, orderKey: key }];
  }
  // Independent environments can give their pins the same key. Split just the smaller
  // writable side of that tie, so an unrelated offline row can't block the move.
  if (writableIds && beforeKey !== null && beforeKey === afterKey) {
    const at = (index: number) => keysById.get(orderedIds[index]!) ?? null;
    let left = movedIndex - 1;
    let right = movedIndex + 1;
    while (left > 0 && at(left - 1) === beforeKey) left--;
    while (right + 1 < orderedIds.length && at(right + 1) === beforeKey) right++;
    const sides = [
      { start: left, end: movedIndex },
      { start: movedIndex, end: right },
    ];
    if (right - movedIndex < movedIndex - left) sides.reverse();
    for (const { start, end } of sides) {
      let lower = start === 0 ? null : at(start - 1);
      const upper = end + 1 === orderedIds.length ? null : at(end + 1);
      const assignments = [];
      for (let i = start; i <= end; i++) {
        const id = orderedIds[i]!;
        if (!writableIds.has(id)) break;
        const orderKey = between(lower, upper);
        if (orderKey === null) break;
        assignments.push({ id, orderKey });
        lower = orderKey;
      }
      if (assignments.length === end - start + 1) return assignments;
    }
  }
  const keys = generateSpreadPinOrderKeys(orderedIds.length + reservedKeys.size)
    .filter((key) => !reservedKeys.has(key))
    .slice(0, orderedIds.length);
  return orderedIds.flatMap((id, index) => {
    const key = keys[index]!;
    return keysById.get(id) === key ? [] : [{ id, orderKey: key }];
  });
}

export function sortPinnedThreadsByOrderKey<
  T extends {
    readonly id: string;
    readonly createdAt: string;
    readonly pinOrderKey?: string | null | undefined;
    /** Thread ids are only unique within an environment, and the pinned
        block merges environments — the tiebreak needs both parts or two
        clients could render equal-key threads in stream-arrival order. */
    readonly environmentId?: string | undefined;
  } & GroupedOrderRow,
>(threads: readonly T[]): T[] {
  if (threads.length < 2) return [...threads];
  const memberKeys = groupMemberKeys(threads, threads, (thread) => thread.pinOrderKey ?? null);
  const keyOf = (thread: T) =>
    memberKeys.has(thread) ? memberKeys.get(thread)! : (thread.pinOrderKey ?? null);
  const keyed: T[] = [];
  const keyless: T[] = [];
  const keys = new Map<T, string>();
  for (const thread of threads) {
    const key = keyOf(thread);
    if (key === null) keyless.push(thread);
    else {
      keys.set(thread, key);
      keyed.push(thread);
    }
  }
  const identityTiebreak = (left: T, right: T) =>
    left.id.localeCompare(right.id) ||
    (left.environmentId ?? "").localeCompare(right.environmentId ?? "");
  keyed.sort((left, right) => {
    const leftKey = keys.get(left)!;
    const rightKey = keys.get(right)!;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : identityTiebreak(left, right);
  });
  const timestamps = new Map(
    keyless.map((thread) => [thread, toSortableTimestamp(thread.createdAt) ?? 0]),
  );
  // Newest first, but a group's keyless members list oldest first at its oldest member's place.
  const groupTimes = new Map<string, number>();
  for (const thread of keyless) {
    if (thread.group)
      groupTimes.set(
        thread.group.id,
        Math.min(groupTimes.get(thread.group.id) ?? Infinity, timestamps.get(thread)!),
      );
  }
  const placeOf = (thread: T) =>
    thread.group ? groupTimes.get(thread.group.id)! : timestamps.get(thread)!;
  keyless.sort(
    (left, right) =>
      placeOf(right) - placeOf(left) ||
      (left.group?.id ?? "").localeCompare(right.group?.id ?? "") ||
      timestamps.get(left)! - timestamps.get(right)! ||
      identityTiebreak(left, right),
  );
  return [...keyed, ...keyless];
}

interface GroupedOrderRow {
  readonly id: string;
  readonly environmentId?: string | undefined;
  readonly createdAt: string;
  readonly archivedAt?: string | null | undefined;
  readonly group?: { readonly id: string } | null | undefined;
}

/**
 * Keys that hold each group at its first member's place. A member without its own key lists below
 * members created before it and members moved before it was created, so a later move does not
 * drag it along. `context` adds members outside `threads`, so one that leaves does not move them.
 */
function groupMemberKeys<T extends GroupedOrderRow>(
  threads: readonly T[],
  context: readonly T[],
  /** `formedAt` is set for a group's first member: when its second member was created. */
  ownKey: (thread: T, formedAt?: number) => string | null,
  firstKey: (thread: T, formedAt: number) => string | null = ownKey,
  ownKeyAt: (thread: T) => number = () => -Infinity,
): Map<T, string | null> {
  const keys = new Map<T, string | null>();
  if (!threads.some((thread) => thread.group)) return keys;
  const rowKey = (thread: T) => `${thread.environmentId ?? ""}:${thread.id}`;
  // A listed copy wins over its context copy: it can carry an unsaved group change.
  const rows = new Map<string, T>();
  if (context !== threads) {
    for (const thread of context) {
      if (thread.group && thread.archivedAt == null) rows.set(rowKey(thread), thread);
    }
  }
  for (const thread of threads) rows.set(rowKey(thread), thread);
  const groups = new Map<string, T[]>();
  for (const thread of rows.values()) {
    if (!thread.group) continue;
    const members = groups.get(thread.group.id);
    if (members) members.push(thread);
    else groups.set(thread.group.id, [thread]);
  }
  const listed = new Set(threads);
  const createdAtMs = new Map<T, number>();
  for (const members of groups.values()) {
    let hasListed = false;
    for (const member of members) {
      if (listed.has(member)) {
        hasListed = true;
        break;
      }
    }
    if (!hasListed) continue;
    for (const member of members) {
      createdAtMs.set(member, toSortableTimestamp(member.createdAt) ?? 0);
    }
    if (members.length > 1) {
      members.sort(
        (left, right) =>
          (createdAtMs.get(left) ?? 0) - (createdAtMs.get(right) ?? 0) ||
          left.id.localeCompare(right.id) ||
          (left.environmentId ?? "").localeCompare(right.environmentId ?? ""),
      );
    }
    const first = members[0]!;
    const formedAt =
      members.length > 1 ? (createdAtMs.get(members[1]!) ?? 0) : Number.POSITIVE_INFINITY;
    const own: Array<{ readonly thread: T; readonly key: string; readonly at: number }> = [];
    const memberOwnKeys = new Array<string | null>(members.length);
    let firstHasOwn = false;
    for (let i = 0; i < members.length; i += 1) {
      const thread = members[i]!;
      const key = i === 0 ? ownKey(thread, formedAt) : ownKey(thread);
      memberOwnKeys[i] = key;
      if (key !== null) {
        if (i === 0) firstHasOwn = true;
        own.push({ thread, key, at: ownKeyAt(thread) });
      }
    }
    const firstPlace = firstHasOwn ? memberOwnKeys[0]! : firstKey(first, formedAt);
    let floor = firstPlace;
    if (firstHasOwn && floor !== null) {
      for (const row of own) {
        if (row.key < floor) floor = row.key;
      }
    }
    for (let i = 0; i < members.length; i += 1) {
      const thread = members[i]!;
      let key = i === 0 ? firstPlace : memberOwnKeys[i]!;
      // A first member with no place of its own lists like the rest: below the keyed members.
      if (key === null) {
        const threadCreatedAt = createdAtMs.get(thread) ?? 0;
        let base = floor;
        for (const row of own) {
          if (row.at < threadCreatedAt && (base === null || row.key > base)) {
            base = row.key;
          }
        }
        // "n" sorts the key just after `base`, with room on both sides for a later drop.
        key = floor = base === null ? null : `${base}n`;
      }
      if (listed.has(thread)) keys.set(thread, key);
    }
  }
  return keys;
}

const IMPLIED_KEY_WIDTH = 10;
const IMPLIED_KEY_MAX_MS = 26 ** IMPLIED_KEY_WIDTH - 1;

/**
 * Sort key for the Active section. A thread nobody arranged takes an implied key from its
 * anchor time, newest first, in a tier ahead of every arranged key. A move then only writes
 * the moved thread, even beside threads whose server is offline.
 */
export function activeThreadSortKey(thread: {
  readonly createdAt: string;
  readonly reopenedAt?: string | null | undefined;
  readonly activeOrderKey?: string | null | undefined;
}): string {
  if (thread.activeOrderKey != null) return thread.activeOrderKey;
  return activeOrderKeyAt(activeThreadAnchorTimestampMs(thread));
}

export function activeOrderKeyAt(timestamp: number): string {
  let value = IMPLIED_KEY_MAX_MS - Math.min(Math.max(timestamp, 0), IMPLIED_KEY_MAX_MS);
  const c9 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c8 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c7 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c6 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c5 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c4 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c3 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c2 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c1 = 97 + (value % 26);
  value = Math.floor(value / 26);
  const c0 = 97 + (value % 26);
  // A trailing "a" leaves no room to place a thread directly above this one.
  return `${LEADING_ORDER_TIER}${String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7, c8, c9)}n`;
}

type ActiveOrderRow = GroupedOrderRow & {
  readonly reopenedAt?: string | null | undefined;
  readonly activeOrderKey?: string | null | undefined;
  readonly activeOrderAt?: string | null | undefined;
};

/** How a shelf mode places Active threads. */
export interface ActiveOrder<T> {
  /** The sort key of an ungrouped thread. */
  readonly key: (thread: T) => string;
  /** The place a user gave this thread, or null when none still holds at `since`. */
  readonly arrangedKey: (thread: T, since: number) => string | null;
  /** When a group's first thread last returned, as seen when its group formed at `formedAt`. */
  readonly originAt?: (thread: T, formedAt: number) => number;
}

const ACTIVE_ORDER: ActiveOrder<ActiveOrderRow> = {
  key: activeThreadSortKey,
  arrangedKey: (thread) => thread.activeOrderKey ?? null,
};

/**
 * Sort keys for the Active section. A group sits at its first thread's place and does not follow
 * its members' runs, or move when a member joins. Drop and move planners read these keys so that
 * they match the listed order. `context` adds the visible threads of other sections, so a member
 * that settles or snoozes still holds the group's place.
 */
export function activeSortKeys<T extends ActiveOrderRow>(
  threads: readonly T[],
  order: ActiveOrder<T> = ACTIVE_ORDER,
  context: readonly T[] = threads,
): Map<T, string> {
  // A first thread's return before its group formed supersedes a move saved before that return.
  const placedAt = (thread: T, formedAt?: number) =>
    Math.max(
      activeThreadAnchorTimestampMs(thread),
      formedAt === undefined ? 0 : (order.originAt?.(thread, formedAt) ?? 0),
    );
  const arranged = (thread: T, formedAt?: number) =>
    order.arrangedKey(thread, placedAt(thread, formedAt));
  const memberKeys = groupMemberKeys(
    threads,
    context,
    arranged,
    (thread, formedAt) =>
      arranged(thread, formedAt) ?? activeOrderKeyAt(placedAt(thread, formedAt)),
    // A key saved without a time came from before stamps; treat it as older than every member.
    (thread) => toSortableTimestamp(thread.activeOrderAt ?? undefined) ?? -Infinity,
  );
  const result = new Map<T, string>();
  for (const thread of threads) {
    result.set(thread, memberKeys.get(thread) ?? order.key(thread));
  }
  return result;
}

export function sortActiveThreadsByOrderKey<T extends ActiveOrderRow>(
  threads: readonly T[],
  order?: ActiveOrder<T>,
  context?: readonly T[],
): T[] {
  if (threads.length < 2) return [...threads];
  const keys = activeSortKeys(threads, order, context);
  return [...threads].sort((left, right) => {
    const leftKey = keys.get(left)!;
    const rightKey = keys.get(right)!;
    return (
      (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0) ||
      left.id.localeCompare(right.id) ||
      (left.environmentId ?? "").localeCompare(right.environmentId ?? "")
    );
  });
}
