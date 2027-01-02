import { makeThreadShellFixture } from "../../test-fixtures";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ThreadTitleRegenerationOutcome } from "@supaterm/contracts/threadTitle";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  connectedEnvironmentIds: [] as EnvironmentId[],
  pendingOrder: null as object | null,
  dropBusy: false,
  holdingEnvironmentIds: [] as EnvironmentId[],
  /** Environments a replay keeps held after the latest rows show. */
  heldReplay: [] as EnvironmentId[],
  failedAction: null as string | null,
  failedMessage: "Server rejected action",
  titleOutcome: null as ThreadTitleRegenerationOutcome | null,
  archivedRefreshes: [] as string[],
  onArchivedRefresh: undefined as (() => void) | undefined,
  scopes: new Map<string, Set<string>>(),
  /** Environments of which a launch has only what the last one stored. */
  configUnread: new Set<string>(),
  shells: [] as EnvironmentThreadShell[],
  requests: [] as {
    action: string;
    environmentId: string;
    input: { threadId: string; orderKey?: string; snoozedUntil?: string; reason?: string };
  }[],
  /** The threads each captain runs, and whether all of them could be read. */
  /** What the server counts; null when it does not answer. */
  captainDeletion: null as { captains: number; threads: number } | null,
  captainDeletionInputs: [] as unknown[],
  dialogs: [] as { message: string; onConfirm: () => void; onCancel?: () => void }[],
  alerts: [] as {
    title: string;
    buttons?: { text: string; onPress?: () => void }[];
  }[],
  afterRequest: undefined as (() => void) | undefined,
  reopenValue: undefined as unknown,
  heldActions: new Map<string, Promise<void>>(),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("../../lib/useStableCallback", () => ({
  useStableCallback: (callback: unknown) => callback,
}));
vi.mock("react-native", () => ({
  Alert: {
    alert: (title: string, _message: string, buttons?: { text: string; onPress?: () => void }[]) =>
      state.alerts.push({ title, buttons }),
  },
}));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string, _message: string, buttons?: { text: string; onPress?: () => void }[]) =>
    state.alerts.push({ title, buttons }),
  confirm: (dialog: (typeof state.dialogs)[number]) => state.dialogs.push(dialog),
}));
vi.mock("../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: (environmentId: string) => {
    state.archivedRefreshes.push(environmentId);
    state.onArchivedRefresh?.();
  },
}));
vi.mock("../../state/session", () => ({
  // A session is read later still than the config.
  readEnvironmentScope: (environmentId: string, scope: string) =>
    !state.configUnread.has(environmentId) && state.scopes.get(environmentId)?.has(scope) === true,
  readEnvironmentScopeDenied: (environmentId: string, scope: string) =>
    state.scopes.get(environmentId)?.has(scope) !== true,
}));
vi.mock("../../state/presentation", () => ({
  connectedEnvironmentIdsAtom: "connected-environments",
}));
vi.mock("../../state/server", () => ({
  environmentServerConfigsAtom: "server-configs",
}));
vi.mock("../../state/startup-shells", () => ({
  startupListSettingsAtom: "startup-list-settings",
}));
vi.mock("../../state/atom-registry", async () => {
  const registry = (await import("effect/reactivity")).AtomRegistry.make();
  const stub = {
    set: (_atom: string, value: boolean) => {
      state.dropBusy = value;
    },
    get: (atom: string) =>
      atom === "connected-environments"
        ? state.connectedEnvironmentIds
        : atom === "thread-drop-busy"
          ? state.dropBusy
          : atom === "steady-shells-holding"
            ? state.holdingEnvironmentIds.length > 0
            : atom === "steady-shells-holding-environments"
              ? new Set(state.holdingEnvironmentIds)
              : atom === "thread-shells"
                ? state.shells
                : atom === "side-chats"
                  ? []
                  : atom === "queued-thread-keys" || atom === "pending-sync"
                    ? new Set<string>()
                    : new Map(
                        (atom === "startup-list-settings"
                          ? [...state.configUnread]
                          : [...state.scopes.keys()].filter((id) => !state.configUnread.has(id))
                        ).map((environmentId) => [
                          environmentId,
                          {
                            environment: {
                              capabilities: {},
                            },
                          },
                        ]),
                      ),
  };
  // Real atoms such as composerDraftsAtom go to a real registry; strings are stubbed state.
  return {
    appAtomRegistry: {
      get: (atom: unknown) =>
        typeof atom === "string"
          ? stub.get(atom)
          : registry.get(atom as Parameters<typeof registry.get>[0]),
      set: (atom: unknown, value: unknown) =>
        typeof atom === "string"
          ? stub.set(atom, value as boolean)
          : registry.set(atom as Parameters<typeof registry.set>[0], value),
    },
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../state/use-thread-outbox", () => ({ queuedThreadKeysAtom: "queued-thread-keys" }));
vi.mock("../../state/thread-order", () => ({
  threadDropBusyAtom: "thread-drop-busy",
  getPendingThreadOrder: () => state.pendingOrder,
  beginPendingThreadOrder: () => {
    state.pendingOrder = {};
    return {
      isPending: () => state.pendingOrder !== null,
      complete: () => {
        state.pendingOrder = null;
      },
      cancel: () => {
        state.pendingOrder = null;
      },
    };
  },
}));
vi.mock("../../state/orchestration", async () => {
  const Effect = await import("effect/Effect");
  return {
    orchestrationEnvironment: {
      captainDeletion: {
        label: "captain-deletion",
        run: (_registry: unknown, { input }: { input: unknown }) => {
          state.captainDeletionInputs.push(input);
          return state.captainDeletion === null
            ? Effect.fail("offline")
            : Effect.succeed(state.captainDeletion);
        },
      },
    },
  };
});
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    threadShellsAtom: "thread-shells",
    sideChatsAtom: () => "side-chats",
  },
  showLatestThreadRows: () => {
    state.holdingEnvironmentIds = state.heldReplay;
  },
  steadyNavigationThreadShellsAtom: "thread-shells",
  steadyShellsHoldingAtom: "steady-shells-holding",
  steadyShellsHoldingEnvironmentIdsAtom: "steady-shells-holding-environments",
  threadEnvironment: {
    pendingSyncAtom: () => "pending-sync",
    ...Object.fromEntries(
      [
        "archive",
        "unarchive",
        "delete",
        "markDone",
        "reopen",
        "snooze",
        "unsnooze",
        "pin",
        "unpin",
        "reorderPin",
        "reorderActive",
        "updateMetadata",
        "regenerateTitle",
        "markUnread",
      ].map((action) => [
        action,
        async (request: {
          environmentId: string;
          input: { threadId: string; orderKey?: string };
        }) => {
          state.requests.push({ action, ...request });
          await state.heldActions.get(`${action}:${request.input.threadId}`);
          await state.heldActions.get(action);
          if (!state.scopes.get(request.environmentId)?.has(AuthOrchestrationOperateScope)) {
            return AsyncResult.failure(Cause.fail(new Error("Thread operation denied")));
          }
          if (action === state.failedAction)
            return AsyncResult.failure(Cause.fail(new Error(state.failedMessage)));
          state.afterRequest?.();
          return AsyncResult.success(
            action === "regenerateTitle"
              ? state.titleOutcome
              : action === "reopen"
                ? state.reopenValue
                : undefined,
          );
        },
      ]),
    ),
  },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { dismissThreadUndoNotice, readThreadUndoNotices } from "./thread-undo-notice";
import { useThreadListActions } from "./useThreadListActions";

const primaryEnvironmentId = EnvironmentId.make("primary");
const otherEnvironmentId = EnvironmentId.make("other");

const readThreadUndoNotice = () => readThreadUndoNotices().at(-1) ?? null;
const dismissAllUndoNotices = () => readThreadUndoNotices().forEach(dismissThreadUndoNotice);

function makeThread(input: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return makeThreadShellFixture({
    id: ThreadId.make("thread"),
    title: "Thread",
    environmentId: primaryEnvironmentId,
    projectId: ProjectId.make("project"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
    ...input,
  });
}

const mutationCases = [
  ["archiveThread", "archive"],
  ["markThreadDone", "markDone"],
  ["reopenThread", "reopen"],
  ["snoozeThread", "snooze"],
  ["unsnoozeThread", "unsnooze"],
  ["pinThread", "pin"],
  ["unpinThread", "unpin"],
  ["regenerateThreadTitle", "regenerateTitle"],
] as const;

beforeEach(() => {
  state.connectedEnvironmentIds = [primaryEnvironmentId, otherEnvironmentId];
  state.failedAction = null;
  state.failedMessage = "Server rejected action";
  state.titleOutcome = null;
  state.archivedRefreshes = [];
  state.onArchivedRefresh = undefined;
  state.pendingOrder = null;
  state.dropBusy = false;
  state.holdingEnvironmentIds = [];
  state.heldReplay = [];
  state.scopes = new Map([
    [primaryEnvironmentId, new Set([AuthOrchestrationOperateScope])],
    [otherEnvironmentId, new Set<string>()],
  ]);
  state.configUnread = new Set();
  state.requests = [];
  state.shells = [];
  state.captainDeletion = null;
  state.captainDeletionInputs = [];
  state.dialogs = [];
  state.alerts = [];
  state.afterRequest = undefined;
  state.reopenValue = undefined;
  state.heldActions = new Map();
});

afterEach(() => {
  dismissAllUndoNotices();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("thread list operation permissions", () => {
  it.each(mutationCases)("%s requires the target environment's permission", async (handler) => {
    await useThreadListActions()[handler](
      makeThread({ environmentId: otherEnvironmentId }),
      "2099-01-01T00:00:00.000Z",
    );

    expect(state.requests).toEqual([]);
  });

  it.each(mutationCases)(
    "%s works when the target environment gains only task permission",
    async (handler, action) => {
      state.scopes.get(primaryEnvironmentId)!.clear();
      const actions = useThreadListActions();
      state.scopes.get(otherEnvironmentId)!.add(AuthOrchestrationOperateScope);

      await actions[handler](
        makeThread({ environmentId: otherEnvironmentId }),
        "2099-01-01T00:00:00.000Z",
      );

      expect(state.requests).toEqual([
        expect.objectContaining({ action, environmentId: otherEnvironmentId }),
      ]);
    },
  );

  it("does not show a forbidden delete confirmation", () => {
    useThreadListActions().confirmDeleteThread(makeThread({ environmentId: otherEnvironmentId }));

    expect(state.dialogs).toEqual([]);
    expect(state.alerts.some((alert) => alert.title === "Delete thread?")).toBe(false);
    expect(state.requests).toEqual([]);
  });

  it("rechecks permission after a retained delete confirmation, then clears the draft", async () => {
    const draft = { text: "unsent", attachments: [] };
    appAtomRegistry.set(composerDraftsAtom, { "primary:thread": draft, "primary:other": draft });
    useThreadListActions().confirmDeleteThread(makeThread());
    const confirm = state.dialogs[0]?.onConfirm;
    expect(confirm).toBeTypeOf("function");
    state.scopes.get(primaryEnvironmentId)!.clear();

    await confirm!();

    expect(state.requests).toEqual([]);
    expect(Object.keys(appAtomRegistry.get(composerDraftsAtom))).toContain("primary:thread");

    state.scopes.get(primaryEnvironmentId)!.add(AuthOrchestrationOperateScope);
    const deleted = new Promise<void>((resolve) => (state.onArchivedRefresh = resolve));
    confirm!();
    await deleted;

    expect(state.requests).toEqual([expect.objectContaining({ action: "delete" })]);
    expect(Object.keys(appAtomRegistry.get(composerDraftsAtom))).toEqual(["primary:other"]);
  });
});

describe("deleting a captain", () => {
  const captain = makeThread({
    id: ThreadId.make("captain"),
    captain: { promotedAt: "2026-09-02T00:00:00.000Z" } as never,
  });
  const message = async () => {
    await vi.waitFor(() => expect(state.dialogs).toHaveLength(1));
    return state.dialogs[0]!.message;
  };

  it("says how many threads go with it", async () => {
    state.captainDeletion = { captains: 1, threads: 2 };
    useThreadListActions().confirmDeleteThread(captain);
    expect(await message()).toContain("2 threads that this captain runs are deleted with it.");
  });

  it("does not guess when its threads could not be read", async () => {
    useThreadListActions().confirmDeleteThread(captain);
    expect(await message()).toContain("Every thread that this captain runs is deleted with it.");
  });

  it("names every selected thread, so the server counts none of them twice", async () => {
    state.captainDeletion = { captains: 1, threads: 1 };
    useThreadListActions().confirmDeleteThreads([captain, makeThread()]);
    const shown = await message();
    expect(shown).toContain("These 2 threads will be permanently deleted");
    expect(shown).toContain("1 thread that this captain runs is deleted with it.");
    expect(state.captainDeletionInputs).toEqual([
      { threadIds: ["captain", "thread"], projectIds: [] },
    ]);
  });

  it("asks at once for a thread that is no captain", () => {
    useThreadListActions().confirmDeleteThread(makeThread());
    expect(state.dialogs).toHaveLength(1);
    expect(state.dialogs[0]!.message).not.toContain("captain");
    expect(state.captainDeletionInputs).toEqual([]);
  });
});

describe("thread actions before a launch has read the config", () => {
  const until = "2099-01-01T00:00:00.000Z";
  const actionsSent = () => state.requests.map(({ action }) => action);

  it("marks Done, snoozes and undoes both by what the last launch stored", async () => {
    state.configUnread.add(primaryEnvironmentId);
    const actions = useThreadListActions();
    const thread = makeThread();
    expect(await actions.markThreadDone(thread)).toBe(true);
    expect(await actions.reopenThread(thread)).toBe(true);
    expect(await actions.snoozeThread(thread, until)).toBe(true);
    expect(await actions.unsnoozeThread(thread)).toBe(true);
    expect(await actions.markThreadsDone([thread])).toBe(1);
    expect(await actions.reopenThreads([thread])).toBe(1);
    expect(await actions.snoozeThreads([thread], until)).toBe(1);
    expect(await actions.unsnoozeThreads([thread])).toBe(1);
    const triage = ["markDone", "reopen", "snooze", "unsnooze"];
    expect(actionsSent()).toEqual([...triage, ...triage]);
    expect(state.alerts).toEqual([]);

    // The others can need more of the server than that.
    expect(await actions.pinThread(thread)).toBe(false);
    expect(await actions.setThreadAutoMarkDone(thread, false)).toBe(false);
    expect(await actions.regenerateThreadTitle(thread)).toBe(false);
    expect(actionsSent()).toHaveLength(8);
    expect(state.alerts).toHaveLength(3);
  });

  it("refuses both for an environment that nothing is known about", async () => {
    state.scopes.delete(primaryEnvironmentId);
    vi.spyOn(state.scopes, "get").mockReturnValue(new Set([AuthOrchestrationOperateScope]));
    const actions = useThreadListActions();
    expect(await actions.markThreadDone(makeThread())).toBe(false);
    expect(await actions.snoozeThread(makeThread(), until)).toBe(false);
    expect(state.requests).toEqual([]);
    expect(state.alerts).toHaveLength(2);
  });
});

describe("pinned thread operation permissions", () => {
  it("moves a keyed thread past a read-only neighbor without writing that neighbor", async () => {
    const moved = makeThread({ pinnedAt: "2026-09-02T00:00:00.000Z", pinOrderKey: "m" });
    state.shells = [
      moved,
      makeThread({
        id: ThreadId.make("other-thread"),
        environmentId: otherEnvironmentId,
        pinnedAt: "2026-09-02T00:00:00.000Z",
        pinOrderKey: "g",
      }),
    ];

    // Held rows can carry order keys the server has replaced. A move shows the latest rows
    // first, and waits while a replay still holds its environment's rows back.
    state.holdingEnvironmentIds = [primaryEnvironmentId, otherEnvironmentId];
    state.heldReplay = [primaryEnvironmentId];
    expect(await useThreadListActions().moveThread(moved, "up")).toBe(false);
    expect(state.requests).toEqual([]);
    state.heldReplay = [otherEnvironmentId];

    expect(await useThreadListActions().moveThread(moved, "up")).toBe(true);
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "reorderPin", environmentId: primaryEnvironmentId }),
    ]);
  });
});

describe("thread reorder connection availability", () => {
  it("rejects pinned materialization involving a cached offline neighbor", async () => {
    const moved = makeThread({ pinnedAt: "2026-09-02T00:00:00.000Z" });
    state.shells = [
      moved,
      makeThread({
        id: ThreadId.make("offline-neighbor"),
        environmentId: otherEnvironmentId,
        createdAt: "2026-09-02T00:00:00.000Z",
        pinnedAt: moved.pinnedAt,
      }),
    ];
    state.scopes.get(otherEnvironmentId)?.add(AuthOrchestrationOperateScope);
    state.connectedEnvironmentIds = [primaryEnvironmentId];

    const { moveThread } = useThreadListActions();
    expect(await moveThread(moved, "up")).toBe(false);
    expect(state.requests).toEqual([]);

    state.connectedEnvironmentIds = [primaryEnvironmentId, otherEnvironmentId];

    expect(await moveThread(moved, "up")).toBe(true);
    expect(state.requests).toHaveLength(2);
    expect(new Set(state.requests.map(({ environmentId }) => environmentId))).toEqual(
      new Set([primaryEnvironmentId, otherEnvironmentId]),
    );
  });

  it("uses the latest connection state in a retained pinned move callback", async () => {
    const moved = makeThread({ pinnedAt: "2026-09-02T00:00:00.000Z", pinOrderKey: "m" });
    state.shells = [
      moved,
      makeThread({
        id: ThreadId.make("offline-neighbor"),
        environmentId: otherEnvironmentId,
        pinnedAt: moved.pinnedAt,
        pinOrderKey: "g",
      }),
    ];
    const { moveThread } = useThreadListActions();
    state.connectedEnvironmentIds = [];

    expect(await moveThread(moved, "up")).toBe(false);
    expect(state.requests).toEqual([]);

    state.connectedEnvironmentIds = [primaryEnvironmentId];

    expect(await moveThread(moved, "up")).toBe(true);
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "reorderPin", environmentId: primaryEnvironmentId }),
    ]);
  });

  it("re-snoozes a thread whose queued snooze an offline markDone replaced", async () => {
    const snoozedUntil = "2099-01-01T09:00:00.000Z";
    const thread = makeThread({ pinnedAt: "2026-01-01T00:00:00.000Z", snoozedUntil });
    state.shells = [thread];
    await useThreadListActions().markThreadDone(thread);
    // Cancelling the queued markDone also drops the snooze it replaced on the device.
    state.shells = [{ ...thread, snoozedUntil: null }];
    state.reopenValue = { sequence: 0, cancelledOnDevice: true };
    await readThreadUndoNotice()!.undo();
    expect(state.requests.map(({ action }) => action)).toEqual(["markDone", "reopen", "snooze"]);
    expect(state.requests[2]?.input.snoozedUntil).toBe(snoozedUntil);
  });
});

