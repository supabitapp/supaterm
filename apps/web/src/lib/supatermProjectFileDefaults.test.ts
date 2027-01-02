import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@supaterm/contracts/project";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({ connected: false, read: vi.fn(), query: vi.fn() }));
vi.mock("~/rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: (atom: string) =>
      atom === "presentation"
        ? { connection: { phase: fixture.connected ? "connected" : "reconnecting" } }
        : fixture.read(),
  },
}));
vi.mock("~/state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => "presentation" },
}));
vi.mock("~/components/files/projectFilesQueryState", () => ({
  getProjectFileQueryAtom: () => "file",
  resolveProjectFileQueryData: (
    _environment: unknown,
    _cwd: unknown,
    _path: unknown,
    data: unknown,
  ) => data,
}));
vi.mock("@supaterm/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supaterm/client-runtime/state/runtime")>()),
  executeAtomQuery: fixture.query,
}));

import {
  readSupatermProjectFile,
  readSupatermProjectFileForDelivery,
} from "./supatermProjectFileDefaults";

const environmentId = EnvironmentId.make("offline-host");
const file: ProjectReadFileResult = {
  relativePath: "supaterm.json",
  contents: '{"defaultThreadEnvMode":"worktree"}',
  byteLength: 35,
  truncated: false,
};

beforeEach(() => {
  fixture.connected = false;
  fixture.read.mockReset().mockReturnValue(AsyncResult.initial());
  fixture.query.mockReset().mockResolvedValue(AsyncResult.success(file));
});

describe("project defaults for a queued message", () => {
  const read = () => readSupatermProjectFileForDelivery(environmentId, "/repo");

  it("throws when the connection is lost, so the message is not sent without them", async () => {
    await expect(read()).resolves.toEqual({ defaultThreadEnvMode: "worktree" });
    fixture.query.mockResolvedValue(AsyncResult.fail({ _tag: "RpcClientError" }));
    await expect(read()).rejects.toMatchObject({ _tag: "RpcClientError" });
    fixture.query.mockResolvedValue(AsyncResult.failure(Cause.interrupt()));
    await expect(read()).rejects.toMatchObject({ issue: "interrupted" });
  });

  it("does not hold a message back for a file this device may not read", async () => {
    fixture.query.mockResolvedValue(AsyncResult.fail({ _tag: "EnvironmentAuthorizationError" }));
    await expect(read()).resolves.toBeNull();
  });
});

describe("new-thread project defaults", () => {
  it("opens offline without waiting for an uncached filesystem request", async () => {
    expect(await readSupatermProjectFile(environmentId, "/repo")).toBeNull();
    expect(fixture.query).not.toHaveBeenCalled();
  });

  it("uses cached project defaults while disconnected", async () => {
    fixture.read.mockReturnValue(AsyncResult.success(file));
    expect(await readSupatermProjectFile(environmentId, "/repo")).toEqual({
      defaultThreadEnvMode: "worktree",
    });
    expect(fixture.query).not.toHaveBeenCalled();
  });

  it.each([
    { name: "when connected", connected: true, signal: undefined },
    {
      name: "before the machine connects when the caller bounds the wait",
      connected: false,
      signal: new AbortController().signal,
    },
  ])("reads project defaults through the query $name", async ({ connected, signal }) => {
    fixture.connected = connected;
    expect(await readSupatermProjectFile(environmentId, "/repo", signal)).toEqual({
      defaultThreadEnvMode: "worktree",
    });
    expect(fixture.query).toHaveBeenCalledWith(
      expect.anything(),
      "file",
      expect.objectContaining({ signal }),
    );
  });
});
