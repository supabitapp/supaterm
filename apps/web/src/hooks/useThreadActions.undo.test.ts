import { EnvironmentId, ThreadId } from "@supaterm/contracts";
import * as Cause from "effect/Cause";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useThreadActions } from "./useThreadActions";
import { threadEnvironment } from "../state/threads";
import { toastManager } from "../components/ui/toast";
import { useThreadUndoNotice } from "./showThreadUndoNotice";
import { announce } from "../lib/announce";

const commands = vi.hoisted(() => ({
  pin: vi.fn(),
  unpin: vi.fn(),
  archive: vi.fn(),
  unarchive: vi.fn(),
  delete: vi.fn(),
  markDone: vi.fn(),
  reopen: vi.fn(),
  snooze: vi.fn(),
  unsnooze: vi.fn(),
  reorderActive: vi.fn(),
}));
const router = vi.hoisted(() => {
  const listeners = new Set<(event: { action: { type: string } }) => void>();
  return {
    navigate: vi.fn(async () => {}),
    state: { location: { href: "/" }, matches: [{ params: {} as Record<string, string> }] },
    history: {
      listeners,
      subscribe: (listener: (event: { action: { type: string } }) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => router }));
vi.mock("./useSettings", () => ({ useClientSettings: () => false }));
vi.mock("./useHandleNewThread", () => ({
  useNewThreadHandler: () => async () => {
    router.state.location.href = "/draft/project";
  },
}));
vi.mock("../composerDraftStore", () => ({ useComposerDraftStore: () => vi.fn() }));
vi.mock("../lib/composerDraftUploads", () => ({ releaseComposerDraftUploads: vi.fn() }));
vi.mock("../terminalUiStateStore", () => ({ useTerminalUiStateStore: () => vi.fn() }));
vi.mock("../uiStateStore", () => ({ useUiStateStore: () => vi.fn() }));
vi.mock("../lib/announce", () => ({ announce: vi.fn(), cancelAnnouncement: vi.fn() }));
vi.mock("../lib/archivedThreadsState", () => ({ refreshArchivedThreadsForEnvironment: vi.fn() }));
const threadShell = vi.hoisted(() => ({
  title: "Thread",
  pinOrderKey: "a0" as string | null,
  pinnedAt: null as string | null,
  activeOrderKey: null as string | null,
  reopenedAt: null as string | null,
  snoozedUntil: null as string | null,
  doneOverride: null as "done" | null,
  projectId: "project",
  environmentId: "undo-env",
  session: null,
}));
// Archived rows have no loaded shell, so deleting one takes the unresolved path.
const shellLoaded = vi.hoisted(() => ({ current: true }));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readEnvironmentServerConfigLoaded: () => true,
  readThreadShell: () => (shellLoaded.current ? threadShell : null),
}));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => {
    switch (command) {
      case threadEnvironment.pin:
        return commands.pin;
      case threadEnvironment.unpin:
        return commands.unpin;
      case threadEnvironment.archive:
        return commands.archive;
      case threadEnvironment.unarchive:
        return commands.unarchive;
      case threadEnvironment.delete:
        return commands.delete;
      case threadEnvironment.markDone:
        return commands.markDone;
      case threadEnvironment.reopen:
        return commands.reopen;
      case threadEnvironment.snooze:
        return commands.snooze;
      case threadEnvironment.unsnooze:
        return commands.unsnooze;
      case threadEnvironment.reorderActive:
        return commands.reorderActive;
      default:
        return vi.fn();
    }
  },
}));

const target = {
  environmentId: EnvironmentId.make("undo-env"),
  threadId: ThreadId.make("thread"),
};
function currentUndo() {
  const notice = useThreadUndoNotice.getState().notice;
  expect(notice).not.toBeNull();
  return notice!.undo;
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const command of Object.values(commands)) {
    command.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  }
  router.navigate.mockClear();
  router.state.location.href = "/";
  router.state.matches[0]!.params = {};
  threadShell.pinOrderKey = "a0";
  threadShell.pinnedAt = null;
  threadShell.activeOrderKey = null;
  threadShell.reopenedAt = null;
  threadShell.snoozedUntil = null;
  threadShell.doneOverride = null;
  shellLoaded.current = true;
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("concurrent thread action Undo", () => {
  it.each([
    ["markThreadDone", "markDone", "reopen", "Done"],
    ["snoozeThread", "snooze", "unsnooze", "Snoozed"],
    ["unpinThread", "unpin", "pin", "Unpinned"],
    ["archiveThread", "archive", "unarchive", "Archived"],
  ] as const)(
    "%s retains one undo for concurrent successful requests",
    async (handler, action, inverse, notice) => {
      const actions = useThreadActions();
      const run = () =>
        handler === "snoozeThread"
          ? actions.snoozeThread(target, "2099-01-01T09:00:00.000Z")
          : actions[handler](target);
      await Promise.all([run(), run()]);
      expect(commands[action]).toHaveBeenCalledTimes(2);
      expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: notice, count: 1 });
      await currentUndo()();
      expect(commands[inverse]).toHaveBeenCalledOnce();
    },
  );
});

