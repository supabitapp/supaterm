import { sortInboxThreadsByReturn } from "./threadInbox.ts";
import { sortPinnedThreadsByOrderKey } from "./threadSort.ts";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "../threadPullRequests.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import type { ProjectDisplayLookups } from "./projectGrouping.ts";
import { threadsShownStatuses, type ThreadRowStatus } from "./threadRowStatus.ts";

type Grouped = { readonly group?: ThreadGroup | null | undefined };

export function threadGroupIcons(threads: readonly Listed[]) {
  const icons = new Map<string, NonNullable<ThreadGroup["icon"]>>();
  for (const { group, archivedAt } of threads) {
    if (archivedAt === null && group?.icon && !icons.has(group.id)) icons.set(group.id, group.icon);
  }
  return icons;
}

export function threadGroups<T extends Grouped>(threads: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const thread of threads) {
    if (!thread.group) continue;
    const members = groups.get(thread.group.id);
    if (members) members.push(thread);
    else groups.set(thread.group.id, [thread]);
  }
  return groups;
}

export function adjacentGroupMembers<T extends Grouped>(
  threads: readonly T[],
  groupsFirst = false,
): readonly T[] {
  const groups = threadGroups(threads);
  if (groups.size === 0) return threads;
  if (groupsFirst)
    return [...groups.values()].flat().concat(threads.filter((thread) => !thread.group));
  const result: T[] = [];
  for (const thread of threads) {
    if (!thread.group) result.push(thread);
    else {
      const members = groups.get(thread.group.id);
      if (members) result.push(...members);
      groups.delete(thread.group.id);
    }
  }
  return result;
}

// A pinned member keeps the whole group in Pinned. Snoozed and done members are not passed in:
// those decisions stay per thread.
export function placePinnedGroups<T extends Grouped>(pinned: T[], active: T[]) {
  const pinnedGroups = new Set<string>();
  for (const thread of pinned) if (thread.group) pinnedGroups.add(thread.group.id);
  if (pinnedGroups.size === 0) return;
  const stay: T[] = [];
  for (const thread of active.splice(0)) {
    (thread.group && pinnedGroups.has(thread.group.id) ? pinned : stay).push(thread);
  }
  active.push(...stay);
}

/** Moves running threads from the inbox to Working. A group stays in place while its threads run. */
export function placeWorkingThreads<T extends Grouped>(
  active: T[],
  working: T[],
  isWorking: (thread: T) => boolean,
) {
  for (const thread of active.splice(0)) {
    (isWorking(thread) && !thread.group ? working : active).push(thread);
  }
}

type Pinnable = Grouped & {
  readonly archivedAt: string | null;
  readonly pinnedAt?: string | null | undefined;
};

const NO_PIN_TARGETS: readonly never[] = [];

/** Pinning promotes snoozed and done threads, so those group headings do not offer it. */
export function threadGroupPinnable(section: ThreadGroupSection) {
  return section !== "snoozed" && section !== "done";
}

/** Every unarchived pinned thread, by group. */
export function pinnedThreadsByGroup<T extends Pinnable>(threads: readonly T[]) {
  return threadGroups(
    threads.filter((thread) => thread.archivedAt === null && thread.pinnedAt != null),
  );
}

/**
 * What a group heading's Pin group acts on: the threads under it. Under Pinned it unpins, and also
 * reaches pinned members the list hides (other projects, snoozed, done), since any of them would
 * bring the group back to Pinned.
 */
export function threadGroupPinTargets<T extends Pinnable>(
  heading: { readonly section: ThreadGroupSection; readonly groupId: string },
  members: readonly T[],
  pinnedByGroup: ReadonlyMap<string, readonly T[]>,
): readonly T[] {
  return heading.section === "pinned"
    ? (pinnedByGroup.get(heading.groupId) ?? NO_PIN_TARGETS)
    : members;
}

