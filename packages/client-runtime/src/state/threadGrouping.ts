// oxlint-disable effecttsgo/global-date -- Date groups follow the device's calendar in web and native clients, outside an Effect runtime.
import type { EnvironmentId, SidebarThreadGrouping } from "@supaterm/contracts";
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

export interface InboxThreadGroups {
  readonly projects: readonly ThreadGroupingProject[];
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly todayStartMs: number;
}

type Group = Omit<ThreadDisplayGroup<never>, "threads">;

/** Every group a grouping can show, in list order, and the key of the one a thread belongs to. */
function threadGroupsBy(
  grouping: Exclude<SidebarThreadGrouping, "none">,
  threads: readonly GroupableThread[],
  { projects, environmentLabels, todayStartMs }: InboxThreadGroups,
  resolve: M,
): {
  readonly groups: readonly Group[];
  readonly keyOf: (thread: GroupableThread, activityAt: number) => string;
} {
  switch (grouping) {
    case "project": {
      const keyByRef = new Map(
        projects.flatMap((project) =>
          project.memberProjectRefs.map(
            (ref) => [scopedProjectKey(ref), `project:${project.key}`] as const,
          ),
        ),
      );
      const other = "project:unavailable";
      return {
        groups: [
          ...projects.map(({ key, label }) => ({
            key: `project:${key}`,
            label,
            projectKey: key,
            environmentId: null,
          })),
          {
            key: other,
            label: resolve(msg("Other projects")),
            projectKey: null,
            environmentId: null,
          },
        ],
        keyOf: (thread) => keyByRef.get(scopedProjectKey(thread)) ?? other,
      };
    }
    case "date": {
      // Midday of the day before, so a 23 or 25 hour day still lands on yesterday.
      const yesterdayStartMs = localDayStartMs(todayStartMs - 12 * 60 * 60 * 1000);
      return {
        groups: [
          {
            key: "date:today",
            label: resolve(
              msg({ context: "thread list group: when its threads were last active" })`Today`,
            ),
          },
          {
            key: "date:yesterday",
            label: resolve(
              msg({ context: "thread list group: when its threads were last active" })`Yesterday`,
            ),
          },
          {
            key: "date:older",
            label: resolve(
              msg({ context: "thread list group: when its threads were last active" })`Older`,
            ),
          },
        ].map((group) => ({ ...group, projectKey: null, environmentId: null })),
        keyOf: (_, activityAt) =>
          activityAt >= todayStartMs
            ? "date:today"
            : activityAt >= yesterdayStartMs
              ? "date:yesterday"
              : "date:older",
      };
    }
    case "environment":
      return {
        groups: [...new Set(threads.map((thread) => thread.environmentId))]
          .map((environmentId) => ({
            key: `environment:${environmentId}`,
            label: environmentLabels.get(environmentId) ?? environmentId,
            projectKey: null,
            environmentId,
          }))
          .sort(
            (left, right) =>
              left.label.localeCompare(right.label) || left.key.localeCompare(right.key),
          ),
        keyOf: (thread) => `environment:${thread.environmentId}`,
      };
  }
}

/** The groups with a thread in them, each newest first. */
export function groupInboxThreads<T extends GroupableThread>(
  input: InboxThreadGroups & {
    readonly grouping: Exclude<SidebarThreadGrouping, "none">;
    readonly threads: readonly T[];
  },
  resolve: M = mSource,
): ThreadDisplayGroup<T>[] {
  const { groups, keyOf } = threadGroupsBy(input.grouping, input.threads, input, resolve);
  const threadsByKey = new Map<string, T[]>(groups.map((group) => [group.key, []]));
  const ordered = input.threads
    .map((thread) => ({ thread, activityAt: resolveThreadActivityAt(thread) }))
    .sort(
      (left, right) =>
        right.activityAt - left.activityAt ||
        left.thread.id.localeCompare(right.thread.id) ||
        left.thread.environmentId.localeCompare(right.thread.environmentId),
    );
  for (const { thread, activityAt } of ordered)
    threadsByKey.get(keyOf(thread, activityAt))!.push(thread);
  return groups
    .map((group) => ({ ...group, threads: threadsByKey.get(group.key)! }))
    .filter((group) => group.threads.length > 0);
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
