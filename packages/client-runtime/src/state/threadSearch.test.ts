import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2SearchThreadsInput,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type { OrchestrationSearchThreadsResult } from "@supaterm/contracts/threadSearch";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import {
  createThreadSearchResultsAtomFamily,
  makeThreadOpenLedger,
  filterSearchableThreads,
  groupProjectIdsByEnvironment,
  makeThreadSearchKey,
  leadFor,
  nextShownOrder,
  threadSearchSortPreference,
  toggleThreadSearchSort,
  visibleThreadSearch,
  type ShownOrder,
  threadSearchMatchKey,
  threadTitleMatchesQuery,
} from "./threadSearch.ts";

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");

it("uses the last search order saved locally or on a writable environment", () => {
  const local = { newestFirst: false, changedAt: 10 };
  const shared = { newestFirst: true, changedAt: 20 };
  const configs = new Map([
    [envA, { settings: { threadSearchSort: shared } }],
    [envB, { settings: { threadSearchSort: { newestFirst: false, changedAt: 30 } } }],
  ]);
  const writable = new Set([envA]);
  const current = threadSearchSortPreference(local, configs, writable);
  expect(current).toEqual(shared);
  const updated = toggleThreadSearchSort(current, 15);
  expect(updated.newestFirst).toBe(false);
  expect(threadSearchSortPreference(updated, configs, writable)).toEqual(updated);
});

it("resets the order held by keyboard navigation when toggling search order", () => {
  const previous = { query: "find", matches: [], newestFirst: true };
  expect(visibleThreadSearch("find", null, previous, false).query).toBe("");
  const ranked = ["best", "recent"];
  const initial = nextShownOrder(null, "find", ranked, 2);
  const recent = nextShownOrder(initial, "find", ["recent", "best"], 2, {
    locked: true,
    newestFirst: true,
  });
  expect(recent.keys).toEqual(["recent", "best"]);
  expect(nextShownOrder(recent, "find", ranked, 2, { locked: true }).keys).toEqual(ranked);
});

it("matches thread titles regardless of accents and case, like the server search", () => {
  expect(threadTitleMatchesQuery("Résumé draft", "resume")).toBe(true);
  expect(threadTitleMatchesQuery("Resume draft", " RÉSUMÉ ")).toBe(true);
  expect(threadTitleMatchesQuery("Cafe\u0301 menu", "café")).toBe(true);
  expect(threadTitleMatchesQuery("Anything", "")).toBe(true);
  expect(threadTitleMatchesQuery("Résumé draft", "invoice")).toBe(false);
  expect(threadTitleMatchesQuery("Fix mobile sidebar scroll", "fix scroll")).toBe(true);
  expect(threadTitleMatchesQuery("Fix mobile sidebar scroll", "sidebar  fix")).toBe(true);
  expect(threadTitleMatchesQuery("Fix mobile sidebar scroll", '"mobile  sidebar"')).toBe(true);
  expect(threadTitleMatchesQuery("Fix mobile sidebar scroll", '"fix scroll"')).toBe(false);
  expect(threadTitleMatchesQuery("Fix mobile sidebar scroll", "fix invoice")).toBe(false);
  expect(threadTitleMatchesQuery("Julius\u2019s PR", "julius's")).toBe(true);

  const toLocaleLowerCase = String.prototype.toLocaleLowerCase;
  using _turkish = vi.spyOn(String.prototype, "toLocaleLowerCase").mockImplementation(function (
    this: string,
  ) {
    return toLocaleLowerCase.call(this, "tr");
  });
  expect(threadTitleMatchesQuery("İstanbul trip", "istanbul")).toBe(true);
});

