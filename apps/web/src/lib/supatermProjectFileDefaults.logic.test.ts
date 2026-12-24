import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@supaterm/contracts/project";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";

const projectFile = vi.hoisted(async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    query: Atom.make<AsyncResult.AsyncResult<ProjectReadFileResult, never>>(AsyncResult.initial()),
  };
});

vi.mock("~/state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const { query } = await projectFile;
  const optimistic = Atom.make<{ data: ProjectReadFileResult } | null>(null);
  return {
    projectEnvironment: {
      readFile: () => query,
      optimisticFile: () => optimistic,
    },
  };
});

vi.mock("~/state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  const connected = Atom.make({ connection: { phase: "connected" } });
  return { environmentPresentations: { presentationAtom: () => connected } };
});

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { peekSupatermProjectFile, readSupatermProjectFile } from "./supatermProjectFileDefaults";

const environmentId = EnvironmentId.make("environment-1");

function supatermJson(contents: string): ProjectReadFileResult {
  return { relativePath: "supaterm.json", contents, byteLength: contents.length, truncated: false };
}

describe("peekSupatermProjectFile", () => {
  it.each([
    [
      "after a read",
      AsyncResult.success(supatermJson('{"defaultThreadEnvMode":"local"}')),
      { defaultThreadEnvMode: "local" },
    ],
    [
      "while a refresh is in flight",
      AsyncResult.waiting(AsyncResult.success(supatermJson('{"defaultThreadEnvMode":"local"}'))),
      undefined,
    ],
  ])("returns the cached file %s", async (_, result, expected) => {
    appAtomRegistry.set((await projectFile).query, result);
    expect(peekSupatermProjectFile(environmentId, "/repo")).toEqual(expected);
  });
});

describe("readSupatermProjectFile", () => {
  const cached = supatermJson('{"defaultThreadEnvMode":"worktree"}');

  it.each([
    [
      "takes a refresh that finds no file",
      AsyncResult.success({ ...cached, contents: "", exists: false }),
      null,
    ],
    [
      "keeps the last file when a refresh fails",
      AsyncResult.failure<ProjectReadFileResult, never>(Cause.die("read failed"), {
        previousSuccess: Option.some(AsyncResult.success(cached)),
      }),
      { defaultThreadEnvMode: "worktree" },
    ],
  ])("%s", async (_, settled, expected) => {
    const { query } = await projectFile;
    appAtomRegistry.set(query, AsyncResult.waiting(AsyncResult.success(cached)));
    const read = readSupatermProjectFile(environmentId, "/repo");
    appAtomRegistry.set(query, settled);
    await expect(read).resolves.toEqual(expected);
  });

  it("keeps the last file when a refresh never answers", async () => {
    vi.useFakeTimers();
    try {
      appAtomRegistry.set(
        (await projectFile).query,
        AsyncResult.waiting(AsyncResult.success(cached)),
      );
      const read = readSupatermProjectFile(environmentId, "/repo");
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(read).resolves.toEqual({ defaultThreadEnvMode: "worktree" });
    } finally {
      vi.useRealTimers();
    }
  });
});