describe("pin", () => {
  it("announces that the thread was pinned", async () => {
    vi.mocked(announce).mockClear();
    await useThreadActions().pinThread(target);
    expect(announce).toHaveBeenCalledExactlyOnceWith("Pinned 1 thread");
  });
});

describe("unpin Undo", () => {
  it("restores the original snooze after restoring the pin", async () => {
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = "2030-01-01T09:00:00.000Z";
    await useThreadActions().unpinThread(target);
    vi.mocked(announce).mockClear();
    await currentUndo()();
    expect(announce).not.toHaveBeenCalledWith("Pinned 1 thread");
    expect(commands.pin).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "a0" },
    });
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil: threadShell.snoozedUntil },
    });
    expect(commands.pin.mock.invocationCallOrder[0]).toBeLessThan(
      commands.snooze.mock.invocationCallOrder[0]!,
    );
  });

  it("restores a pin saved without an order key in its place instead of at the top", async () => {
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.pinOrderKey = null;
    await useThreadActions().unpinThread(target);
    await currentUndo()();
    expect(commands.pin).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
  });

  it("restores the pin without an already expired snooze", async () => {
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = "2000-01-01T09:00:00.000Z";
    await useThreadActions().unpinThread(target);
    await currentUndo()();
    expect(commands.pin).toHaveBeenCalledOnce();
    expect(commands.snooze).not.toHaveBeenCalled();
  });

  it("ignores an old notice across hook instances and still restores the latest unpin", async () => {
    const sidebar = useThreadActions();
    const header = useThreadActions();
    await sidebar.unpinThread(target);
    const staleUndo = currentUndo();
    await header.pinThread(target, { orderKey: "a1" });
    await header.unpinThread(target);
    const latestUndo = currentUndo();
    await staleUndo();
    expect(commands.pin).toHaveBeenCalledTimes(1);
    await latestUndo();
    expect(commands.pin).toHaveBeenCalledTimes(2);
    expect(commands.pin).toHaveBeenLastCalledWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "a0" },
    });
    await latestUndo();
    expect(commands.pin).toHaveBeenCalledTimes(2);
  });
});

describe("archive Undo", () => {
  it("unarchives and returns to the thread when archiving left it", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    router.state.matches[0]!.params = {
      environmentId: target.environmentId,
      threadId: target.threadId,
    };
    const actions = useThreadActions();
    await actions.archiveThread(target);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Archived", count: 1 });
    expect(add).not.toHaveBeenCalled();
    await currentUndo()();
    expect(commands.unarchive).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
    expect(router.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/$environmentId/$threadId",
        params: { environmentId: target.environmentId, threadId: target.threadId },
      }),
    );
  });

  it("stays put when the archived thread was not open", async () => {
    const actions = useThreadActions();
    await actions.archiveThread(target);
    await currentUndo()();
    expect(commands.unarchive).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("shows no Undo when the archive failed", async () => {
    commands.archive.mockResolvedValue({ _tag: "Failure", cause: new Error("nope") });
    await useThreadActions().archiveThread(target);
    expect(useThreadUndoNotice.getState().notice).toBeNull();
  });
});

describe("archive navigation", () => {
  it.each([
    { destination: "/undo-env/thread", expected: "/draft/project" },
    { destination: "/undo-env/other-thread", expected: "/undo-env/other-thread" },
    { destination: "/settings", expected: "/settings" },
  ])("ends at $expected after opening $destination while archiving", async (route) => {
    router.state.location.href = "/undo-env/thread";
    router.state.matches[0]!.params = {
      environmentId: target.environmentId,
      threadId: target.threadId,
    };
    let finishArchive!: () => void;
    commands.archive.mockReturnValue(
      new Promise((resolve) => {
        finishArchive = () => resolve({ _tag: "Success", value: undefined });
      }),
    );
    const archived = useThreadActions().archiveThread(target);
    router.state.location.href = route.destination;
    finishArchive();
    expect((await archived)._tag).toBe("Success");
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Archived" });
    expect(router.state.location.href).toBe(route.expected);
  });
});

