import {
  buildProjectGroups,
  memberIconFallbacks,
  pickableProjectGroups,
  projectDisplayLookups,
  resolveScratchProjectScopeKey,
} from "@supaterm/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@supaterm/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type {
  SidebarProjectGroupingMode,
  SidebarProjectSortOrder,
} from "@supaterm/contracts/settings";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { scopedProjectKey } from "../../lib/scopedEntities";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { type MessageResolver } from "../../i18n/messages";
import { mSource } from "gt-react-native";

export type HomeProjectSortOrder = Exclude<SidebarProjectSortOrder, "manual">;

export interface HomeProjectScope {
  readonly key: string;
  readonly title: string;
  readonly representative: EnvironmentProject;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly offline?: boolean;
}

function getProjectSortTimestamp(
  project: EnvironmentProject,
  sortOrder: HomeProjectSortOrder,
): number {
  return sortOrder === "created_at"
    ? (toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY)
    : (toSortableTimestamp(project.updatedAt) ??
        toSortableTimestamp(project.createdAt) ??
        Number.NEGATIVE_INFINITY);
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<HomeProjectScope> {
  const projects = input.projects.filter(
    (project) => input.environmentId === null || project.environmentId === input.environmentId,
  );
  return buildProjectGroups(
    {
      projects,
      groupScratchProjects: true,
      settings: {
        sidebarProjectGroupingMode: input.projectGroupingMode,
        sidebarProjectGroupingOverrides: {},
      },
    },
    resolve,
  ).map((group) => {
    return {
      key: group.key,
      title: group.label,
      representative: group.representative,
      projects: group.members.map((member) => member.project),
      projectRefs: group.memberProjectRefs,
      pinned: group.pinned,
      archived: group.archived,
      offline: group.offline,
    };
  });
}

/** For each checkout, the projects in its group whose icons its rows try when it has none. */
export function homeProjectIconFallbacksByKey(scopes: ReadonlyArray<HomeProjectScope>) {
  return new Map(
    scopes.flatMap((scope) =>
      scope.projects.flatMap((project) => {
        const fallbacks = memberIconFallbacks(scope.projects, scope.representative, project);
        return fallbacks.length > 0
          ? [[scopedProjectKey(project.environmentId, project.id), fallbacks] as const]
          : [];
      }),
    ),
  );
}

export function homeProjectDisplayLookups(
  projects: ReadonlyArray<EnvironmentProject>,
  scopes: ReadonlyArray<HomeProjectScope>,
) {
  return projectDisplayLookups(
    projects,
    scopes.map((scope) => ({
      key: scope.key,
      label: scope.title,
      memberProjectRefs: scope.projectRefs,
    })),
  );
}

/** The scope the thread list's project filter shows; an archived or unknown key shows all projects. */
export function resolveHomeProjectFilterScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  projects: ReadonlyArray<EnvironmentProject>,
  options: {
    readonly selectedProjectKey: string | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
): HomeProjectScope | null {
  // A legacy per-environment scratch key resolves here; the stored value is only
  // rewritten when the user picks a filter.
  const key = resolveScratchProjectScopeKey(options.selectedProjectKey, projects, {
    sidebarProjectGroupingMode: options.projectGroupingMode,
    sidebarProjectGroupingOverrides: {},
  });
  return pickableProjectGroups(scopes).find((scope) => scope.key === key) ?? null;
}

export function findHomeProjectScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  key: string | null,
): HomeProjectScope | null {
  if (key === null) {
    return null;
  }
  return (
    scopes.find((scope) => scope.key === key) ??
    scopes.find((scope) =>
      scope.projectRefs.some(
        (projectRef) => scopedProjectKey(projectRef.environmentId, projectRef.projectId) === key,
      ),
    ) ??
    null
  );
}

export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectSortOrder;
}): ReadonlyArray<HomeProjectScope> {
  const scopeKeyByProjectRef = new Map(
    input.scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (projectRef) =>
          [scopedProjectKey(projectRef.environmentId, projectRef.projectId), scope.key] as const,
      ),
    ),
  );
  const latestActivityByScope = new Map<string, number>();
  const recordActivity = (scopeKey: string | undefined, timestamp: number) => {
    if (!scopeKey || !Number.isFinite(timestamp)) return;
    latestActivityByScope.set(
      scopeKey,
      Math.max(latestActivityByScope.get(scopeKey) ?? Number.NEGATIVE_INFINITY, timestamp),
    );
  };

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(thread.environmentId, thread.projectId)),
      getThreadSortTimestamp(thread, input.projectSortOrder),
    );
  }
  for (const pendingTask of input.pendingTasks) {
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(pendingTask.environmentId, pendingTask.projectId)),
      Date.parse(pendingTask.createdAt),
    );
  }

  return Arr.sort(
    input.scopes,
    Order.mapInput(
      Order.Struct({
        timestamp: Order.flip(Order.Number),
        title: Order.String,
        key: Order.String,
      }),
      (scope: HomeProjectScope) => ({
        timestamp:
          latestActivityByScope.get(scope.key) ??
          Math.max(
            ...scope.projects.map((project) =>
              getProjectSortTimestamp(project, input.projectSortOrder),
            ),
          ),
        title: scope.title,
        key: scope.key,
      }),
    ),
  );
}