it("merges successful environments, and reports a failure only when none answered", () => {
  const result: OrchestrationSearchThreadsResult = {
    matches: [
      {
        threadId: ThreadId.make("thread-a"),
        projectId: ProjectId.make("project-a"),
        source: "user",
        snippet: "needle",
        messageCreatedAt: "2026-07-30T00:00:00.000Z",
      },
    ],
  };
  const searchAtom = createThreadSearchResultsAtomFamily<Error>({
    getSearchAtom: (environmentId) =>
      environmentId === envA
        ? Atom.make(AsyncResult.success(result))
        : Atom.make(
            AsyncResult.failure<OrchestrationSearchThreadsResult, Error>(
              Cause.fail(new Error("unsupported rpc")),
            ),
          ),
    labelPrefix: "test:thread-search",
  }).results;
  const registry = AtomRegistry.make();

  const state = registry.get(searchAtom(makeThreadSearchKey([envB, envA], "needle")));
  expect(state).toEqual({
    matches: [{ ...result.matches[0], environmentId: envA }],
    isLoading: false,
    failed: false,
    rows: [],
  });
  expect(threadSearchMatchKey(state.matches[0]!)).toBe('["env-a","thread-a"]');
  // With no environment answering, an empty result must not read as "no matches".
  expect(registry.get(searchAtom(makeThreadSearchKey([envB], "needle")))).toEqual({
    matches: [],
    isLoading: false,
    failed: true,
    rows: [],
  });

  registry.dispose();
});

it("asks environments that omit older done threads for their rows, with the caller's scope", () => {
  const inputs: Array<readonly [EnvironmentId, OrchestrationV2SearchThreadsInput]> = [];
  const row = { id: ThreadId.make("thread-old") } as OrchestrationV2ThreadShell;
  const search = createThreadSearchResultsAtomFamily<Error>({
    getSearchAtom: (environmentId, input) => {
      inputs.push([environmentId, input]);
      return Atom.make(AsyncResult.success({ matches: [], snapshotSequence: 9, threads: [row] }));
    },
    olderDoneBefore: (environmentId) =>
      Atom.make(environmentId === envA ? "2026-10-01T00:00:00.000Z" : null),
    labelPrefix: "test:thread-search",
  });
  const registry = AtomRegistry.make();
  const projectA = ProjectId.make("project-a");
  const projectB = ProjectId.make("project-b");
  const scope = {
    projectIdsByEnvironment: { [envA]: [projectA], [envB]: [projectB] },
    environmentLabels: { [envA]: "Laptop" },
  };

  // Too short to match messages: only the environment with older rows is asked, for titles.
  const key = makeThreadSearchKey([envA, envB], "ui", scope);
  expect(registry.get(search.results(key)).rows).toEqual([
    { environmentId: envA, read: { snapshotSequence: 9, threads: [row] } },
  ]);
  expect(registry.get(search.rows(key, envA))).toEqual([{ snapshotSequence: 9, threads: [row] }]);
  expect(inputs).toEqual([
    [
      envA,
      {
        query: "ui",
        olderDoneBefore: "2026-10-01T00:00:00.000Z",
        projectIds: [projectA],
        environmentLabel: "Laptop",
        titlesOnly: true,
      },
    ],
  ]);
  inputs.length = 0;
  registry.get(search.results(makeThreadSearchKey([envB], "needle")));
  expect(inputs).toEqual([[envB, { query: "needle" }]]);
  inputs.length = 0;
  // Message hits stay in the caller's projects without an older done cut too.
  registry.get(search.results(makeThreadSearchKey([envB], "needle", scope)));
  expect(inputs).toEqual([[envB, { query: "needle", projectIds: [projectB] }]]);

  registry.dispose();
});