describe("delete navigation", () => {
  it.each([
    { type: "REPLACE", by: "the app's missing-thread redirect", fallsBack: true },
    { type: "PUSH", by: "the user opening another thread", fallsBack: false },
  ])("falls back: $fallsBack after $by while deleting", async ({ type, fallsBack }) => {
    router.state.matches[0]!.params = {
      environmentId: target.environmentId,
      threadId: target.threadId,
    };
    commands.delete.mockImplementation(async () => {
      for (const listener of router.history.listeners) listener({ action: { type } });
      return { _tag: "Success", value: undefined };
    });
    expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
    expect(router.navigate).toHaveBeenCalledTimes(fallsBack ? 1 : 0);
    expect(router.history.listeners.size).toBe(0);
  });
});

describe("mark done and snooze Undo", () => {
  it("reopens from the notice and expires the Undo after a manual reopen", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    const actions = useThreadActions();
    await actions.markThreadDone(target);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Done", count: 1 });
    expect(add).not.toHaveBeenCalled();
    const undo = currentUndo();
    await actions.reopenThread(target);
    await undo();
    expect(commands.reopen).toHaveBeenCalledOnce();
  });

  it("re-pins and re-snoozes a thread that marking done had cleared", async () => {
    const snoozedUntil = "2030-01-01T09:00:00.000Z";
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = snoozedUntil;
    const actions = useThreadActions();
    await actions.markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).toHaveBeenCalledOnce();
    expect(commands.pin).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "a0" },
    });
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil },
    });
  });

  it("re-snoozes without reopening a thread that was done beneath its snooze", async () => {
    const snoozedUntil = "2030-01-01T09:00:00.000Z";
    threadShell.doneOverride = "done";
    threadShell.snoozedUntil = snoozedUntil;
    const actions = useThreadActions();
    await actions.markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).not.toHaveBeenCalled();
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil },
    });
  });

  it("puts a manually ordered thread back in its active position", async () => {
    threadShell.activeOrderKey = "b5";
    await useThreadActions().markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).toHaveBeenCalledOnce();
    expect(commands.reorderActive).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "b5" },
    });
    expect(commands.reopen.mock.invocationCallOrder[0]).toBeLessThan(
      commands.reorderActive.mock.invocationCallOrder[0]!,
    );
  });

  it("puts an automatically ordered thread back at its Active anchor", async () => {
    threadShell.reopenedAt = "2026-01-02T00:00:00.000Z";
    await useThreadActions().markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        reason: "user",
        restoreReopenedAt: "2026-01-02T00:00:00.000Z",
      },
    });
    expect(commands.reorderActive).not.toHaveBeenCalled();
  });

  it("stops Done restoration if restoring the pin fails", async () => {
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = "2030-01-01T09:00:00.000Z";
    commands.pin.mockResolvedValue({ _tag: "Failure", cause: Cause.fail(new Error("Pin failed")) });
    vi.spyOn(toastManager, "add").mockReturnValue("toast");
    await useThreadActions().markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).toHaveBeenCalledOnce();
    expect(commands.pin).toHaveBeenCalledOnce();
    expect(commands.snooze).not.toHaveBeenCalled();
  });

  it("does not restore a snooze that had already woken", async () => {
    threadShell.snoozedUntil = "2020-01-01T09:00:00.000Z";
    const actions = useThreadActions();
    await actions.markThreadDone(target);
    await currentUndo()();
    expect(commands.reopen).toHaveBeenCalledOnce();
    expect(commands.snooze).not.toHaveBeenCalled();
  });

  describe("a markDone still waiting to sync", () => {
    const snoozedUntil = "2030-01-01T09:00:00.000Z";
    const cancelledOnDevice = { _tag: "Success", value: { sequence: 0, cancelledOnDevice: true } };

    it("re-snoozes a thread whose queued snooze the markDone replaced", async () => {
      // Snoozed offline: the queued snooze shows the thread snoozed.
      threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
      threadShell.snoozedUntil = snoozedUntil;
      await useThreadActions().markThreadDone(target);
      // The markDone replaced the queued snooze; cancelling it leaves the thread unsnoozed.
      threadShell.snoozedUntil = null;
      commands.reopen.mockResolvedValue(cancelledOnDevice);
      await currentUndo()();
      expect(commands.pin).not.toHaveBeenCalled();
      expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
        environmentId: target.environmentId,
        input: { threadId: target.threadId, snoozedUntil },
      });
    });

    it("leaves a snooze the environment still holds alone", async () => {
      threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
      threadShell.snoozedUntil = snoozedUntil;
      await useThreadActions().markThreadDone(target);
      commands.reopen.mockResolvedValue(cancelledOnDevice);
      await currentUndo()();
      expect(commands.pin).not.toHaveBeenCalled();
      expect(commands.snooze).not.toHaveBeenCalled();
    });
  });

  it("expires an older unpin Undo when the thread is done", async () => {
    const actions = useThreadActions();
    await actions.unpinThread(target);
    const staleUnpinUndo = currentUndo();
    await actions.markThreadDone(target);
    await staleUnpinUndo();
    expect(commands.pin).not.toHaveBeenCalled();
  });

  it.each([
    ["markThreadDone", "reopen"],
    ["snoozeThread", "unsnooze"],
  ] as const)("expires an older %s Undo when the thread is pinned", async (handler, inverse) => {
    const actions = useThreadActions();
    await (handler === "snoozeThread"
      ? actions.snoozeThread(target, "2099-01-01T09:00:00.000Z")
      : actions[handler](target));
    const staleUndo = currentUndo();
    await actions.pinThread(target);
    await staleUndo();
    expect(commands[inverse]).not.toHaveBeenCalled();
  });

  it("wakes the thread from the snooze notice", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    const actions = useThreadActions();
    await actions.snoozeThread(target, "2100-01-01T00:00:00.000Z");
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Snoozed", count: 1 });
    expect(add).not.toHaveBeenCalled();
    await currentUndo()();
    expect(commands.unsnooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, reason: "user" },
    });
  });
});