describe("thread action undo", () => {
  it("rejects a concurrent archive request without sending another mutation", async () => {
    const actions = useThreadListActions();
    const thread = makeThread();
    const first = actions.archiveThread(thread);
    expect(await actions.archiveThread(thread)).toBe(false);
    expect(await first).toBe(true);
    expect(state.requests.map(({ action }) => action)).toEqual(["archive"]);
    expect(state.archivedRefreshes).toEqual([primaryEnvironmentId]);
  });

  it.each([
    ["markThreadDone", "after the launch"],
    ["markThreadDone", "before the config is read"],
    ["markThreadsDone", "before the config is read"],
  ] as const)("restores pin placement and snooze after %s, only once, %s", async (mark, when) => {
    if (when !== "after the launch") state.configUnread.add(primaryEnvironmentId);
    const thread = makeThread({
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "m",
      snoozedUntil: "2099-01-01T09:00:00.000Z",
    });
    const actions = useThreadListActions();
    if (mark === "markThreadDone") expect(await actions.markThreadDone(thread)).toBe(true);
    else expect(await actions.markThreadsDone([thread])).toBe(1);
    const undo = readThreadUndoNotice()!.undo;
    expect(readThreadUndoNotice()?.action).toBe("Done");
    await undo();
    await undo();
    expect(state.requests.map(({ action }) => action)).toEqual([
      "markDone",
      "reopen",
      "pin",
      "snooze",
    ]);
    expect(state.requests[2]?.input).toEqual({ threadId: thread.id, orderKey: "m" });
    expect(state.requests[3]?.input).toEqual({
      threadId: thread.id,
      snoozedUntil: thread.snoozedUntil,
    });
    expect(readThreadUndoNotice()).toBeNull();
  });

  it("only restores the snooze after marking an already Done thread", async () => {
    const thread = makeThread({
      doneOverride: "done",
      snoozedUntil: "2099-01-01T09:00:00.000Z",
    });
    expect(await useThreadListActions().markThreadDone(thread)).toBe(true);
    await readThreadUndoNotice()!.undo();
    expect(state.requests.map(({ action }) => action)).toEqual(["markDone", "snooze"]);
  });

  it("wakes a snoozed thread through the undo action", async () => {
    const thread = makeThread();
    await useThreadListActions().snoozeThread(thread, "2099-01-01T09:00:00.000Z");
    expect(readThreadUndoNotice()?.action).toBe("Snoozed");
    await readThreadUndoNotice()!.undo();
    expect(state.requests.at(-1)).toMatchObject({
      action: "unsnooze",
      environmentId: thread.environmentId,
      input: { threadId: thread.id, reason: "user" },
    });
  });

  it.each(["2099-01-01T09:00:00.000Z"])(
    "restores an unpinned thread's previous position and unexpired snooze (%s)",
    async (snoozedUntil) => {
      const thread = makeThread({
        pinnedAt: "2026-09-02T00:00:00.000Z",
        pinOrderKey: "m",
        snoozedUntil,
      });
      await useThreadListActions().unpinThread(thread);
      expect(readThreadUndoNotice()?.action).toBe("Unpinned");
      await readThreadUndoNotice()!.undo();
      // 2099 is the unexpired case; 2000 has long passed.
      const restoresSnooze = snoozedUntil === "2099-01-01T09:00:00.000Z";
      expect(state.requests.map(({ action }) => action)).toEqual(
        restoresSnooze ? ["unpin", "pin", "snooze"] : ["unpin", "pin"],
      );
      expect(state.requests[1]).toMatchObject({
        action: "pin",
        input: { threadId: thread.id, orderKey: "m" },
      });
      if (restoresSnooze) {
        expect(state.requests[2]).toMatchObject({
          action: "snooze",
          environmentId: thread.environmentId,
          input: { threadId: thread.id, snoozedUntil },
        });
      }
    },
  );

  it("does not offer undo for a failed action", async () => {
    state.failedAction = "markDone";
    expect(await useThreadListActions().markThreadDone(makeThread())).toBe(false);
    expect(readThreadUndoNotice()).toBeNull();
  });

  it("keeps an undo for each thread marked Done in a row", async () => {
    const actions = useThreadListActions();
    const first = makeThread({ id: ThreadId.make("first"), title: "First" });
    const second = makeThread({ id: ThreadId.make("second"), title: "Second" });
    await actions.markThreadDone(first);
    await actions.markThreadDone(second);
    expect(readThreadUndoNotices().map(({ title }) => title)).toEqual(["First", "Second"]);

    await readThreadUndoNotices()[0]!.undo();
    expect(state.requests.at(-1)).toMatchObject({
      action: "reopen",
      input: { threadId: first.id },
    });
    expect(readThreadUndoNotices().map(({ title }) => title)).toEqual(["Second"]);
  });

  it("drops a Snoozed undo once the same thread is unpinned", async () => {
    const actions = useThreadListActions();
    const thread = makeThread({ pinnedAt: "2026-09-02T00:00:00.000Z", pinOrderKey: "m" });
    await actions.snoozeThread(thread, "2099-01-01T09:00:00.000Z");
    await actions.unpinThread(thread);
    expect(readThreadUndoNotices().map(({ action }) => action)).toEqual(["Unpinned"]);
  });

  it("expires undo after five seconds", async () => {
    vi.useFakeTimers();
    await useThreadListActions().unpinThread(makeThread());
    const undo = readThreadUndoNotice()!.undo;
    vi.advanceTimersByTime(5_000);
    expect(readThreadUndoNotice()).toBeNull();
    await undo();
    expect(state.requests.map(({ action }) => action)).toEqual(["unpin"]);
  });
});