it("filters out subagents, remote delegates, side chats, archived, and departed threads", () => {
  const listedLineage = {
    rootThreadId: ThreadId.make("root"),
    parentThreadId: null,
    relationshipToParent: null,
  } as const;
  const rows = [
    { id: "ok", archivedAt: null, lineage: listedLineage },
    { id: "archived", archivedAt: "2026-10-01T00:00:00.000Z", lineage: listedLineage },
    {
      id: "subagent",
      archivedAt: null,
      lineage: {
        rootThreadId: ThreadId.make("root"),
        parentThreadId: ThreadId.make("root"),
        relationshipToParent: "subagent" as const,
      },
    },
    {
      id: "side-chat",
      archivedAt: null,
      lineage: {
        rootThreadId: ThreadId.make("root"),
        parentThreadId: ThreadId.make("root"),
        relationshipToParent: "fork" as const,
        sideChat: true,
      },
    },
    {
      id: "remote-delegate",
      archivedAt: null,
      lineage: listedLineage,
      delegatedFrom: {
        environmentId: envB,
        threadId: ThreadId.make("parent"),
        title: "Parent",
      },
    },
    { id: "stale-copy", archivedAt: null, lineage: listedLineage },
    { id: "kept", archivedAt: null, lineage: listedLineage, keptAfterHandoff: true as const },
    {
      id: "also-imported",
      archivedAt: null,
      lineage: listedLineage,
      movedFrom: { environmentId: envA, threadId: ThreadId.make("kept") },
    },
    {
      id: "released",
      archivedAt: null,
      lineage: listedLineage,
      handoff: {
        handoffId: "h-2",
        state: "failed" as const,
        environmentId: envB,
        label: "Other",
        lastError: "Released",
      },
    },
    {
      id: "imported",
      archivedAt: null,
      lineage: listedLineage,
      movedFrom: { environmentId: envA, threadId: ThreadId.make("released") },
    },
    {
      id: "moved-here",
      archivedAt: null,
      lineage: listedLineage,
      movedFrom: { environmentId: envA, threadId: ThreadId.make("stale-copy") },
    },
    {
      id: "departed",
      archivedAt: null,
      lineage: listedLineage,
      handoff: {
        handoffId: "h-1",
        state: "departed" as const,
        environmentId: envB,
        label: "Other",
        threadId: ThreadId.make("continued"),
      },
    },
  ];
  const threads = rows.map((row) => ({
    ...row,
    id: ThreadId.make(row.id),
    environmentId: ["moved-here", "imported", "also-imported"].includes(row.id) ? envB : envA,
  }));
  expect(filterSearchableThreads(threads).map((thread) => thread.id)).toEqual([
    "ok",
    "kept",
    "also-imported",
    "released",
    "imported",
    "moved-here",
  ]);
});

it("skips environments outside projectIdsByEnvironment", () => {
  const envC = EnvironmentId.make("env-c");
  const projA = ProjectId.make("proj-a");
  const projB = ProjectId.make("proj-b");
  const inputs: Array<readonly [EnvironmentId, OrchestrationV2SearchThreadsInput]> = [];
  const search = createThreadSearchResultsAtomFamily<Error>({
    getSearchAtom: (environmentId, input) => {
      inputs.push([environmentId, input]);
      return Atom.make(AsyncResult.success({ matches: [] }));
    },
    labelPrefix: "test:thread-search-scoped",
  });
  const registry = AtomRegistry.make();

  try {
    const projectIdsByEnvironment = groupProjectIdsByEnvironment([
      { environmentId: envA, projectId: projA },
      { environmentId: envA, projectId: projB },
    ]);
    registry.get(
      search.results(
        makeThreadSearchKey([envA, envB, envC], "compaction", {
          projectIdsByEnvironment,
        }),
      ),
    );
    expect(inputs).toEqual([[envA, { query: "compaction", projectIds: [projA, projB] }]]);
  } finally {
    registry.dispose();
  }
});