describe("archive and delete Undo expiry", () => {
  const otherThread = { environmentId: target.environmentId, threadId: ThreadId.make("other") };
  const otherEnvironment = {
    environmentId: EnvironmentId.make("other-env"),
    threadId: target.threadId,
  };
  const failure = { _tag: "Failure", cause: Cause.fail(new Error("Request failed")) };

  describe.each(["archiveThread", "deleteThread"] as const)("%s", (lifecycle) => {
    it.each([
      ["markThreadDone", "reopen"],
      ["snoozeThread", "unsnooze"],
      ["unpinThread", "pin"],
    ] as const)(
      "expires an earlier %s Undo for that thread only, across hook instances",
      async (handler, inverse) => {
        const sidebar = useThreadActions();
        const header = useThreadActions();
        for (const ref of [otherThread, otherEnvironment, target]) {
          await (handler === "snoozeThread"
            ? sidebar.snoozeThread(ref, "2099-01-01T09:00:00.000Z")
            : sidebar[handler](ref));
        }
        const staleUndo = currentUndo();
        await header[lifecycle](target);
        await staleUndo();
        expect(commands[inverse]).toHaveBeenCalledTimes(2);
        expect(commands[inverse]).not.toHaveBeenCalledWith(
          expect.objectContaining({
            environmentId: target.environmentId,
            input: expect.objectContaining({ threadId: target.threadId }),
          }),
        );
      },
    );

    it("keeps the earlier Undo when the request fails", async () => {
      const actions = useThreadActions();
      await actions.markThreadDone(target);
      commands[lifecycle === "archiveThread" ? "archive" : "delete"].mockResolvedValue(failure);
      await actions[lifecycle](target);
      expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Done" });
      await currentUndo()();
      expect(commands.reopen).toHaveBeenCalledOnce();
    });
  });

  it.each([true, false])(
    "expires the Archived Undo when deleting with shell loaded: %s",
    async (loaded) => {
      const actions = useThreadActions();
      await actions.archiveThread(target);
      const staleUndo = currentUndo();
      shellLoaded.current = loaded;
      await actions.deleteThread(target);
      expect(useThreadUndoNotice.getState().notice).toBeNull();
      await staleUndo();
      expect(commands.unarchive).not.toHaveBeenCalled();
    },
  );
});
