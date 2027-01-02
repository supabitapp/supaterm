import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import { resolveScopedNewThreadProjectRef } from "./components/Sidebar.logic";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectPickerEntries,
  buildSidebarProjectSnapshots,
  hasSidebarEnvironmentFilter,
  isInSidebarScope,
  resolveSidebarEnvironmentScope,
  resolveSidebarScope,
  resolveSidebarProjectScopeKeys,
  filterSidebarProjectScopeKeysByEnvironment,
} from "./sidebarProjectGrouping";
import type { Project } from "./types";

const primaryEnvironmentId = EnvironmentId.make("env-primary");
const remoteEnvironmentId = EnvironmentId.make("env-remote");
const repositoryIdentity = {
  canonicalKey: "github.com/example/shared-repo",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/example/shared-repo.git",
  },
};
const knownEnvironments = new Map([
  [primaryEnvironmentId, true],
  [remoteEnvironmentId, true],
]);
const defaultGroupingSettings = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: ProjectId.make("project-1"),
    environmentId: primaryEnvironmentId,
    title: "shared-repo",
    workspaceRoot: "/tmp/shared-repo",
    repositoryIdentity: null,
    defaultModelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5-codex",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("environment grouping", () => {
  it("keeps each chosen project once and drops projects that are gone", () => {
    const first = makeProject({ id: ProjectId.make("first"), workspaceRoot: "/first" });
    const second = makeProject({ id: ProjectId.make("second"), workspaceRoot: "/second" });
    const groups = buildSidebarProjectSnapshots({
      projects: [first, second],
      groupScratchProjects: true,
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const keys = groups.map((group) => group.projectKey);
    expect(keys).toHaveLength(2);

    expect(
      resolveSidebarProjectScopeKeys({
        groups,
        keys: [keys[1]!, keys[0]!, keys[1]!, "gone"],
        canClearMissingScope: true,
      }),
    ).toEqual([keys[1], keys[0]]);
    expect(
      resolveSidebarProjectScopeKeys({
        groups,
        keys: [keys[0]!, "gone"],
        canClearMissingScope: false,
      }),
    ).toEqual([keys[0], "gone"]);
  });

  it("reads an archived project's scope as all projects", () => {
    const open = makeProject({ id: ProjectId.make("open"), workspaceRoot: "/open" });
    const archived = makeProject({
      id: ProjectId.make("archived"),
      workspaceRoot: "/archived",
      archivedAt: "2026-01-01T00:00:00.000Z",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [open, archived],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const [openKey, archivedKey] = [open, archived].map(
      (project) => groups.find((group) => group.id === project.id)!.projectKey,
    );

    expect(resolveSidebarScope({ groups, keys: [archivedKey!] })).toEqual({
      environmentId: null,
      keys: [],
      groups: [],
      memberKeys: null,
    });
    expect(
      resolveSidebarScope({ groups, keys: [archivedKey!, openKey!] }).groups.map(
        (group) => group.projectKey,
      ),
    ).toEqual([openKey]);
  });

  it("scopes threads and project choices to the chosen environment", () => {
    const local = makeProject({ id: ProjectId.make("local"), workspaceRoot: "/local" });
    const sharedLocal = makeProject({
      id: ProjectId.make("shared-local"),
      workspaceRoot: "/shared",
      repositoryIdentity,
    });
    const sharedRemote = makeProject({
      id: ProjectId.make("shared-remote"),
      environmentId: remoteEnvironmentId,
      workspaceRoot: "/shared",
      repositoryIdentity,
    });
    const remoteOther = makeProject({
      id: ProjectId.make("remote-other"),
      environmentId: remoteEnvironmentId,
      workspaceRoot: "/remote-other",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [local, sharedLocal, sharedRemote, remoteOther],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const [localKey, sharedKey] = [local, sharedLocal].map(
      (project) => groups.find((group) => group.id === project.id)!.projectKey,
    );
    const resolve = (
      keys: string[],
      environmentId: EnvironmentId,
      canClearMissingScope = true,
      environments: ReadonlyMap<EnvironmentId, boolean> | null = knownEnvironments,
    ) => resolveSidebarScope({ groups, keys, environmentId, environments, canClearMissingScope });

    const remoteOnly = resolve([], remoteEnvironmentId);
    expect(remoteOnly.environmentId).toBe(remoteEnvironmentId);
    expect(isInSidebarScope(remoteOnly, remoteEnvironmentId, sharedRemote.id)).toBe(true);
    expect(isInSidebarScope(remoteOnly, remoteEnvironmentId, remoteOther.id)).toBe(true);
    expect(isInSidebarScope(remoteOnly, primaryEnvironmentId, local.id)).toBe(false);

    for (const canClearMissingScope of [true, false]) {
      expect(resolve([localKey!], remoteEnvironmentId, canClearMissingScope)).toMatchObject({
        environmentId: remoteEnvironmentId,
        keys: [],
        memberKeys: null,
      });
    }

    const sharedOnRemote = resolve([localKey!, sharedKey!], remoteEnvironmentId);
    expect(sharedOnRemote.keys).toEqual([sharedKey]);
    expect(isInSidebarScope(sharedOnRemote, remoteEnvironmentId, sharedRemote.id)).toBe(true);
    expect(isInSidebarScope(sharedOnRemote, remoteEnvironmentId, remoteOther.id)).toBe(false);
    expect(isInSidebarScope(sharedOnRemote, primaryEnvironmentId, sharedLocal.id)).toBe(false);

    const unlistedEnvironmentId = EnvironmentId.make("env-unlisted");
    expect(resolve([], unlistedEnvironmentId, true).environmentId).toBeNull();
    expect(resolve([], unlistedEnvironmentId, false).environmentId).toBe(unlistedEnvironmentId);
    expect(resolve([], unlistedEnvironmentId, true, null).environmentId).toBe(
      unlistedEnvironmentId,
    );
    const toggledEnvironmentId = EnvironmentId.make("env-toggled");
    for (const enabled of [true, false]) {
      expect(
        resolve([], toggledEnvironmentId, false, new Map([[toggledEnvironmentId, enabled]]))
          .environmentId,
      ).toBe(enabled ? toggledEnvironmentId : null);
    }
  });

  it("reuses a grouping index only for the same project snapshot and grouping inputs", () => {
    const projects = [
      makeProject({ repositoryIdentity }),
      makeProject({ repositoryIdentity, environmentId: remoteEnvironmentId }),
    ];
    const input = { projects, settings: defaultGroupingSettings, primaryEnvironmentId };
    const initial = buildPhysicalToLogicalProjectKeyMap(input);
    expect(new Set(initial.values()).size).toBe(1);
    expect(buildPhysicalToLogicalProjectKeyMap({ ...input, settings: { ...input.settings } })).toBe(
      initial,
    );
    const split = buildPhysicalToLogicalProjectKeyMap({
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingMode: "separate" },
    });
    expect(new Set(split.values()).size).toBe(2);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...input, projects: projects.slice(0, 1) }).size,
    ).toBe(1);
    const current = buildPhysicalToLogicalProjectKeyMap(input);
    const differentOptions = {
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingOverrides: {} },
    };
    const changed = buildPhysicalToLogicalProjectKeyMap(differentOptions);
    expect(changed).not.toBe(current);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...differentOptions, primaryEnvironmentId: null }),
    ).not.toBe(changed);
  });

  it("keeps the project when switching hosts through an empty selection", () => {
    const input = {
      projects: [
        makeProject({ repositoryIdentity }),
        makeProject({ environmentId: remoteEnvironmentId, repositoryIdentity }),
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    };
    const environmentIds = [primaryEnvironmentId, remoteEnvironmentId];
    const groups = buildSidebarProjectSnapshots({
      ...input,
      excludedEnvironmentIds: new Set([remoteEnvironmentId]),
    });
    const keys = [groups[0]!.projectKey];
    const change = { groups, keys, environmentIds, settings: defaultGroupingSettings };
    expect(
      filterSidebarProjectScopeKeysByEnvironment({
        ...change,
        excludedEnvironmentIds: new Set([primaryEnvironmentId]),
      }),
    ).toEqual([]);
    const empty = new Set(environmentIds);
    const saved = filterSidebarProjectScopeKeysByEnvironment({
      ...change,
      excludedEnvironmentIds: empty,
    });
    expect(saved).toEqual(keys);
    const hidden = buildSidebarProjectSnapshots({ ...input, excludedEnvironmentIds: empty });
    const remoteOnly = new Set([primaryEnvironmentId]);
    const restored = filterSidebarProjectScopeKeysByEnvironment({
      ...change,
      groups: hidden,
      keys: saved,
      excludedEnvironmentIds: remoteOnly,
    });
    const scope = resolveSidebarScope({
      groups: buildSidebarProjectSnapshots({ ...input, excludedEnvironmentIds: remoteOnly }),
      keys: restored,
    });
    expect(scope.keys).toEqual(keys);
    expect(scope.memberKeys).toEqual(new Set(["env-remote:project-1"]));
  });

  it("uses only visible, active checkouts when opening a new thread in a grouped repository", () => {
    const identity = { ...repositoryIdentity, rootPath: "/tmp/shared-repo" };
    const local = makeProject({ repositoryIdentity: identity });
    const archived = makeProject({
      id: ProjectId.make("remote-archived"),
      environmentId: remoteEnvironmentId,
      workspaceRoot: "/tmp/shared-repo/archived",
      repositoryIdentity: identity,
      archivedAt: "2026-01-01T00:00:00.000Z",
    });
    const remote = makeProject({
      id: ProjectId.make("remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity: identity,
    });
    const subfolder = makeProject({
      ...remote,
      id: ProjectId.make("remote-subfolder"),
      workspaceRoot: "/tmp/shared-repo/app",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [local, archived, subfolder, remote],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const localRef = scopeProjectRef(local.environmentId, local.id);
    const remoteRef = scopeProjectRef(remote.environmentId, remote.id);
    const archivedRef = scopeProjectRef(archived.environmentId, archived.id);
    const subfolderRef = scopeProjectRef(subfolder.environmentId, subfolder.id);
    const remoteOnly = { environmentId: remoteEnvironmentId };
    const checkouts = [
      { preferred: localRef, scope: remoteOnly, target: remoteRef },
      { preferred: archivedRef, scope: remoteOnly, target: remoteRef },
      { preferred: subfolderRef, scope: remoteOnly, target: subfolderRef },
      { preferred: subfolderRef, scope: { environmentId: null }, target: subfolderRef },
      {
        preferred: localRef,
        scope: { environmentId: null, excludedEnvironmentIds: new Set([primaryEnvironmentId]) },
        target: remoteRef,
      },
      {
        preferred: localRef,
        scope: { environmentId: null, excludedEnvironmentIds: new Set(knownEnvironments.keys()) },
        target: null,
      },
    ];
    for (const { preferred, scope, target } of checkouts) {
      const entries = buildSidebarProjectPickerEntries({
        groups,
        preferredProjectRef: preferred,
        environmentScope: scope,
      });
      expect(resolveScopedNewThreadProjectRef(entries)).toEqual(target);
      expect(
        entries.map(({ targetProject }) =>
          scopeProjectRef(targetProject.environmentId, targetProject.id),
        ),
      ).toEqual(target ? [target] : []);
    }
  });

  it("reads exclusions for disabled and removed machines as all environments", () => {
    const disabled = EnvironmentId.make("env-disabled");
    const removed = EnvironmentId.make("env-removed");
    const resolve = (excludedEnvironmentIds: EnvironmentId[]) =>
      resolveSidebarEnvironmentScope({
        environmentId: null,
        excludedEnvironmentIds,
        environments: new Map([...knownEnvironments, [disabled, false]]),
        canClearMissingScope: true,
      });

    expect(hasSidebarEnvironmentFilter(resolve([disabled, removed]))).toBe(false);
    expect(resolve([remoteEnvironmentId, disabled, removed]).excludedEnvironmentIds).toEqual(
      new Set([remoteEnvironmentId]),
    );
  });

  it("keeps saved scope order while showing pinned projects first and resolving scratch aliases", () => {
    const groups = buildSidebarProjectSnapshots({
      projects: [
        makeProject(),
        makeProject({ id: ProjectId.make("scratch"), workspaceRoot: "/scratch", isScratch: true }),
        makeProject({
          id: ProjectId.make("pin"),
          workspaceRoot: "/pin",
          pinnedAt: "2026-01-01T00:00:00Z",
        }),
        makeProject({
          id: ProjectId.make("old"),
          workspaceRoot: "/old",
          archivedAt: "2026-01-01T00:00:00Z",
        }),
      ],
      groupScratchProjects: true,
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const scratch = groups.find((group) => group.isScratch)!;
    const keys = [
      "missing",
      "env-primary:/scratch",
      "env-primary:/old",
      "env-primary:/pin",
      scratch.projectKey,
    ];
    const scope = resolveSidebarProjectScope({ groups, keys });
    expect(scope.projectScopeKeys).toEqual(["missing", scratch.projectKey, "env-primary:/pin"]);
    expect(scope.projectGroups.map((group) => group.id)).toEqual(["pin", "scratch"]);
    expect(
      resolveSidebarProjectScope({ groups, keys, canClearMissingScope: true }).projectScopeKeys,
    ).toEqual([scratch.projectKey, "env-primary:/pin"]);
  });

  it("dedupes stale project rows before logical grouping", () => {
    const staleWithoutRepositoryIdentity = makeProject({
      id: ProjectId.make("project-stale"),
      repositoryIdentity: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const canonical = makeProject({
      id: ProjectId.make("project-canonical"),
      repositoryIdentity,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const remote = makeProject({
      id: ProjectId.make("project-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });

    const snapshots = buildSidebarProjectSnapshots({
      projects: [staleWithoutRepositoryIdentity, canonical, remote],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) =>
        environmentId === remoteEnvironmentId ? "remote" : "primary",
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.projectKey).toBe(repositoryIdentity.canonicalKey);
    expect(snapshots[0]?.memberProjects.map((project) => project.id)).toEqual([
      canonical.id,
      remote.id,
    ]);
    expect(snapshots[0]?.memberProjectRefs).toEqual([
      {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
      { environmentId: primaryEnvironmentId, projectId: canonical.id },
      { environmentId: remoteEnvironmentId, projectId: remote.id },
    ]);

    const [pickerEntry] = buildSidebarProjectPickerEntries({
      groups: snapshots,
      preferredProjectRef: {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
    });
    expect(pickerEntry?.isPreferred).toBe(true);
    expect(pickerEntry?.targetProject.id).toBe(canonical.id);
  });

  it("keeps the current environment when available and falls back otherwise", () => {
    const currentPrimary = makeProject({ repositoryIdentity });
    const currentRemote = makeProject({
      id: ProjectId.make("current-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });
    const destinationRepositoryIdentity = {
      canonicalKey: "github.com/example/destination",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example/destination.git",
      },
    };
    const destinationPrimary = makeProject({
      id: ProjectId.make("destination-primary"),
      title: "destination",
      workspaceRoot: "/tmp/destination",
      repositoryIdentity: destinationRepositoryIdentity,
    });
    const destinationRemoteIdentity = {
      ...destinationRepositoryIdentity,
      rootPath: "/remote/destination",
    };
    const destinationRemoteSubfolder = makeProject({
      id: ProjectId.make("destination-remote-subfolder"),
      environmentId: remoteEnvironmentId,
      title: "destination-app",
      workspaceRoot: "/remote/destination/app",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const destinationRemote = makeProject({
      id: ProjectId.make("destination-remote"),
      environmentId: remoteEnvironmentId,
      title: "destination",
      workspaceRoot: "/remote/destination",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const fallbackPrimary = makeProject({
      id: ProjectId.make("fallback-primary"),
      title: "fallback",
      workspaceRoot: "/tmp/fallback",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [
        currentPrimary,
        currentRemote,
        destinationPrimary,
        destinationRemoteSubfolder,
        destinationRemote,
        fallbackPrimary,
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });

    const entries = buildSidebarProjectPickerEntries({
      groups,
      preferredProjectRef: {
        environmentId: remoteEnvironmentId,
        projectId: currentRemote.id,
      },
    });
    const destination = entries.find(
      (entry) => entry.group.projectKey === destinationRepositoryIdentity.canonicalKey,
    );
    const fallback = entries.find((entry) => entry.group.displayName === "fallback");

    expect(destination?.targetProject).toMatchObject({
      environmentId: remoteEnvironmentId,
      id: destinationRemote.id,
    });
    expect(fallback?.targetProject).toMatchObject({
      environmentId: primaryEnvironmentId,
      id: fallbackPrimary.id,
    });
  });
});
