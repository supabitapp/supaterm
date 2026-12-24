// oxlint-disable effecttsgo/global-date -- Date groups follow the device's calendar in web and native clients, outside an Effect runtime.
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SidebarThreadGrouping } from "@supaterm/contracts/settings";
import { mSource, msg } from "gt-i18n";
import type { M, Msg } from "gt-i18n";
import { scopedProjectKey } from "../environment/index.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { ProjectGroup } from "./projectGrouping.ts";
import { toSortableTimestamp } from "./threadSort.ts";

export const THREAD_GROUPING_OPTIONS = [
  { value: "project", label: msg("Project") },
  { value: "date", label: msg({ context: "group threads by when they were last active" })`Date` },
  { value: "environment", label: msg("Environment") },
  { value: "none", label: msg({ context: "thread list grouping: no grouping" })`None` },
] as const satisfies ReadonlyArray<{ value: SidebarThreadGrouping; label: string | Msg }>;

export type ThreadGroupingProject = Pick<ProjectGroup, "key" | "label" | "memberProjectRefs">;

export interface ThreadDisplayGroup<T> {
  readonly key: string;
  readonly label: string;
  /** The grouped project's key, or null for "Other projects" and groups that are not projects. */
  readonly projectKey: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly threads: readonly T[];
}

export interface CollapsibleThreadDisplayGroup<T> extends ThreadDisplayGroup<T> {
  readonly collapsed: boolean;
  readonly count: number;
}

type GroupableThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "projectId"
  | "createdAt"
  | "reopenedAt"
  | "latestUserAuthoredMessageAt"
  | "latestUserMessageAt"
  | "latestRun"
>;

export function resolveThreadActivityAt(thread: GroupableThread): number {
  return Math.max(
    ...[
      thread.createdAt,
      thread.reopenedAt,
      thread.latestUserAuthoredMessageAt === undefined
        ? thread.latestUserMessageAt
        : thread.latestUserAuthoredMessageAt,
      thread.latestRun?.requestedAt,
      thread.latestRun?.completedAt,
    ].map((value) => toSortableTimestamp(value ?? undefined) ?? 0),
  );
}

/** The local midnight that began the day of `ms`. */
export function localDayStartMs(ms: number): number {
  return new Date(ms).setHours(0, 0, 0, 0);
}

/** How to group the inbox. */
export interface InboxGrouping {
  readonly by: Exclude<SidebarThreadGrouping, "none">;
  readonly projects: readonly ThreadGroupingProject[];
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly todayStartMs: number;
}

const DATE_LABELS = {
  today: msg({ context: "thread list group: when its threads were last active" })`Today`,
  yesterday: msg({ context: "thread list group: when its threads were last active" })`Yesterday`,
  older: msg({ context: "thread list group: when its threads were last active" })`Older`,
};

type Group = Omit<ThreadDisplayGroup<never>, "threads">;

/** Every group in list order, and the one a thread belongs to. */
function resolveGroups(
  threads: readonly GroupableThread[],
  { by, projects, environmentLabels, todayStartMs }: InboxGrouping,
  resolve: M,
): {
  readonly groups: readonly Group[];
  readonly groupOf: (thread: GroupableThread, activityAt: number) => Group;
} {
  switch (by) {
    case "project": {
      const other: Group = {
        key: "project:unavailable",
        label: resolve(msg("Other projects")),
        projectKey: null,
        environmentId: null,
      };
      const groups: Group[] = [];
      const groupByRef = new Map<string, Group>();
      for (const { key, label, memberProjectRefs } of projects) {
        const group = { key: `project:${key}`, label, projectKey: key, environmentId: null };
        groups.push(group);
        for (const ref of memberProjectRefs) groupByRef.set(scopedProjectKey(ref), group);
      }
      return {
        groups: [...groups, other],
        groupOf: (thread) => groupByRef.get(scopedProjectKey(thread)) ?? other,
      };
    }
    case "date": {
      // Midday of the day before, so a 23 or 25 hour day still lands on yesterday.
      const yesterdayStartMs = localDayStartMs(todayStartMs - 12 * 60 * 60 * 1000);
      const dateGroup = (day: keyof typeof DATE_LABELS): Group => ({
        key: `date:${day}`,
        label: resolve(DATE_LABELS[day]),
        projectKey: null,
        environmentId: null,
      });
      const today = dateGroup("today");
      const yesterday = dateGroup("yesterday");
      const older = dateGroup("older");
      return {
        groups: [today, yesterday, older],
        groupOf: (_, activityAt) =>
          activityAt >= todayStartMs ? today : activityAt >= yesterdayStartMs ? yesterday : older,
      };
    }
    case "environment": {
      const groupById = new Map(
        threads.map(({ environmentId }): [EnvironmentId, Group] => [
          environmentId,
          {
            key: `environment:${environmentId}`,
            label: environmentLabels.get(environmentId) ?? environmentId,
            projectKey: null,
            environmentId,
          },
        ]),
      );
      return {
        groups: [...groupById.values()].sort(
          (left, right) =>
            left.label.localeCompare(right.label) || left.key.localeCompare(right.key),
        ),
        groupOf: (thread) => groupById.get(thread.environmentId)!,
      };
    }
  }
}

/** The groups with a thread in them, each newest first. */
export function groupInboxThreads<T extends GroupableThread>(
  threads: readonly T[],
  grouping: InboxGrouping,
  resolve: M = mSource,
): ThreadDisplayGroup<T>[] {
  const { groups, groupOf } = resolveGroups(threads, grouping, resolve);
  const threadsByGroup = new Map<Group, T[]>();
  const ordered = threads
    .map((thread) => ({ thread, activityAt: resolveThreadActivityAt(thread) }))
    .sort(
      (left, right) =>
        right.activityAt - left.activityAt ||
        left.thread.id.localeCompare(right.thread.id) ||
        left.thread.environmentId.localeCompare(right.thread.environmentId),
    );
  for (const { thread, activityAt } of ordered) {
    const group = groupOf(thread, activityAt);
    const listed = threadsByGroup.get(group);
    if (listed) listed.push(thread);
    else threadsByGroup.set(group, [thread]);
  }
  return groups.flatMap((group) => {
    const listed = threadsByGroup.get(group);
    return listed ? [{ ...group, threads: listed }] : [];
  });
}

/** A collapsed group keeps only the threads `keepVisible` accepts, such as the open one. */
export function collapseThreadGroups<T>(
  groups: readonly ThreadDisplayGroup<T>[],
  collapsedKeys: ReadonlySet<string>,
  keepVisible: (thread: T) => boolean,
): CollapsibleThreadDisplayGroup<T>[] {
  return groups.map((group) => {
    const collapsed = collapsedKeys.has(group.key);
    return {
      ...group,
      collapsed,
      count: group.threads.length,
      threads: collapsed ? group.threads.filter(keepVisible) : group.threads,
    };
  });
}

export function toggleCollapsedThreadGroup(
  collapsedKeys: readonly string[],
  key: string,
): string[] {
  return collapsedKeys.includes(key)
    ? collapsedKeys.filter((candidate) => candidate !== key)
    : [...collapsedKeys, key];
}