type GroupMember = Pick<
  EnvironmentThreadShell,
  "pullRequests" | "linkedPullRequest" | "branchPullRequest"
>;

export type ThreadGroupSection = "pinned" | "active" | "working" | "snoozed" | "done";

function threadGroupPullRequestCount(members: readonly GroupMember[]) {
  // A fork keeps its source's pull requests, so count each one once.
  const keys = new Set<string>();
  for (const thread of members) {
    const visible = visibleThreadPullRequests(thread.pullRequests);
    for (const link of visible) keys.add(threadPullRequestKeyOf(link));
    const legacy = thread.linkedPullRequest ?? thread.branchPullRequest;
    if (visible.length === 0 && legacy) {
      keys.add(threadPullRequestKeyOf(legacyThreadPullRequestKey(legacy)));
    }
  }
  return keys.size;
}

const threadGroupStartsCollapsed = (section: ThreadGroupSection) =>
  section === "snoozed" || section === "done";

// Pinned, Active and Working cannot list one group apart, so they share its bare id and keep
// collapse state across pin and unpin. Snoozed and Done fold on their own, so a parked shelf
// never folds the group above the viewport.
export function threadGroupCollapseKey(section: ThreadGroupSection, groupId: string) {
  return threadGroupStartsCollapsed(section) ? `${section}:${groupId}` : groupId;
}

function threadGroupCollapsed(
  section: ThreadGroupSection,
  groupId: string,
  toggled: ReadonlySet<string> | undefined,
) {
  return (
    (toggled?.has(threadGroupCollapseKey(section, groupId)) ?? false) !==
    threadGroupStartsCollapsed(section)
  );
}

const MAX_TOGGLED_THREAD_GROUPS = 200;

export function toggleThreadGroupCollapse(
  toggled: readonly string[],
  section: ThreadGroupSection,
  groupId: string,
): string[] {
  const key = threadGroupCollapseKey(section, groupId);
  return toggled.includes(key)
    ? toggled.filter((id) => id !== key)
    : [...toggled, key].slice(-MAX_TOGGLED_THREAD_GROUPS);
}

// Most urgent first. A status left out, like offline, shows no icon beside the count.
const HEADING_STATUSES = [
  "input",
  "action",
  "approval",
  "limited",
  "failed",
  "working",
  "waiting",
  "ready",
] as const satisfies ReadonlyArray<ThreadRowStatus>;

export type ThreadGroupStatus = (typeof HEADING_STATUSES)[number];

/** The most urgent status among a folded group's threads. */
function resolveThreadGroupStatus(
  threads: readonly EnvironmentThreadShell[],
): ThreadGroupStatus | null {
  const statuses = threadsShownStatuses(threads);
  return HEADING_STATUSES.find((status) => statuses.has(status)) ?? null;
}

export function resolveThreadGroupHeading(input: {
  readonly section: ThreadGroupSection;
  readonly members: readonly EnvironmentThreadShell[];
  readonly groupIcons?: ReturnType<typeof threadGroupIcons>;
  readonly toggledGroupKeys: ReadonlySet<string> | undefined;
  readonly selectedThreadKey: string | null;
  readonly loadedGroups: ReadonlyMap<string, readonly EnvironmentThreadShell[]> | null;
}) {
  const { section, members, selectedThreadKey } = input;
  const first = members[0]!.group!;
  const icon = input.groupIcons?.get(first.id);
  const group = !first.icon && icon ? { ...first, icon } : first;
  const collapsed = threadGroupCollapsed(section, group.id, input.toggledGroupKeys);
  const selected =
    selectedThreadKey === null
      ? undefined
      : members.find((member) => `${member.environmentId}:${member.id}` === selectedThreadKey);
  const wake = members[0]!.snoozedUntil ?? null;
  return {
    selected,
    heading: {
      group,
      section,
      projectKeys: [
        ...new Set(members.map((member) => `${member.environmentId}:${member.projectId}`)),
      ],
      count: members.length,
      partial:
        section === "done" && (input.loadedGroups?.get(group.id)?.length ?? 0) > members.length,
      active: selected !== undefined,
      collapsed,
      // Like the rows inside, a done or snoozed group does not repeat an older status.
      status:
        collapsed && section !== "done" && section !== "snoozed"
          ? resolveThreadGroupStatus(members)
          : null,
      pullRequestCount: threadGroupPullRequestCount(members),
      sharedWakeAt:
        section === "snoozed" && members.every((member) => member.snoozedUntil === wake)
          ? wake
          : null,
    } as const,
  };
}

