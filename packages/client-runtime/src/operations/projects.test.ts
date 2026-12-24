import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";

import {
  availableScratchWorkspaceRoot,
  findExistingAddProject,
  getCloneDestinationForPickedFolder,
  getCloneDestinationPath,
  getCloneDirectoryLeafName,
  getCloneDirectoryName,
  getCloneDirectoryPath,
  normalizePastedCloneUrl,
} from "./projects.ts";
import type { EnvironmentProject } from "../state/models.ts";
import { v2Project } from "../state/orchestrationV2TestFixtures.ts";

describe("scratch project availability", () => {
  const environmentId = EnvironmentId.make("local");
  const project = { ...v2Project, environmentId, workspaceRoot: "/scratch" };
  const input = {
    environmentId,
    serverConfig: { scratchWorkspaceRoot: "/scratch/" },
    projects: [project],
  };

  it.each(["connected", "available", "offline", "connecting", "reconnecting", "error"] as const)(
    "keeps an existing scratch project selectable while %s",
    (connectionPhase) => {
      expect(availableScratchWorkspaceRoot({ ...input, connectionPhase })).toBe("/scratch/");
    },
  );

  it("requires a connection to create the scratch project for the first time", () => {
    expect(
      availableScratchWorkspaceRoot({ ...input, projects: [], connectionPhase: "offline" }),
    ).toBeNull();
    expect(
      availableScratchWorkspaceRoot({ ...input, projects: [], connectionPhase: "connected" }),
    ).toBe("/scratch/");
  });

  it("does not use another environment's scratch project", () => {
    expect(
      availableScratchWorkspaceRoot({
        ...input,
        environmentId: EnvironmentId.make("other"),
        connectionPhase: "offline",
      }),
    ).toBeNull();
  });

  it("requires the configured scratch root rather than a matching project title", () => {
    expect(
      availableScratchWorkspaceRoot({
        ...input,
        projects: [{ ...project, title: "No project", workspaceRoot: "/other" }],
        connectionPhase: "offline",
      }),
    ).toBeNull();
    expect(
      availableScratchWorkspaceRoot({ ...input, serverConfig: null, connectionPhase: "offline" }),
    ).toBeNull();
  });
});