describe("thread archive guard", () => {
  it("keeps active provider runs out of the archive", async () => {
    const thread = makeThread({
      runtime: {
        status: "running",
        activeRunId: RunId.make("active-run"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-09-02T00:00:00.000Z",
      },
    });
    expect(await useThreadListActions().archiveThread(thread)).toBe(false);
    expect(state.requests).toEqual([]);
    expect(state.archivedRefreshes).toEqual([]);
    expect(state.alerts.at(-1)?.title).toBe("Could not archive thread");

    // A list can hold a row from before the run started.
    state.shells = [thread];
    expect(await useThreadListActions().archiveThread(makeThread())).toBe(false);
    expect(state.requests).toEqual([]);
  });
});

describe("bulk thread actions", () => {
  it("marks multiple threads Done with one bulk undo notice and only undoes still-current threads", async () => {
    const actions = useThreadListActions();
    const first = makeThread({
      id: ThreadId.make("t-1"),
      title: "First",
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "a",
    });
    const second = makeThread({
      id: ThreadId.make("t-2"),
      title: "Second",
      snoozedUntil: "2099-01-01T09:00:00.000Z",
    });

    expect(await actions.markThreadsDone([first, second])).toBe(2);
    const notice = readThreadUndoNotice();
    expect(notice).toMatchObject({ action: "Done", count: 2 });

    // Invalidating the first thread via another mark-done/reopen prevents bulk undo from reverting it.
    await actions.reopenThread(first);
    state.requests = [];
    await notice!.undo();

    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "reopen:t-2",
      "snooze:t-2",
    ]);
    expect(readThreadUndoNotice()).toBeNull();
  });

  it("snoozes and unpins multiple threads with bulk undo, skipping unauthorized environments", async () => {
    const actions = useThreadListActions();
    const allowedA = makeThread({
      id: ThreadId.make("a"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "m",
    });
    const allowedB = makeThread({
      id: ThreadId.make("b"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "n",
    });
    const denied = makeThread({
      id: ThreadId.make("denied"),
      environmentId: otherEnvironmentId,
    });

    expect(
      await actions.snoozeThreads([allowedA, allowedB, denied], "2099-01-01T09:00:00.000Z"),
    ).toBe(2);
    expect(readThreadUndoNotice()).toMatchObject({ action: "Snoozed", count: 2 });
    expect(state.alerts).toHaveLength(1);
    await readThreadUndoNotice()!.undo();
    expect(
      state.requests
        .filter(({ action }) => action === "unsnooze")
        .map(({ input }) => input.threadId)
        .toSorted(),
    ).toEqual(["a", "b"]);

    state.requests = [];
    expect(await actions.unpinThreads([allowedA, allowedB])).toBe(2);
    expect(readThreadUndoNotice()).toMatchObject({ action: "Unpinned", count: 2 });
    await readThreadUndoNotice()!.undo();
    expect(
      state.requests
        .filter(({ action }) => action === "pin")
        .map(({ input }) => `${input.threadId}:${input.orderKey}`)
        .toSorted(),
    ).toEqual(["a:m", "b:n"]);
  });

  it("confirms bulk delete, rechecks permissions, clears drafts, and reports deleted keys", async () => {
    const actions = useThreadListActions();
    const first = makeThread({ id: ThreadId.make("d-1"), title: "One" });
    const second = makeThread({
      id: ThreadId.make("d-2"),
      environmentId: otherEnvironmentId,
      title: "Two",
    });
    const draft = { text: "unsent", attachments: [] };
    appAtomRegistry.set(composerDraftsAtom, {
      "primary:d-1": draft,
      "other:d-2": draft,
      "primary:keep": draft,
    });

    // Grant both environments when the dialog opens, then revoke one before confirming once.
    state.scopes.get(otherEnvironmentId)!.add(AuthOrchestrationOperateScope);
    let resolvePartialFinished: ((keys: ReadonlySet<string>) => void) | undefined;
    const partialFinished = new Promise<ReadonlySet<string>>((resolve) => {
      resolvePartialFinished = resolve;
    });
    let partialDeleted: ReadonlySet<string> | undefined;
    actions.confirmDeleteThreads(
      [first, second],
      (keys) => {
        partialDeleted = keys;
      },
      (keys) => resolvePartialFinished?.(keys),
    );
    const firstDialog = state.dialogs.at(-1);
    expect(firstDialog?.onConfirm).toBeTypeOf("function");

    state.scopes.get(otherEnvironmentId)!.clear();
    firstDialog!.onConfirm();
    const firstDeletedKeys = await partialFinished;
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "delete:d-1",
    ]);
    expect([...firstDeletedKeys]).toEqual(["primary:d-1"]);
    expect([...(partialDeleted ?? [])]).toEqual(["primary:d-1"]);
    expect(Object.keys(appAtomRegistry.get(composerDraftsAtom)).toSorted()).toEqual([
      "other:d-2",
      "primary:keep",
    ]);

    // All-denied confirmation releases the guard so a fresh confirmation dialog can retry.
    state.requests = [];
    const retryTarget = makeThread({ id: ThreadId.make("d-3"), title: "Three" });
    appAtomRegistry.set(composerDraftsAtom, {
      "primary:d-3": draft,
      "primary:keep": draft,
    });
    let resolveDeniedFinished: ((keys: ReadonlySet<string>) => void) | undefined;
    const deniedFinished = new Promise<ReadonlySet<string>>((resolve) => {
      resolveDeniedFinished = resolve;
    });
    actions.confirmDeleteThreads([retryTarget], undefined, (keys) => resolveDeniedFinished?.(keys));
    const deniedDialog = state.dialogs.at(-1);
    state.scopes.get(primaryEnvironmentId)!.clear();
    deniedDialog!.onConfirm();
    expect([...(await deniedFinished)]).toEqual([]);
    expect(state.requests).toEqual([]);

    state.scopes.get(primaryEnvironmentId)!.add(AuthOrchestrationOperateScope);
    let resolveRetryFinished: ((keys: ReadonlySet<string>) => void) | undefined;
    const retryFinished = new Promise<ReadonlySet<string>>((resolve) => {
      resolveRetryFinished = resolve;
    });
    actions.confirmDeleteThreads([retryTarget], undefined, (keys) => resolveRetryFinished?.(keys));
    const retryDialog = state.dialogs.at(-1);
    expect(retryDialog).not.toBe(deniedDialog);
    retryDialog!.onConfirm();
    const retryDeletedKeys = await retryFinished;
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "delete:d-3",
    ]);
    expect([...retryDeletedKeys]).toEqual(["primary:d-3"]);
    expect(Object.keys(appAtomRegistry.get(composerDraftsAtom))).toEqual(["primary:keep"]);
  });

  it("restores prior unexpired snooze timestamps when undoing bulk snooze", async () => {
    const actions = useThreadListActions();
    const priorSnooze = "2099-01-01T08:00:00.000Z";
    const resnoozed = makeThread({
      id: ThreadId.make("already-snoozed"),
      snoozedUntil: priorSnooze,
    });
    const fresh = makeThread({ id: ThreadId.make("fresh") });

    expect(await actions.snoozeThreads([resnoozed, fresh], "2099-01-02T09:00:00.000Z")).toBe(2);
    state.requests = [];
    await readThreadUndoNotice()!.undo();

    expect(state.requests).toHaveLength(2);
    expect(state.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "snooze",
          input: { threadId: resnoozed.id, snoozedUntil: priorSnooze },
        }),
        expect.objectContaining({
          action: "unsnooze",
          input: { threadId: fresh.id, reason: "user" },
        }),
      ]),
    );
  });

  it("falls back to unsnooze when restoring a prior snooze fails as no longer in the future", async () => {
    const actions = useThreadListActions();
    const priorSnooze = "2099-01-01T08:00:00.000Z";
    const resnoozed = makeThread({
      id: ThreadId.make("expiring-snooze"),
      snoozedUntil: priorSnooze,
    });

    expect(await actions.snoozeThreads([resnoozed], "2099-01-02T09:00:00.000Z")).toBe(1);
    state.requests = [];
    state.failedAction = "snooze";
    state.failedMessage = `Thread ${resnoozed.id} snooze wake time ${priorSnooze} is not in the future.`;
    await readThreadUndoNotice()!.undo();

    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "snooze:expiring-snooze",
      "unsnooze:expiring-snooze",
    ]);
    expect(state.alerts).toEqual([]);
  });

  it("skips already-unpinned live rows in unpinThreads and already-Done live rows in markThreadsDone", async () => {
    const actions = useThreadListActions();
    const stalePinned = makeThread({
      id: ThreadId.make("already-unpinned"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "a",
    });
    const stillPinned = makeThread({
      id: ThreadId.make("still-pinned"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "b",
    });
    state.shells = [{ ...stalePinned, pinnedAt: null, pinOrderKey: null }, stillPinned];

    expect(await actions.unpinThreads([stalePinned, stillPinned])).toBe(1);
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "unpin:still-pinned",
    ]);
    state.requests = [];
    await readThreadUndoNotice()!.undo();
    expect(state.requests).toEqual([
      expect.objectContaining({
        action: "pin",
        input: { threadId: "still-pinned", orderKey: "b" },
      }),
    ]);

    state.requests = [];
    const open = makeThread({ id: ThreadId.make("u-1") });
    const staleActive = makeThread({ id: ThreadId.make("s-1") });
    const liveDoneAndSnoozed = makeThread({
      id: ThreadId.make("s-1"),
      doneOverride: "done",
      doneAt: "2026-09-02T00:00:00.000Z",
      snoozedUntil: "2099-01-01T09:00:00.000Z",
    });
    state.shells = [open, liveDoneAndSnoozed];
    expect(await actions.markThreadsDone([open, staleActive])).toBe(1);
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "markDone:u-1",
    ]);
    state.requests = [];
    await readThreadUndoNotice()!.undo();
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "reopen:u-1",
    ]);

    state.requests = [];
    expect(await actions.markThreadsDone([staleActive])).toBe(0);
    expect(state.requests).toEqual([]);
    expect(readThreadUndoNotice()).toBeNull();
  });

  it("preserves newer undo notices when an older batch finishes late and retires conflicting unpin claims on snooze", async () => {
    const actions = useThreadListActions();
    const threadA = makeThread({
      id: ThreadId.make("race-a"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "a",
    });
    const threadB = makeThread({
      id: ThreadId.make("race-b"),
      pinnedAt: "2026-09-02T00:00:00.000Z",
      pinOrderKey: "b",
    });
    const threadC = makeThread({ id: ThreadId.make("race-c") });

    // 1. Slow older unpin batch must not replace a newer snooze notice.
    let releaseSlowUnpin: (() => void) | undefined;
    state.heldActions.set(
      "unpin:race-b",
      new Promise<void>((resolve) => {
        releaseSlowUnpin = resolve;
      }),
    );
    const slowUnpin = actions.unpinThreads([threadA, threadB]);
    expect(await actions.snoozeThread(threadC, "2099-01-01T09:00:00.000Z")).toBe(true);
    expect(readThreadUndoNotice()?.action).toBe("Snoozed");

    releaseSlowUnpin!();
    expect(await slowUnpin).toBe(2);
    expect(readThreadUndoNotice()?.action).toBe("Snoozed");
    dismissAllUndoNotices();
    state.heldActions.clear();

    // 2. Bulk snooze on A + C (with C still pending) retires A's Unpin claim while keeping B undoable.
    expect(await actions.unpinThreads([threadA, threadB])).toBe(2);
    const unpinNotice = readThreadUndoNotice();
    expect(unpinNotice).toMatchObject({ action: "Unpinned", count: 2 });

    let releaseSlowSnooze: (() => void) | undefined;
    state.heldActions.set(
      "snooze:race-c",
      new Promise<void>((resolve) => {
        releaseSlowSnooze = resolve;
      }),
    );
    const pendingSnooze = actions.snoozeThreads([threadA, threadC], "2099-01-01T09:00:00.000Z");
    state.requests = [];
    await unpinNotice!.undo();
    expect(state.requests.map(({ action, input }) => `${action}:${input.threadId}`)).toEqual([
      "pin:race-b",
    ]);

    releaseSlowSnooze!();
    expect(await pendingSnooze).toBe(2);
  });

  it("checks permissions and reports failures in markThreadsUnread", async () => {
    const actions = useThreadListActions();
    const completedRun = {
      runId: RunId.make("run-done"),
      status: "completed" as const,
      requestedAt: "2026-06-01T23:50:00.000Z",
      startedAt: "2026-06-01T23:50:00.000Z",
      completedAt: "2026-06-01T23:55:00.000Z",
      assistantMessageId: null,
    };
    const allowed = makeThread({ id: ThreadId.make("ok"), latestRun: completedRun });
    const denied = makeThread({
      id: ThreadId.make("denied"),
      environmentId: otherEnvironmentId,
      latestRun: completedRun,
    });

    expect(await actions.markThreadsUnread([allowed, denied])).toBe(1);
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "markUnread", input: { threadId: allowed.id } }),
    ]);
    expect(state.alerts.at(-1)?.title).toBe("Could not mark thread unread");

    state.alerts = [];
    state.failedAction = "markUnread";
    expect(await actions.markThreadsUnread([allowed])).toBe(0);
    expect(state.alerts.at(-1)?.title).toBe("Could not mark thread unread");
  });

  it("ignores concurrent bulk delete while confirmation or deletion is in flight", async () => {
    const actions = useThreadListActions();
    const first = makeThread({ id: ThreadId.make("dup-1"), title: "One" });

    let finishedCount = 0;
    actions.confirmDeleteThreads([first], undefined, () => {
      finishedCount += 1;
    });
    expect(state.dialogs).toHaveLength(1);

    // Second invocation while first dialog is open is ignored without opening another dialog.
    actions.confirmDeleteThreads([first], undefined, () => {
      finishedCount += 1;
    });
    expect(state.dialogs).toHaveLength(1);
    expect(finishedCount).toBe(1);

    // Cancelling releases the guard so a subsequent delete opens cleanly.
    state.dialogs[0]?.onCancel?.();
    expect(finishedCount).toBe(2);

    actions.confirmDeleteThreads([first]);
    expect(state.dialogs).toHaveLength(2);
  });
});
