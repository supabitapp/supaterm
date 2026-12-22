import { resolveSidebarRowLayout, type SidebarRowLayout } from "../threadRowLayout.ts";
import type { ThreadGroup } from "@supaterm/contracts";
import {
  legacyThreadPullRequestKey,
  resolveThreadCurrentPullRequestLink,
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "../threadPullRequests.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { hasUnseenCompletion, resolveThreadRowShownStatus } from "./threadRowStatus.ts";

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

// A group stays in place while its members work, so its working members list with it.
export function placeInboxGroups<T extends Grouped>(pinned: T[], active: T[], working: T[]) {
  const ungrouped: T[] = [];
  for (const thread of working.splice(0)) (thread.group ? active : ungrouped).push(thread);
  working.push(...ungrouped);
  placePinnedGroups(pinned, active);
}

/**
 * Moves running grouped threads from the inbox to Working. A group moves once none of its threads
 * needs the user, so it stays in one piece; `splitGroups` moves each running thread by itself.
 */
export function placeWorkingGroups<T extends Grouped>(
  active: T[],
  working: T[],
  isWorking: (thread: T) => boolean,
  splitGroups: boolean,
) {
  const staying = new Set<string>();
  if (!splitGroups) {
    for (const thread of active) {
      if (thread.group && !isWorking(thread)) staying.add(thread.group.id);
    }
  }
  for (const thread of active.splice(0)) {
    const moves = thread.group && !staying.has(thread.group.id) && isWorking(thread);
    (moves ? working : active).push(thread);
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
  | "environmentId"
  | "projectId"
  | "modelSelection"
  | "pullRequests"
  | "linkedPullRequest"
  | "branchPullRequest"
>;

function pullRequestIdentity(thread: GroupMember) {
  // Every shown link counts: a row with a second pull request shows a badge its sibling does not.
  if (thread.pullRequests && resolveThreadCurrentPullRequestLink(thread.pullRequests)) {
    return visibleThreadPullRequests(thread.pullRequests)
      .map(threadPullRequestKeyOf)
      .sort()
      .join("\n");
  }
  const legacy = thread.linkedPullRequest ?? thread.branchPullRequest;
  return legacy ? threadPullRequestKeyOf(legacyThreadPullRequestKey(legacy)) : null;
}

/** The traits that differ between the members of a group. Rows show only these. */
export interface GroupDifferences {
  readonly color?: import("@supaterm/contracts").ProjectIconColor;
  readonly environment: boolean;
  readonly model: boolean;
  readonly pullRequest: boolean;
  readonly project: boolean;
  /** Two or more traits differ, so they take a line under the title. */
  readonly multiline: boolean;
  readonly layout: SidebarRowLayout;
}

// One shared object for each combination, so a row re-renders only when its traits change.
const DIFFERENCES: readonly GroupDifferences[] = Array.from({ length: 16 }, (_, mask) => {
  const [environment, model, pullRequest, project] = [1, 2, 4, 8].map((bit) => (mask & bit) !== 0);
  const multiline = Number(environment) + Number(model) + Number(pullRequest) > 1;
  const top = [
    ...(project ? ["projectIcon"] : []),
    "title",
    ...(pullRequest ? ["pullRequest"] : []),
  ];
  const detail = [...(environment ? ["environment:wide"] : []), ...(model ? ["agents"] : [])];
  return {
    environment: environment!,
    model: model!,
    pullRequest: pullRequest!,
    project: project!,
    multiline,
    // An item takes its first place, so a trait placed above is not hidden.
    layout: resolveSidebarRowLayout({
      top: multiline ? top : [...top, ...detail],
      bottom: multiline ? detail : [],
      keep: multiline ? ["bottom"] : [],
      hidden: [
        "projectIcon",
        "projectName",
        "environment",
        "branch",
        "terminals",
        "subagents",
        "pullRequest",
        "issues",
        "agents",
        "time",
      ],
    }),
  };
});

export function threadGroupDifferences(members: readonly GroupMember[]): GroupDifferences {
  const first = members[0]!;
  const pullRequest = pullRequestIdentity(first);
  const differs = (same: (thread: GroupMember) => boolean) =>
    members.some((thread) => !same(thread));
  return DIFFERENCES[
    (differs((t) => t.environmentId === first.environmentId) ? 1 : 0) |
      (differs(
        (t) =>
          t.modelSelection.model === first.modelSelection.model &&
          t.modelSelection.instanceId === first.modelSelection.instanceId,
      )
        ? 2
        : 0) |
      (differs((t) => pullRequestIdentity(t) === pullRequest) ? 4 : 0) |
      (differs((t) => t.environmentId === first.environmentId && t.projectId === first.projectId)
        ? 8
        : 0)
  ]!;
}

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

export type ThreadGroupDot = "attention" | "failed" | "unread" | "working";

/** The dot a collapsed thread group shows for what its hidden threads are doing. */
function resolveThreadGroupDot(threads: readonly EnvironmentThreadShell[]): ThreadGroupDot | null {
  let hasFailed = false;
  let hasUnread = false;
  let hasWorking = false;
  for (const thread of threads) {
    const status = resolveThreadRowShownStatus(thread);
    if (status === "input" || status === "action" || status === "approval" || status === "limited")
      return "attention";
    if (status === "failed") hasFailed = true;
    else if (status === "ready" && hasUnseenCompletion(thread)) hasUnread = true;
    else if (status === "working" || status === "waiting") hasWorking = true;
  }
  return hasFailed ? "failed" : hasWorking ? "working" : hasUnread ? "unread" : null;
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
      count: members.length,
      partial:
        section === "done" && (input.loadedGroups?.get(group.id)?.length ?? 0) > members.length,
      active: selected !== undefined,
      collapsed,
      dot: collapsed ? resolveThreadGroupDot(members) : null,
      pullRequestCount: threadGroupPullRequestCount(members),
      sharedWakeAt:
        section === "snoozed" && members.every((member) => member.snoozedUntil === wake)
          ? wake
          : null,
    } as const,
  };
}

export type ThreadGroupHeading = ReturnType<typeof resolveThreadGroupHeading>["heading"];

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
