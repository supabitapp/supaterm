import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { SidebarProjectGroupingMode } from "@supaterm/contracts/settings";
import {
  buildProjectGroups,
  derivePhysicalProjectKey,
  isPickableProjectMember,
  resolveScratchProjectScopeKey,
  selectGroupDefaultProject,
  type ProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import { selectProjectWithProvider } from "@supaterm/client-runtime/state/new-thread-project";
import type { Project } from "./types";
import { msg, type Msg, mSource } from "gt-react";
import { type MessageResolver } from "./i18n/messages";

export const PROJECT_GROUPING_MODE_LABELS: Record<SidebarProjectGroupingMode, string | Msg> = {
  repository: msg({ context: "sidebar project grouping mode" })`Group by repository`,
  repository_path: msg({ context: "sidebar project grouping mode" })`Group by repository path`,
  separate: msg({ context: "sidebar project grouping mode" })`Keep separate`,
};

export function withProjectGroupingOverride(
  overrides: Readonly<Record<string, SidebarProjectGroupingMode>> | undefined,
  overrideKey: string,
  selection: SidebarProjectGroupingMode | "inherit",
): Record<string, SidebarProjectGroupingMode> {
  const next = { ...overrides };
  if (selection === "inherit") delete next[overrideKey];
  else next[overrideKey] = selection;
  return next;
}

export type EnvironmentPresence = "local-only" | "remote-only" | "mixed";

export interface SidebarProjectGroupMember extends Project {
  physicalProjectKey: string;
  environmentLabel: string | null;
}

export interface SidebarProjectSnapshot extends Project {
  projectKey: string;
  displayName: string;
  groupedProjectCount: number;
  environmentPresence: EnvironmentPresence;
  allRemoteMembersAreDesktopLocal: boolean;
  allRemoteMembersAreWsl: boolean;
  memberProjects: readonly SidebarProjectGroupMember[];
  memberProjectRefs: readonly ScopedProjectRef[];
  remoteEnvironmentLabels: readonly string[];
  pinned: boolean;
  archived: boolean;
  offline: boolean;
}

/** Every checkout in the group as a `scopedProjectKey`, for filtering what projects own. */
export function projectGroupMemberKeys(
  group: Pick<SidebarProjectSnapshot, "memberProjectRefs">,
): ReadonlySet<string> {
  return new Set(group.memberProjectRefs.map(scopedProjectKey));
}

export function projectGroupsSpanEnvironments(
  groups: ReadonlyArray<Pick<SidebarProjectSnapshot, "memberProjects">>,
): boolean {
  const environmentIds = new Set<EnvironmentId>();
  for (const group of groups) {
    for (const member of group.memberProjects) {
      environmentIds.add(member.environmentId);
      if (environmentIds.size > 1) return true;
    }
  }
  return false;
}

export interface SidebarProjectPickerEntry {
  group: SidebarProjectSnapshot;
  targetProject: SidebarProjectGroupMember;
  isPreferred: boolean;
}

export function getSidebarProjectSettingsKey(
  group: SidebarProjectSnapshot,
  settings: ProjectGroupingSettings,
  projects: ReadonlyArray<Project>,
  projectRef?: ScopedProjectRef,
): string {
  if (!group.isScratch) return group.projectKey;
  const project =
    group.memberProjects.find(
      (member) =>
        member.environmentId === projectRef?.environmentId && member.id === projectRef.projectId,
    ) ??
    group.memberProjects.find((member) => member.environmentId === projectRef?.environmentId) ??
    group;
  return (
    buildPhysicalToLogicalProjectKeyMap({ projects, settings, primaryEnvironmentId: null }).get(
      derivePhysicalProjectKey(project),
    ) ?? group.projectKey
  );
}

interface SidebarProjectScopeInput {
  readonly groups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly keys: ReadonlyArray<string>;
  readonly settings?: ProjectGroupingSettings;
  readonly canClearMissingScope?: boolean;
}

/** Resolves each of `keys` to its current group key without rescanning every group per key. */
function createSidebarProjectScopeKeyResolver(
  input: SidebarProjectScopeInput,
): (key: string) => string | null {
  // The sidebar resolves on every render, so the usual zero or one key skips the index.
  const known =
    input.keys.length > 1 ? new Set(input.groups.map((group) => group.projectKey)) : null;
  const scratchGroups = known ? input.groups.filter((group) => group.isScratch) : input.groups;
  return (key) => {
    if (known ? known.has(key) : input.groups.some((group) => group.projectKey === key)) return key;
    const scratch = scratchGroups.find(
      (group) =>
        group.isScratch &&
        resolveScratchProjectScopeKey(key, group.memberProjects, input.settings) ===
          group.projectKey,
    );
    return scratch?.projectKey ?? (input.canClearMissingScope ? null : key);
  };
}

function resolveProjectScopeKeySet(input: SidebarProjectScopeInput): Set<string> {
  const resolveKey = createSidebarProjectScopeKeyResolver(input);
  return new Set(input.keys.flatMap((key) => resolveKey(key) ?? []));
}

export function resolveSidebarProjectScopeKeys(input: SidebarProjectScopeInput): string[] {
  return [...resolveProjectScopeKeySet(input)];
}

export function filterSidebarProjectScopeKeysByEnvironment(input: {
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly environmentIds: readonly EnvironmentId[];
  readonly keys: readonly string[];
  readonly settings: ProjectGroupingSettings;
  readonly excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
}): readonly string[] {
  if (input.environmentIds.every((id) => input.excludedEnvironmentIds.has(id))) return input.keys;
  // Only an explicit deselection drops a project. Already hidden and unloaded groups keep their keys.
  const hidden = new Set(
    input.groups
      .filter((group) =>
        group.memberProjectRefs.every((ref) => input.excludedEnvironmentIds.has(ref.environmentId)),
      )
      .map((group) => group.projectKey),
  );
  const resolveKey = createSidebarProjectScopeKeyResolver(input);
  return input.keys.filter((key) => !hidden.has(resolveKey(key) ?? key));
}

export interface SidebarEnvironmentScope {
  readonly excludedEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly environmentId: EnvironmentId | null;
}

export interface SidebarScope extends SidebarEnvironmentScope {
  readonly memberKeys: ReadonlySet<string> | null;
}

export interface ResolvedSidebarScope extends SidebarScope {
  readonly keys: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<SidebarProjectSnapshot>;
}

export const ALL_SIDEBAR_SCOPE: ResolvedSidebarScope = {
  environmentId: null,
  memberKeys: null,
  keys: [],
  groups: [],
};

export function isInSidebarScope(
  scope: SidebarScope,
  environmentId: EnvironmentId,
  projectId: string,
): boolean {
  return (
    isInSidebarEnvironmentScope(scope, environmentId) &&
    (scope.memberKeys === null || scope.memberKeys.has(`${environmentId}:${projectId}`))
  );
}

export function isInSidebarEnvironmentScope(
  scope: SidebarEnvironmentScope,
  environmentId: EnvironmentId,
): boolean {
  return (
    !scope.excludedEnvironmentIds?.has(environmentId) &&
    (scope.environmentId === null || scope.environmentId === environmentId)
  );
}

export function projectGroupsInEnvironment<
  TGroup extends Pick<SidebarProjectSnapshot, "memberProjectRefs">,
>(groups: ReadonlyArray<TGroup>, environmentId: EnvironmentId | null): ReadonlyArray<TGroup> {
  return environmentId === null
    ? groups
    : groups.filter((group) =>
        group.memberProjectRefs.some((ref) => ref.environmentId === environmentId),
      );
}

function resolveEnvironmentScope(input: {
  readonly environmentId?: EnvironmentId | null;
  readonly environments?: ReadonlyMap<EnvironmentId, boolean> | null;
  readonly canClearMissingScope?: boolean;
}): EnvironmentId | null {
  const environmentId = input.environmentId ?? null;
  if (environmentId === null || input.environments == null) return environmentId;
  const enabled = input.environments.get(environmentId);
  // An unlisted environment may still be registering, such as a WSL backend at startup.
  if (enabled === undefined) return input.canClearMissingScope ? null : environmentId;
  return enabled ? environmentId : null;
}

export function resolveSidebarEnvironmentScope(input: {
  readonly environmentId: EnvironmentId | null;
  readonly excludedEnvironmentIds: Iterable<EnvironmentId>;
  readonly environments: ReadonlyMap<EnvironmentId, boolean> | null;
  readonly canClearMissingScope: boolean;
}) {
  return {
    environmentId: resolveEnvironmentScope(input),
    excludedEnvironmentIds: new Set(
      Array.from(input.excludedEnvironmentIds).filter(
        (id) => input.environments === null || input.environments.get(id) === true,
      ),
    ),
  };
}

export function hasSidebarEnvironmentFilter(scope: SidebarEnvironmentScope): boolean {
  return scope.environmentId !== null || (scope.excludedEnvironmentIds?.size ?? 0) > 0;
}

/**
 * A scope's environment, its project keys, the groups it shows, and every checkout they own.
 * An archived project, or one with no checkout in the chosen environment, reads as all
 * projects, matching the filter menu. A disabled environment reads as all, and so does an
 * unlisted one once every snapshot has loaded. `environments` is null until the catalog is known.
 */
export function resolveSidebarScope(input: {
  readonly groups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly keys: ReadonlyArray<string>;
  readonly environmentId?: EnvironmentId | null;
  readonly environments?: ReadonlyMap<EnvironmentId, boolean> | null;
  readonly settings?: ProjectGroupingSettings;
  readonly canClearMissingScope?: boolean;
}): ResolvedSidebarScope {
  const environmentId = resolveEnvironmentScope(input);
  const selected = resolveProjectScopeKeySet(input);
  if (selected.size > 0) {
    const environmentGroups = new Set(projectGroupsInEnvironment(input.groups, environmentId));
    for (const group of input.groups) {
      if (group.archived || !environmentGroups.has(group)) selected.delete(group.projectKey);
    }
  }
  const groups =
    selected.size === 0 ? [] : input.groups.filter((group) => selected.has(group.projectKey));
  return {
    environmentId,
    keys: [...selected],
    groups,
    memberKeys:
      groups.length === 0
        ? null
        : new Set(groups.flatMap((group) => group.memberProjectRefs.map(scopedProjectKey))),
  };
}

// Browser history, thread menus and pull-request actions can all ask for the same
// grouping. Keep only the latest settings per immutable project snapshot.
const projectKeyMaps = new WeakMap<
  ReadonlyArray<Project>,
  ProjectGroupingSettings & {
    readonly primaryEnvironmentId: EnvironmentId | null;
    readonly mapping: ReadonlyMap<string, string>;
  }
>();

export function buildPhysicalToLogicalProjectKeyMap(input: {
  projects: ReadonlyArray<Project>;
  settings: ProjectGroupingSettings;
  primaryEnvironmentId: EnvironmentId | null;
}): ReadonlyMap<string, string> {
  const cached = projectKeyMaps.get(input.projects);
  if (
    cached &&
    cached.primaryEnvironmentId === input.primaryEnvironmentId &&
    cached.sidebarProjectGroupingMode === input.settings.sidebarProjectGroupingMode &&
    cached.sidebarProjectGroupingOverrides === input.settings.sidebarProjectGroupingOverrides
  ) {
    return cached.mapping;
  }
  const mapping = new Map<string, string>();
  const groups = buildProjectGroups({
    projects: input.projects,
    settings: input.settings,
    preferredEnvironmentId: input.primaryEnvironmentId,
  });
  for (const group of groups) {
    for (const member of group.members) {
      mapping.set(member.physicalProjectKey, group.key);
    }
  }
  projectKeyMaps.set(input.projects, {
    sidebarProjectGroupingMode: input.settings.sidebarProjectGroupingMode,
    sidebarProjectGroupingOverrides: input.settings.sidebarProjectGroupingOverrides,
    primaryEnvironmentId: input.primaryEnvironmentId,
    mapping,
  });
  return mapping;
}

export function buildSidebarProjectSnapshots(
  input: {
    projects: ReadonlyArray<Project>;
    settings: ProjectGroupingSettings;
    excludedEnvironmentIds?: ReadonlySet<EnvironmentId> | undefined;
    groupScratchProjects?: boolean;
    primaryEnvironmentId: EnvironmentId | null;
    resolveEnvironmentLabel: (environmentId: EnvironmentId) => string | null;
    isDesktopLocalEnvironment?: (environmentId: EnvironmentId) => boolean;
    isWslEnvironment?: (environmentId: EnvironmentId) => boolean;
  },
  resolve: MessageResolver = mSource,
): SidebarProjectSnapshot[] {
  const excluded = input.excludedEnvironmentIds;
  return buildProjectGroups(
    {
      projects: excluded?.size
        ? input.projects.filter((project) => !excluded.has(project.environmentId))
        : input.projects,
      groupScratchProjects: input.groupScratchProjects ?? false,
      settings: input.settings,
      preferredEnvironmentId: input.primaryEnvironmentId,
    },
    resolve,
  ).map((group): SidebarProjectSnapshot => {
    const members = group.members.map(
      ({ physicalProjectKey, project }): SidebarProjectGroupMember => ({
        ...project,
        physicalProjectKey,
        environmentLabel: input.resolveEnvironmentLabel(project.environmentId),
      }),
    );
    const representative =
      members.find(
        (member) =>
          member.environmentId === group.representative.environmentId &&
          member.id === group.representative.id,
      ) ?? members[0]!;

    const hasLocal =
      input.primaryEnvironmentId !== null &&
      members.some((member) => member.environmentId === input.primaryEnvironmentId);
    const hasRemote =
      input.primaryEnvironmentId !== null
        ? members.some((member) => member.environmentId !== input.primaryEnvironmentId)
        : false;
    const remoteMembers = members.filter(
      (member) =>
        input.primaryEnvironmentId !== null && member.environmentId !== input.primaryEnvironmentId,
    );
    const remoteEnvironmentLabels = remoteMembers
      .flatMap((member) => (member.environmentLabel ? [member.environmentLabel] : []))
      .filter((label, index, labels) => labels.indexOf(label) === index);
    const isDesktopLocal = input.isDesktopLocalEnvironment ?? (() => false);
    const isWsl = input.isWslEnvironment ?? (() => false);
    const allRemoteMembersAreDesktopLocal =
      remoteMembers.length > 0 &&
      remoteMembers.every((member) => isDesktopLocal(member.environmentId));
    const allRemoteMembersAreWsl =
      remoteMembers.length > 0 && remoteMembers.every((member) => isWsl(member.environmentId));

    return {
      ...representative,
      projectKey: group.key,
      displayName: group.label,
      groupedProjectCount: members.length,
      environmentPresence:
        hasLocal && hasRemote ? "mixed" : hasRemote ? "remote-only" : "local-only",
      allRemoteMembersAreDesktopLocal,
      allRemoteMembersAreWsl,
      memberProjects: members,
      memberProjectRefs: group.memberProjectRefs,
      remoteEnvironmentLabels,
      pinned: group.pinned,
      archived: group.archived,
      offline: group.offline,
    };
  });
}

export function buildSidebarProjectPickerEntries(input: {
  groups: ReadonlyArray<SidebarProjectSnapshot>;
  preferredProjectRef: ScopedProjectRef | null;
  environmentScope?: SidebarEnvironmentScope;
  /** Moves an entry off a machine that has no provider when another of its machines has one. */
  hasReadyProvider?: (project: SidebarProjectGroupMember) => boolean | null;
}) {
  const { preferredProjectRef, environmentScope } = input;
  const entries = input.groups.flatMap((group): SidebarProjectPickerEntry[] => {
    const members = group.memberProjects.filter(
      (member) =>
        isPickableProjectMember(member) &&
        (environmentScope === undefined ||
          isInSidebarEnvironmentScope(environmentScope, member.environmentId)),
    );
    const isPreferred = preferredProjectRef
      ? group.memberProjectRefs.some(
          (projectRef) =>
            projectRef.environmentId === preferredProjectRef.environmentId &&
            projectRef.projectId === preferredProjectRef.projectId,
        )
      : false;
    const preferredProject = preferredProjectRef
      ? (members.find(
          (project) =>
            project.environmentId === preferredProjectRef.environmentId &&
            project.id === preferredProjectRef.projectId,
        ) ??
        selectGroupDefaultProject(
          members.filter((project) => project.environmentId === preferredProjectRef.environmentId),
        ))
      : null;
    const defaultProject =
      preferredProject ??
      members.find(
        (project) => project.environmentId === group.environmentId && project.id === group.id,
      ) ??
      selectGroupDefaultProject(members);
    if (!defaultProject) return [];
    const targetProject = input.hasReadyProvider
      ? selectProjectWithProvider(defaultProject, members, input.hasReadyProvider)
      : defaultProject;

    return [{ group, targetProject, isPreferred }];
  });
  // The current project leads, even ahead of pinned projects.
  const preferred = entries.find((entry) => entry.isPreferred);
  if (!preferred) return entries;
  return [preferred, ...entries.filter((entry) => entry !== preferred)];
}
