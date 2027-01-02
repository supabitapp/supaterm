import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  matchComposerEnvironmentItems,
  matchComposerProjectItems,
  matchComposerThreadItems,
  type ComposerEnvironmentCandidate,
  type ComposerThreadCandidate,
} from "./composerThreadItems.ts";
import { settleComposerSearch } from "./composerEditor/triggerContinuation.ts";
import { makeThreadOpenLedger } from "./state/threadSearch.ts";

const environmentId = EnvironmentId.make("env-composer");

const project = {
  id: ProjectId.make("common"),
  environmentId,
  title: "Common library",
  workspaceRoot: "/work/Shared code",
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

it("references projects by their host folder, leaving out other machines, archives and scratch", () => {
  const projects = [
    project,
    { ...project, id: ProjectId.make("remote"), environmentId: EnvironmentId.make("other") },
    { ...project, id: ProjectId.make("archived"), archivedAt: "2026-10-01T00:00:00.000Z" },
    { ...project, id: ProjectId.make("scratch"), isScratch: true as const },
  ];
  const expected = [
    {
      id: "project:env-composer:common",
      type: "path",
      path: "/work/Shared code",
      project,
      label: "Common library",
      description: "/work/Shared code",
    },
  ];
  expect(matchComposerProjectItems({ projects, environmentId, query: " COMMON " })).toEqual(
    expected,
  );
  expect(matchComposerProjectItems({ projects, environmentId, query: "shared" })).toEqual(expected);
  expect(matchComposerProjectItems({ projects, environmentId, query: "" })).toEqual([]);
  expect(matchComposerProjectItems({ projects, environmentId, query: "missing" })).toEqual([]);

  const crowded = [
    ...["web-a", "web-b", "web-c", "web-d", "web-e"].map((name) => ({
      ...project,
      id: ProjectId.make(name),
      title: name,
      workspaceRoot: `/work/${name}`,
    })),
    { ...project, id: ProjectId.make("web"), title: "Web", workspaceRoot: "/work/site" },
    { ...project, id: ProjectId.make("folder"), title: "Site", workspaceRoot: "/work/web" },
  ];
  expect(
    matchComposerProjectItems({ projects: crowded, environmentId, query: "web" }).map(
      (item) => item.label,
    ),
  ).toEqual(["Web", "Site", "web-a", "web-b", "web-c"]);
});

function shell(
  id: string,
  title: string,
  overrides: Partial<ComposerThreadCandidate> = {},
): ComposerThreadCandidate {
  return {
    environmentId,
    id: ThreadId.make(id),
    title,
    branch: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    latestUserMessageAt: null,
    opens: null,
    archivedAt: null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    ...overrides,
  };
}

it("ranks thread mentions like the palette and leaves out subagent, remote-delegate, and departed threads", () => {
  const delegatedFrom = {
    environmentId: EnvironmentId.make("env-parent"),
    threadId: ThreadId.make("parent"),
    title: "Model task",
  };
  const { active: items } = matchComposerThreadItems({
    projects: [],
    threadOpens: makeThreadOpenLedger(),
    shells: [
      shell("newer-mid-word", "Remodel the settings page", {
        updatedAt: "2026-10-20T00:00:00.000Z",
      }),
      shell("word", "Fix model picker"),
      shell("subagent", "Model review", {
        lineage: {
          rootThreadId: ThreadId.make("word"),
          parentThreadId: ThreadId.make("word"),
          relationshipToParent: "subagent",
        },
      }),
      shell("remote-delegate", "Model task", { delegatedFrom }),
      shell("left-by-parent", "Remodel the kitchen", { delegatedFrom, parentMoved: true }),
      shell("done-left-by-parent", "Model kitchen", {
        delegatedFrom,
        parentMoved: true,
        doneOverride: "done",
      }),
      shell("departed", "Model handoff", {
        handoff: {
          handoffId: "h-1",
          state: "departed",
          environmentId: EnvironmentId.make("env-dest"),
          label: "Dest",
          threadId: ThreadId.make("dest"),
        },
      }),
      shell("other-environment", "Model docs", { environmentId: EnvironmentId.make("env-other") }),
    ],
    environmentId,
    linkedEnvironments: new Map(),
    excludeThreadId: null,
    query: "model",
    now: Date.parse("2026-10-23T00:00:00.000Z"),
  });
  expect(items.map((item) => item.record.threadId)).toEqual([
    "word",
    "newer-mid-word",
    "left-by-parent",
  ]);
});

it("also offers threads on linked machines, naming the machine, but no other machine's", () => {
  const vps = EnvironmentId.make("env-vps");
  const remoteProject = { ...project, environmentId: vps, title: "Remote library" };
  const { active: items } = matchComposerThreadItems({
    projects: [project, remoteProject],
    threadOpens: makeThreadOpenLedger(),
    shells: [
      shell("here", "Deploy script", { projectId: project.id }),
      shell("there", "Deploy script", { environmentId: vps, projectId: remoteProject.id }),
      shell("unlinked", "Deploy notes", { environmentId: EnvironmentId.make("env-unlinked") }),
    ],
    environmentId,
    linkedEnvironments: new Map([[vps, "Hetzner VPS"]]),
    excludeThreadId: null,
    query: "deploy",
    now: Date.parse("2026-10-23T00:00:00.000Z"),
  });
  expect(items.map((item) => item.project)).toEqual([project, remoteProject]);
  expect(
    items.map(({ record, description }) => ({
      environmentId: record.environmentId,
      threadId: record.threadId,
      description,
    })),
  ).toEqual([
    { environmentId, threadId: "here", description: "Thread" },
    { environmentId: vps, threadId: "there", description: "Thread on Hetzner VPS" },
  ]);

  const { active: sameIdItems } = matchComposerThreadItems({
    projects: [],
    threadOpens: makeThreadOpenLedger(),
    shells: [
      shell("same", "Deploy script"),
      shell("same", "Deploy script", { environmentId: vps }),
    ],
    environmentId,
    linkedEnvironments: new Map([[vps, "Hetzner VPS"]]),
    excludeThreadId: ThreadId.make("same"),
    query: "deploy",
    now: Date.parse("2026-10-23T00:00:00.000Z"),
  });
  expect(
    sameIdItems.map(({ record, description }) => ({
      environmentId: record.environmentId,
      threadId: record.threadId,
      description,
    })),
  ).toEqual([{ environmentId: vps, threadId: "same", description: "Thread on Hetzner VPS" }]);
});

it("offers a thread found by a typo only when no other result holds the typed text", () => {
  const offered = (query: string, others: ReadonlyArray<{ label: string; path?: string }>) => {
    const threads = matchComposerThreadItems({
      projects: [],
      threadOpens: makeThreadOpenLedger(),
      shells: [shell("attract", "Trial attract demos"), shell("remodel", "Remodel settings")],
      environmentId,
      linkedEnvironments: new Map(),
      excludeThreadId: null,
      query,
      now: Date.parse("2026-10-23T00:00:00.000Z"),
    });
    return settleComposerSearch({
      trigger: { kind: "path", query, rangeStart: 0, rangeEnd: query.length + 1 },
      results: [...threads.active, ...threads.done, ...others],
      isPending: false,
    }).items.map((item) => item.label);
  };
  const file = { label: "index.ts", path: "src/astra/index.ts" };
  const unrelated = { label: "aStreamReader.ts", path: "src/aStreamReader.ts" };
  expect(offered("astra", [file])).toEqual(["index.ts"]);
  expect(offered("astra", [unrelated])).toEqual(["Trial attract demos", "aStreamReader.ts"]);
  // The typo pass also finds text inside a word, which is a real match.
  expect(offered("model", [{ label: "model.ts" }])).toEqual(["Remodel settings", "model.ts"]);
});

describe("matchComposerEnvironmentItems", () => {
  const environments = [
    { environmentId: EnvironmentId.make("env-here"), label: "Laptop", machine: "laptop" },
    { environmentId: EnvironmentId.make("env-vps"), label: "Hetzner VPS", machine: "cloud" },
    { environmentId: EnvironmentId.make("env-mini"), label: "Mac mini", machine: "mac-mini" },
  ] as const;
  const match = (
    query: string,
    linkedEnvironments: ReadonlyMap<EnvironmentId, string> = new Map(),
    candidates: ReadonlyArray<ComposerEnvironmentCandidate> = environments,
  ) =>
    matchComposerEnvironmentItems({
      environments: candidates,
      linkedEnvironments,
      environmentId: EnvironmentId.make("env-here"),
      query,
    }).map(({ record, machine, description }) => ({
      environmentId: record.environmentId,
      label: record.label,
      machine,
      description,
    }));

  it("offers the other machines matching the query, never the composer's own", () => {
    expect(match("  vps ")).toEqual([
      { environmentId: "env-vps", label: "Hetzner VPS", machine: "cloud", description: "Machine" },
    ]);
    expect(match("lap")).toEqual([]);
    expect(match("")).toEqual([]);
    const otherMachine = (label: string) => [
      { environmentId: EnvironmentId.make("env-other"), label, machine: "laptop" as const },
    ];
    expect(match("ada's", new Map(), otherMachine("Ada’s MacBook Pro"))).toHaveLength(1);
    expect(match("cafe", new Map(), otherMachine("Café Mac"))).toHaveLength(1);
  });
});
