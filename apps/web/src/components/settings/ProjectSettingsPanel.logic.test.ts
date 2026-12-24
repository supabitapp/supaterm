import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";

import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import type { Project } from "../../types";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";

const localEnvironmentId = EnvironmentId.make("local");
const remoteEnvironmentId = EnvironmentId.make("remote");
const customIcon = { kind: "lucide", name: "cloud", color: "red" } as const;

function makeProject(environmentId: EnvironmentId, overrides: Partial<Project> = {}): Project {
  return {
    environmentId,
    id: ProjectId.make(`${environmentId}-project`),
    title: "repo",
    workspaceRoot: `/${environmentId}/repo`,
    repositoryIdentity: {
      canonicalKey: "github.com/owner/repo",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/owner/repo.git",
      },
      provider: SourceControlProviderKind.make("github"),
      owner: "owner",
      name: "repo",
      displayName: "owner/repo",
    },
    defaultModelSelection: null,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function projectGroup(projects: Project[]) {
  return buildSidebarProjectSnapshots({
    projects,
    settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
    primaryEnvironmentId: localEnvironmentId,
    resolveEnvironmentLabel: (id) => id,
  })[0]!;
}

describe("scopeProjectSettingsGroup", () => {
  it.each([[remoteEnvironmentId, "local-project"]])(
    "uses the complete selected checkout identity for %s/%s",
    (environmentId, id) => {
      const local = makeProject(localEnvironmentId, { projectIcon: customIcon });
      const selected = makeProject(environmentId, {
        id: ProjectId.make(id),
        title: "Selected checkout",
        workspaceRoot: "/selected/repo",
        faviconPath: "selected.svg",
        projectIcon: null,
      });
      const group = projectGroup([local, selected]);
      const members = group.memberProjects.filter(
        (member) => member.environmentId === selected.environmentId && member.id === selected.id,
      );
      const scoped = scopeProjectSettingsGroup(group, members);

      expect(scoped).toMatchObject(selected);
      expect(scoped.memberProjects).toBe(members);
      expect(scoped.memberProjects).toMatchObject([selected]);
      expect(group).toMatchObject(local);
    },
  );

  it.each([1, 2])("names a scope of %i renamed checkouts after its own members", (count) => {
    const local = makeProject(localEnvironmentId, { title: "My App", hasCustomTitle: true });
    const remotes = Array.from({ length: count }, (_, index) =>
      makeProject(remoteEnvironmentId, {
        id: ProjectId.make(`remote-project-${index}`),
        workspaceRoot: `/remote/repo-${index}`,
        title: "Remote App",
        hasCustomTitle: true,
      }),
    );
    const group = projectGroup([local, ...remotes]);
    const members = group.memberProjects.filter(
      (member) => member.environmentId === remoteEnvironmentId,
    );

    expect(group.displayName).toBe("owner/repo");
    expect(scopeProjectSettingsGroup(group, members).displayName).toBe("Remote App");
    expect(scopeProjectSettingsGroup(group, group.memberProjects).displayName).toBe("owner/repo");
  });
});
