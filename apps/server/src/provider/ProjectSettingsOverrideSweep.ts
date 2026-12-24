import * as NodeUtil from "node:util";

import {
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ProjectSettingsOverrides,
} from "@supaterm/contracts/settings";
import * as Effect from "effect/Effect";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Settings from "../serverSettings.ts";

function retainedOverride(entry: ProjectSettingsOverrides | undefined) {
  // Keep cleanup policy for deleted threads; omitting providerInstances would preserve obsolete references in the merge.
  return entry?.worktreeCleanup !== undefined
    ? { worktreeCleanup: entry.worktreeCleanup, providerInstances: {} }
    : null;
}

const removedKeys = PROJECT_SCOPED_SERVER_SETTING_KEYS.filter((key) => key !== "worktreeCleanup");

export function deletedProjectOverridesPatch(
  entries: ReadonlyArray<readonly [string, ProjectSettingsOverrides | undefined]>,
) {
  return {
    projectSettingsOverrides: Object.fromEntries(
      entries.map(([id, entry]) => [id, retainedOverride(entry)]),
    ),
    projectSettingsOverrideRemovals: Object.fromEntries(entries.map(([id]) => [id, removedKeys])),
  };
}

export const sweep = Effect.gen(function* () {
  const serverSettings = yield* Settings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;

  const settings = yield* serverSettings.getSettings;
  const projects = yield* projectStore.list({ includeDeleted: true });
  const projectsById = new Map<string, ProjectStore.ProjectRow>(
    projects.map((project) => [project.projectId, project]),
  );

  const overrides = Object.entries(settings.projectSettingsOverrides).flatMap(
    ([projectId, entry]) => {
      const project = projectsById.get(projectId);
      if (project?.deletedAt === null) return [];
      const deleted = project ? entry : undefined;
      if (NodeUtil.isDeepStrictEqual(entry, retainedOverride(deleted))) return [];
      return [[projectId, deleted] as const];
    },
  );
  if (overrides.length === 0) return;

  yield* serverSettings.updateSettings(deletedProjectOverridesPatch(overrides));
}).pipe(
  Effect.asVoid,
  Effect.catchCause((cause) =>
    Effect.logWarning("Failed to sweep orphaned project settings overrides.", cause),
  ),
);