it("reranks freely while nextShownOrder is unlocked, then locks on settlement", () => {
  const fast = Array.from({ length: 12 }, (_, index) => `a${index}`);
  const first = nextShownOrder(null, "rust", fast, 10, { locked: false });
  expect(first.keys.slice(0, first.shown)).toEqual(fast.slice(0, 10));

  // While unlocked, slower environments can take top slots instead of being pushed past the limit.
  const slow = ["b0", "b1", "b2", "b3"];
  const unlocked = nextShownOrder(first, "rust", [...slow, ...fast], 10, { locked: false });
  expect(unlocked.keys.slice(0, unlocked.shown)).toEqual([...slow, ...fast.slice(0, 6)]);

  // Unchanged ranking reuses the previous object reference.
  expect(nextShownOrder(unlocked, "rust", [...slow, ...fast], 10, { locked: false })).toBe(
    unlocked,
  );

  // Once locked, shown rows hold their places.
  const locked = nextShownOrder(unlocked, "rust", ["c0", ...slow, ...fast], 10, { locked: true });
  expect(locked.keys.slice(0, 10)).toEqual(unlocked.keys.slice(0, 10));
  expect(locked.keys[10]).toBe("c0");
});

it("holds the leading match once locked, and never adds one above rows the user moved into", () => {
  const canLead = (key: string) => key !== "weak";
  const next = (previous: ShownOrder | null, query: string, ranked: string[], locked: boolean) =>
    nextShownOrder(previous, query, ranked, 10, { locked, canLead });

  const fast = next(null, "acme", ["weak", "a"], false);
  expect(fast.lead).toBe("a");
  expect(next(fast, "acme", ["b", "a"], false).lead).toBe("b");
  expect(next(fast, "acme", ["b", "a"], true).lead).toBe("a");
  const none = next(null, "acme", ["weak"], false);
  expect(next(none, "acme", ["b", "weak"], true).lead).toBeNull();

  // A longer query hides it at once, and results that arrive after the user moved bring none back.
  expect(leadFor(fast, "acme ")).toBe("a");
  expect(leadFor(fast, "acmel")).toBeNull();
  expect(next(fast, "acmel", ["a"], true).lead).toBeNull();
});

it("marks untouched automated threads and done/pinned flags in subjects", () => {
  const base = {
    environmentId: envA,
    id: ThreadId.make("thread-flags"),
    title: "Automated run",
    branch: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    latestUserMessageAt: "2026-10-01T00:05:00.000Z",
    latestUserAuthoredMessageAt: null,
    opens: null,
    projectId: ProjectId.make("proj-active"),
    doneOverride: "done" as const,
    pinnedAt: "2026-10-02T00:00:00.000Z",
  };
  const subject = makeThreadOpenLedger().subject(base, "App", "Laptop");
  expect(subject.untouchedAutomated).toBe(true);
  expect(subject.done).toBe(true);
  expect(subject.pinned).toBe(true);

  // An empty brand-new thread or a human-authored thread is not marked untouched automated.
  expect(
    makeThreadOpenLedger().subject({ ...base, latestUserMessageAt: null }, "App", "Laptop")
      .untouchedAutomated,
  ).toBeUndefined();
  expect(
    makeThreadOpenLedger().subject(
      { ...base, latestUserAuthoredMessageAt: "2026-10-01T00:05:00.000Z" },
      "App",
      "Laptop",
    ).untouchedAutomated,
  ).toBeUndefined();
});

it("rebuilds only the opened thread's subject after a local open", () => {
  const ledger = makeThreadOpenLedger();
  const shell = (id: string) => ({
    environmentId: envA,
    id: ThreadId.make(id),
    title: id,
    branch: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    latestUserMessageAt: null,
    latestUserAuthoredMessageAt: null,
    opens: null,
    projectId: ProjectId.make("proj-active"),
  });
  const a = shell("thread-a");
  const b = shell("thread-b");
  const subjectA = ledger.subject(a, "App");
  const subjectB = ledger.subject(b, "App");

  ledger.claim(envA, b.id, 1_000);

  expect(ledger.subject(a, "App")).toBe(subjectA);
  expect(ledger.subject(b, "App")).not.toBe(subjectB);
  expect(ledger.recency(b)).not.toEqual(ledger.recency(a));
});