describe("add project shared logic", () => {
  it("routes owner/repository shorthand to GitHub over HTTPS", () => {
    expect(normalizePastedCloneUrl("imputnet/helium")).toBe(
      "https://github.com/imputnet/helium.git",
    );
    expect(normalizePastedCloneUrl("  supabitapp/supacode-next  ")).toBe(
      "https://github.com/supabitapp/supacode-next.git",
    );
  });

  it("keeps explicit clone URLs and local paths unchanged", () => {
    expect(normalizePastedCloneUrl("https://gitlab.com/group/project.git")).toBe(
      "https://gitlab.com/group/project.git",
    );
    expect(normalizePastedCloneUrl("git@github.com:owner/repo.git")).toBe(
      "git@github.com:owner/repo.git",
    );
    expect(normalizePastedCloneUrl("group/subgroup/project")).toBe("group/subgroup/project");
    expect(normalizePastedCloneUrl("/srv/git/repo.git")).toBe("/srv/git/repo.git");
    for (const gitlabProject of [
      "https://gitlab.com/groups/gitlab-org/-/epics/7023",
      "https://gitlab.com/acme/tools/src/branch/worker.git",
      "https://scm.example.test/acme/tools/src/branch/worker.git",
      "https://scm.example.test/acme/tools/src/branch/worker",
      "https://scm.example.test/team/repo/src/branch/main/-/README.md",
      "https://forgejo.example.test/a/b/src/branch/mount/team/repo.git",
    ]) {
      expect(normalizePastedCloneUrl(gitlabProject)).toBe(gitlabProject);
    }
  });

  it("clones the repository when given a page URL copied from the browser", () => {
    for (const [pageUrl, pageRoute, repository] of [
      ["https://github.com/supabitapp/supaterm/tree/main", "/tree/", "supaterm"],
      ["https://gitlab.com/gitlab-org/gitlab-runner/-/tree/main", "/-/", "gitlab-runner"],
      ["https://git.cafe/supabitapp/supaterm/tree/main", "/tree/", "supaterm"],
      ["https://gitlab.example.test/g/p/-/blob/main/src/branch/x", "/-/", "p"],
      ["https://code.company.test/g/p/-/tree/main", "/-/", "p"],
      ["https://github.com/supabitapp/supaterm/tree/release.git", "/tree/", "supaterm"],
      ["https://github.com/pingdotgg/pull/pull/3/files", "/pull/pull", "pull"],
    ] as const) {
      const cloneUrl = normalizePastedCloneUrl(pageUrl);
      expect(cloneUrl).not.toContain(pageRoute);
      expect(getCloneDirectoryName(cloneUrl)).toBe(repository);
    }
    expect(
      normalizePastedCloneUrl("https://alice:example@bitbucket.org/workspace/repo/src/master/"),
    ).toBe("https://alice:example@bitbucket.org/workspace/repo");

    for (const [pageUrl, repositoryUrl] of [
      [
        "https://bitbucket.org/workspace/repo/pull-requests/5",
        "https://bitbucket.org/workspace/repo",
      ],
      [
        "https://bitbucket.org/workspace/repo/commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "https://bitbucket.org/workspace/repo",
      ],
      [
        "https://bitbucket.org/workspace/pull-requests",
        "https://bitbucket.org/workspace/pull-requests",
      ],
      ["https://git.cafe/supabitapp/supaterm/pull/3", "https://git.cafe/supabitapp/supaterm"],
      [
        "https://git.cafe/supabitapp/supaterm/commit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "https://git.cafe/supabitapp/supaterm",
      ],
      ["https://git.cafe/supabitapp/supaterm/issues/3", "https://git.cafe/supabitapp/supaterm"],
      ["https://codeberg.org/owner/repo/releases", "https://codeberg.org/owner/repo"],
      [
        "https://codeberg.org/owner/repo/issues/?state=closed#top",
        "https://codeberg.org/owner/repo",
      ],
      ["https://codeberg.org/owner/repo/src/branch/main/a.md", "https://codeberg.org/owner/repo"],
      ["https://codeberg.org/owner/wiki/issues/3", "https://codeberg.org/owner/wiki"],
      ["https://codeberg.org/owner/releases", "https://codeberg.org/owner/releases"],
      ["https://codeberg.org/user/settings/actions", "https://codeberg.org/user/settings/actions"],
      // Below a mount path this is a repository named `wiki`.
      [
        "https://forgejo.example.test/git/owner/wiki",
        "https://forgejo.example.test/git/owner/wiki",
      ],
    ] as const) {
      expect.soft(normalizePastedCloneUrl(pageUrl)).toBe(repositoryUrl);
    }
  });

  it("clones the repository from any page of a Bitbucket repository", () => {
    for (const page of [
      "src",
      "branches/",
      "branch/feature/login",
      "pull-requests/?state=MERGED",
      "pipelines#latest",
    ]) {
      const cloneUrl = normalizePastedCloneUrl(`https://bitbucket.org/workspace/repo/${page}`);
      expect.soft(cloneUrl, page).toBe("https://bitbucket.org/workspace/repo");
      expect.soft(getCloneDirectoryName(cloneUrl), page).toBe("repo");
    }
    for (const repositoryUrl of [
      "https://bitbucket.org/workspace/downloads",
      "https://bitbucket.org/workspace/repo/wiki",
      "https://bitbucket.org/workspace/workspace/pull-requests/",
      "https://bitbucket.example.test/scm/ops/pipelines",
      "https://bitbucket.example.test/git/scm/pipelines/repo",
    ]) {
      expect.soft(normalizePastedCloneUrl(repositoryUrl)).toBe(repositoryUrl);
    }
  });

  it("derives the clone folder name from any pasted clone URL", () => {
    expect(getCloneDirectoryName("https://github.com/owner/repo.git")).toBe("repo");
    expect(getCloneDirectoryName("https://github.com/owner/repo")).toBe("repo");
    expect(getCloneDirectoryName("https://github.com/owner/repo/")).toBe("repo");
    expect(getCloneDirectoryName("git@github.com:owner/repo.git")).toBe("repo");
    expect(getCloneDirectoryName("ssh://git@github.com:22/owner/repo.git")).toBe("repo");
    expect(getCloneDirectoryName("https://user@bitbucket.org/owner/repo.git")).toBe("repo");
    expect(getCloneDirectoryName("https://dev.azure.com/org/project/_git/repo")).toBe("repo");
    expect(getCloneDirectoryName("https://github.com/owner/repo.git?ref=main#readme")).toBe("repo");
    expect(getCloneDirectoryName("/srv/git/repo.git")).toBe("repo");
    expect(getCloneDirectoryName("C:\\src\\repo.git")).toBe("repo");
    expect(getCloneDirectoryName("git@github.com:repo.git")).toBe("repo");
    expect(getCloneDirectoryName("git@forge.example:team/spec#2026.git")).toBe("spec#2026");
    expect(getCloneDirectoryName("forge.example:team#1/spec.git")).toBe("spec");
    expect(getCloneDirectoryName("ssh://git@forge.example/team#1/spec#2026.git")).toBe("spec#2026");
    expect(
      getCloneDirectoryName("ssh://git@forge.example:2222/team#1/spec#2026.git?ref=main"),
    ).toBe("spec#2026");
    expect(getCloneDirectoryName("ssh://git@forge.example/repos#2026/..")).toBe("");
    expect(getCloneDirectoryName("ssh://git@forge.example/repos#2026/...git")).toBe("");
    expect(getCloneDirectoryPath("ssh://git@forge.example/repos#2026/..", true)).toBe("");
    expect(getCloneDirectoryName("  https://github.com/owner/repo.git  ")).toBe("repo");
    expect(getCloneDirectoryName("/srv/git/firmware#2.git")).toBe("firmware#2");
    expect(getCloneDirectoryName("~/git/what?.git")).toBe("what?");
    expect(getCloneDirectoryName("../firmware#2.git")).toBe("firmware#2");
    expect(getCloneDirectoryName("C:\\src\\firmware#2.git")).toBe("firmware#2");
    expect(getCloneDirectoryName("github.com:owner/repo.git?ref=main")).toBe("repo");
  });

  it("lays clone folders out like ghq only when asked, and only when the URL is safe", () => {
    expect(getCloneDirectoryPath("git@github.com:owner/repo.git", false)).toBe("repo");
    expect(getCloneDirectoryPath("git@github.com:owner/repo.git", true)).toBe(
      "github.com/owner/repo",
    );
    expect(getCloneDirectoryPath("ssh://git@gitlab.com:2222/group/sub/repo.git", true)).toBe(
      "gitlab.com/group/sub/repo",
    );
    expect(getCloneDirectoryPath("https://github.com/owner/../../repo", true)).toBe("repo");
    expect(getCloneDirectoryPath("/srv/git/repo.git", true)).toBe("repo");
    expect(
      getCloneDirectoryPath(
        "git@ssh.dev.azure.com:v3/org/Project/My%20Repo",
        false,
        "Project/My Repo",
      ),
    ).toBe("My Repo");
    expect(
      getCloneDirectoryLeafName(
        "git@ssh.dev.azure.com:v3/org/Project/My%20Repo",
        true,
        "Project/My Repo",
      ),
    ).toBe("My%20Repo");
    expect(
      getCloneDestinationPath(
        "C:\\Users\\me\\ghq",
        getCloneDirectoryPath("git@github.com:owner/repo.git", true),
      ),
    ).toBe("C:\\Users\\me\\ghq\\github.com\\owner\\repo");
  });

  it("resolves a native-picker folder like an in-app clone selection", () => {
    const pick = (pickedPath: string, caseSensitive = true) =>
      getCloneDestinationForPickedFolder({
        pickedPath,
        cloneDirectoryName: "repo",
        caseSensitive,
      });

    expect(pick("/Users/me/code")).toBe("/Users/me/code/repo");
    expect(pick("/Users/me/code/")).toBe("/Users/me/code/repo");
    expect(pick("/Users/me/repo")).toBe("/Users/me/repo/");
    expect(pick("/Users/me/Repo")).toBe("/Users/me/Repo/repo");
    expect(pick("C:\\Projects\\Repo", false)).toBe("C:\\Projects\\Repo\\");
    expect(pick("C:\\Projects", false)).toBe("C:\\Projects\\repo");
    expect(pick("/")).toBe("/repo");
  });

  it("finds existing projects by normalized path in the target environment", () => {
    const env = EnvironmentId.make("env");
    const other = EnvironmentId.make("other");
    const projects: EnvironmentProject[] = [
      {
        environmentId: other,
        id: ProjectId.make("same-path-other-env"),
        title: "Other",
        workspaceRoot: "/repo",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
      },
      {
        environmentId: env,
        id: ProjectId.make("project"),
        title: "Repo",
        workspaceRoot: "/repo/",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
      },
    ];

    expect(findExistingAddProject({ projects, environmentId: env, path: "/repo" })?.id).toBe(
      "project",
    );
  });
});
