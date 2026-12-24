import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerConfig, ServerSelfUpdateOutcome } from "@supaterm/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { toastManager } from "../ui/toast";
import type { ServerUpdateOutcome, ServerUpdateTarget } from "../ServerUpdateAction";
import type { UpdateEverythingRun } from "./updateEverything.logic";
import {
  retryFailedUpdateRunServers,
  setUpdateEverythingRun,
  startDesktopUpdateLaunchNotice,
} from "./updateEverythingRun";

function relaunchWhileRestarting(environmentId: EnvironmentId, updateId?: string) {
  const now = 1_800_000_000_000;
  vi.useFakeTimers({ now });
  const store = new Map([
    [
      "supaterm:update-everything-result:v1",
      JSON.stringify({
        savedAt: now,
        localVersion: null,
        updatedServers: 0,
        updatedProviders: 0,
        failures: [],
        handedOff: [
          {
            environmentId,
            label: "Slow",
            targetVersion: "9.9.9",
            startedAt: now,
            ...(updateId === undefined ? {} : { updateId }),
          },
        ],
      }),
    ],
  ]);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => store.delete(key),
    },
  });
  return startDesktopUpdateLaunchNotice();
}

describe("startDesktopUpdateLaunchNotice", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps a server that is still restarting from looking idle after the app relaunches", async () => {
    const environmentId = EnvironmentId.make("slow-machine");
    const stop = relaunchWhileRestarting(environmentId);
    try {
      // Lets the registry run its cleanup of unobserved atoms before the UI mounts.
      await vi.advanceTimersByTimeAsync(1_000);
      expect(appAtomRegistry.get(serverEnvironment.updateStateAtom(environmentId))).toMatchObject({
        status: "running",
        stage: "resuming",
        targetVersion: "9.9.9",
      });
    } finally {
      await vi.advanceTimersByTimeAsync(32 * 60 * 1000);
      stop();
    }
  });

  it.each([
    { updateId: undefined, timeoutMinutes: 32 },
    { updateId: "pending", timeoutMinutes: 24 * 60 },
  ])(
    "clears the restored state after $timeoutMinutes minutes without a result",
    async ({ updateId, timeoutMinutes }) => {
      const environmentId = EnvironmentId.make("lost-machine");
      const stateAtom = serverEnvironment.updateStateAtom(environmentId);
      const stop = relaunchWhileRestarting(environmentId, updateId);
      // Observed like the UI does, so the registry cannot reset it by dropping the atom.
      const release = appAtomRegistry.mount(stateAtom);
      try {
        await vi.advanceTimersByTimeAsync(timeoutMinutes * 60 * 1000 - 1);
        expect(appAtomRegistry.get(stateAtom)).toMatchObject({ status: "running" });
        await vi.advanceTimersByTimeAsync(1);
        expect(appAtomRegistry.get(stateAtom)).toEqual({ status: "idle" });
      } finally {
        release();
        stop();
      }
    },
  );

  it.each(["rolled-back", "committed"] as const)(
    "reports this update as %s after a long migration",
    async (status) => {
      const environmentId = EnvironmentId.make("rolled-back-machine");
      const stateAtom = serverEnvironment.updateStateAtom(environmentId);
      const outcomeAtom = Atom.make<AsyncResult.AsyncResult<ServerSelfUpdateOutcome>>(
        AsyncResult.initial(),
      );
      using _outcome = vi.spyOn(serverEnvironment, "updateOutcome").mockReturnValue(outcomeAtom);
      const configAtom = Atom.make<ServerConfig | null>(null);
      using _config = vi.spyOn(serverEnvironment, "configValueAtom").mockReturnValue(configAtom);
      using addToast = vi.spyOn(toastManager, "add");
      const stop = relaunchWhileRestarting(environmentId, "update-2");
      const release = appAtomRegistry.mount(stateAtom);
      const outcome = (id: string) =>
        AsyncResult.success<ServerSelfUpdateOutcome>({
          id,
          fromVersion: "9.9.8",
          targetVersion: "9.9.9",
          status,
          ...(status === "rolled-back" ? { reason: "candidate-exited:1" } : {}),
        });
      try {
        expect(appAtomRegistry.get(stateAtom)).toMatchObject({
          status: "running",
          updateId: "update-2",
        });
        await vi.advanceTimersByTimeAsync(45 * 60 * 1000);
        if (status === "committed") {
          appAtomRegistry.set(configAtom, {
            environment: { serverVersion: "9.9.9" },
          } as ServerConfig);
        }
        appAtomRegistry.set(outcomeAtom, outcome("update-1"));
        expect(appAtomRegistry.get(stateAtom)).toMatchObject({ status: "running" });

        appAtomRegistry.set(outcomeAtom, outcome("update-2"));
        expect(appAtomRegistry.get(stateAtom)).toEqual({ status: "idle" });
        if (status === "rolled-back") {
          expect(addToast).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "error",
              description: expect.objectContaining({
                props: expect.objectContaining({ children: "Slow: candidate-exited:1" }),
              }),
            }),
          );
        } else {
          expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
        }
      } finally {
        release();
        stop();
      }
    },
  );
});

describe("retryFailedUpdateRunServers", () => {
  it("settles a failed server that already restarted on the target and retries only the others", () => {
    const targetVersion = "9.9.9";
    const serverVersions = new Map([
      [EnvironmentId.make("already-updated"), targetVersion],
      [EnvironmentId.make("behind"), "9.9.8"],
    ]);
    using _config = vi
      .spyOn(serverEnvironment, "configValueAtom")
      .mockImplementation((environmentId) =>
        Atom.make({
          environment: { serverVersion: serverVersions.get(environmentId!) },
        } as unknown as ServerConfig),
      );
    const rejection = "Remote updates must select a newer server version.";
    const failedMachine = (environmentId: EnvironmentId) => ({
      environmentId,
      label: environmentId,
      updatesProviders: false,
      server: {
        environmentId,
        serverLabel: environmentId,
        selfUpdate: "boot-service" as const,
        targetVersion,
      },
      handedOffVersion: null,
      startedAt: 0,
      result: "failed" as const,
      failure: rejection,
      providerFailure: null,
    });
    setUpdateEverythingRun(() => ({
      localVersion: null,
      phase: "updating",
      restartAt: null,
      machines: [...serverVersions.keys()].map(failedMachine),
    }));
    const update = vi.fn(
      (_target: ServerUpdateTarget) => new Promise<ServerUpdateOutcome>(() => {}),
    );

    retryFailedUpdateRunServers(update);

    let run: UpdateEverythingRun | null = null;
    setUpdateEverythingRun((current) => {
      run = current;
      return null;
    });
    expect(update.mock.calls.map(([target]) => target.environmentId)).toEqual(["behind"]);
    expect(
      (run as UpdateEverythingRun | null)?.machines.map(({ environmentId, result, server }) => ({
        environmentId,
        result,
        retryable: server !== null,
      })),
    ).toEqual([
      { environmentId: "already-updated", result: "done", retryable: false },
      { environmentId: "behind", result: null, retryable: true },
    ]);
  });
});