export type ThreadGroupHeading = ReturnType<typeof resolveThreadGroupHeading>["heading"];

export function threadGroupProjectIcons(
  heading: ThreadGroupHeading,
  projects: ReadonlyMap<string, EnvironmentProject>,
  fallbacks: ReadonlyMap<string, readonly EnvironmentProject[]>,
  display: ProjectDisplayLookups,
  limit = 3,
) {
  if (heading.group.icon) return null;
  const covered = new Set<string>();
  const entries = [];
  for (const key of heading.projectKeys) {
    const project = projects.get(key);
    const groupKey = display.groupKeys.get(key) ?? key;
    if (!project || covered.has(groupKey)) continue;
    covered.add(groupKey);
    const fallbackProjects = fallbacks.get(key) ?? [];
    entries.push({ key, project, fallbackProjects });
  }
  if (entries.length === 0) return null;
  const icons = entries.slice(0, limit);
  return {
    icons,
    remaining: entries.length - icons.length,
    label: entries.map(({ key, project }) => display.names.get(key) ?? project.title).join(", "),
  };
}

type Listed = Grouped & {
  readonly archivedAt: string | null;
  readonly doneOverride: "done" | "active" | null;
};

export function listedThreadGroups(threads: readonly Listed[]): ThreadGroup[] {
  // A member that joined from an older client may lack the icon.
  return [...threadGroups(threads.filter((thread) => thread.archivedAt === null)).values()]
    .flatMap((members) =>
      members.some((thread) => thread.doneOverride !== "done")
        ? [(members.find((thread) => thread.group?.icon) ?? members[0]!).group!]
        : [],
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function createListedThreadGroupsCache() {
  let previous: ThreadGroup[] = [];
  let previousKey = "";
  return (threads: readonly Listed[]) => {
    const groups = listedThreadGroups(threads);
    const key = groups
      .map((group) => `${group.id}\u0000${group.name}\u0000${JSON.stringify(group.icon ?? null)}`)
      .join("\n");
    if (key !== previousKey) {
      previous = groups;
      previousKey = key;
    }
    return previous;
  };
}

export function threadGroupEditTargets<T extends Listed>(
  threads: readonly T[],
  groupId: string,
): T[] {
  return threads.filter((thread) => thread.group?.id === groupId && thread.archivedAt === null);
}

export function threadGroupName(raw: string) {
  const name = raw
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, 80)
    .replace(/\p{Surrogate}$/u, "")
    .trim();
  return name.length > 0 ? name : null;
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

/**
 * The group a new thread joins under the group's current name and icon: a member's copy with an
 * icon, else any member's copy, else `group` as the draft stored it.
 */
export function currentThreadGroup(group: ThreadGroup, threads: readonly Grouped[]): ThreadGroup {
  let copy: ThreadGroup | undefined;
  for (const thread of threads) {
    if (thread.group?.id !== group.id) continue;
    if (thread.group.icon) return thread.group;
    copy ??= thread.group;
  }
  return copy ?? group;
}

const NO_DESTINATIONS: readonly ThreadGroupDestination[] = [];

/**
 * `threadGroupDestinations` for every group, by group id. A group whose destinations stay the
 * same keeps its previous array, so a heading that takes it re-renders only when they change.
 */
export function createThreadGroupDestinationsCache() {
  let previous = new Map<string, { key: string; destinations: ThreadGroupDestination[] }>();
  return (input: {
    readonly threads: ReadonlyArray<{
      readonly group?: ThreadGroup | null | undefined;
      readonly archivedAt: string | null;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
    }>;
    readonly projectLabel: (projectRef: ScopedProjectRef) => string | null;
    readonly environmentLabel: (environmentId: EnvironmentId) => string | null;
  }) => {
    const next = new Map<string, { key: string; destinations: ThreadGroupDestination[] }>();
    const live = input.threads.filter((thread) => thread.archivedAt === null);
    for (const [groupId, members] of threadGroups(live)) {
      const destinations = threadGroupDestinations({ ...input, members });
      const key = destinations
        .map(({ projectRef, projectLabel, environmentLabel }) =>
          [projectRef.environmentId, projectRef.projectId, projectLabel, environmentLabel].join(
            "\u0000",
          ),
        )
        .join("\n");
      const prior = previous.get(groupId);
      next.set(groupId, prior?.key === key ? prior : { key, destinations });
    }
    previous = next;
    return (groupId: string) => next.get(groupId)?.destinations ?? NO_DESTINATIONS;
  };
}

export function threadArrangementPreviewTops(input: {
  readonly sections: {
    readonly arrangeablePinned: readonly EnvironmentThreadShell[];
    readonly followers: readonly EnvironmentThreadShell[];
    readonly active: readonly EnvironmentThreadShell[];
  };
  readonly threads: readonly EnvironmentThreadShell[];
  readonly source: EnvironmentThreadShell;
  readonly section: "pinned" | "active" | "done";
  readonly keys: ReadonlyMap<string, string>;
  readonly now: string;
  readonly returnedAt: (thread: EnvironmentThreadShell) => number | undefined;
  readonly headerHeight: number;
  readonly rowHeight: number;
}) {
  const { sections, source, section, keys, headerHeight, rowHeight } = input;
  const groupId = source.group?.id;
  if (
    section !== "pinned" &&
    !sections.arrangeablePinned.some(
      (pin) =>
        pin === source ||
        (section === "active" && groupId !== undefined && pin.group?.id === groupId),
    )
  )
    return undefined;

  const pins = sections.arrangeablePinned.filter((thread) => thread !== source);
  const reorderingPins = section === "pinned" && pins.length !== sections.arrangeablePinned.length;
  const active = reorderingPins ? [] : sections.active.filter((thread) => thread !== source);
  active.push(...sections.followers);
  if (section === "pinned") pins.push({ ...source, pinnedAt: source.pinnedAt ?? input.now });
  else if (section === "active") active.push({ ...source, pinnedAt: null, pinOrderKey: null });

  const rowId = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
  const ordered = sortPinnedThreadsByOrderKey(
    pins.map((thread) => {
      const pinOrderKey = keys.get(rowId(thread));
      return pinOrderKey === undefined ? thread : { ...thread, pinOrderKey };
    }),
  );
  const placed = [...ordered];
  placePinnedGroups(placed, active);
  const followers = sortPinnedThreadsByOrderKey(placed).filter((thread) => thread.pinnedAt == null);
  const pinned = adjacentGroupMembers([...ordered, ...followers]);
  const tops = new Map(pinned.map((thread, i) => [rowId(thread), headerHeight + i * rowHeight]));
  if (reorderingPins) return tops;

  const activeTop = headerHeight + pinned.length * rowHeight;
  tops.set("active", activeTop);
  let sorted: readonly EnvironmentThreadShell[] = active;
  if (section !== "pinned") {
    sorted = adjacentGroupMembers(
      sortInboxThreadsByReturn(active, input.returnedAt, input.threads),
      true,
    );
  }
  sorted.forEach((thread, i) => tops.set(rowId(thread), activeTop + headerHeight + i * rowHeight));
  return tops;
}
