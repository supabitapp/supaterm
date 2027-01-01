import { EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { act } from "react";
import { create } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  alert: vi.fn<(title: string, message?: string) => void>(),
  confirm: vi.fn<(options: { onConfirm: () => void }) => void>(),
  remove: vi.fn<(message: unknown, canRemove: () => boolean) => Promise<boolean>>(),
  release: vi.fn<(messageId: string, removed: boolean) => void>(),
  goBack: vi.fn(),
}));

vi.mock("../voice-input/VoiceInputProvider", () => ({ voiceInputAtom: Atom.make(null) }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert, confirm: mocks.confirm }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ getState: () => undefined, canGoBack: () => true, goBack: mocks.goBack }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: vi.fn(), ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("../../state/thread-outbox-removal", () => ({ removePendingThreadCreation: mocks.remove }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellsAtom: Atom.make([]) },
}));
vi.mock("../../state/use-composer-drafts", () => ({ clearComposerDraftContent: vi.fn() }));
vi.mock("../../state/use-thread-outbox", () => ({
  editingQueuedMessageIdsAtom: Atom.make({}),
  holdDeletingQueuedMessage: () => true,
  releaseDeletingQueuedMessage: mocks.release,
}));

import { appAtomRegistry } from "../../state/atom-registry";
import {
  launchingCreationIds,
  pendingThreadCreationOutcomesAtom,
  recordPendingThreadCreationOutcome,
} from "../../state/pending-thread-creation";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { usePendingTaskListActions } from "./usePendingTaskListActions";

const messageId = MessageId.make("message");
const message = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  messageId,
};
const task = { kind: "pending", key: "row", title: "Fix it", message } as unknown as PendingNewTask;

let confirmDelete: (task: PendingNewTask) => void;
function Probe() {
  confirmDelete = usePendingTaskListActions(() => {}).confirmDeletePendingTask;
  return null;
}

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.remove.mockImplementation(async (_message, canRemove) => canRemove());
  await act(async () => create(<Probe />));
});
afterEach(() => {
  launchingCreationIds.clear();
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
});

it("keeps a task whose launch starts while its delete question is open", async () => {
  confirmDelete(task);
  launchingCreationIds.add(messageId);
  mocks.confirm.mock.lastCall![0].onConfirm();
  await vi.waitFor(() => expect(mocks.release).toHaveBeenCalledWith(messageId, false));
  expect(mocks.alert).toHaveBeenCalledWith(
    "Could not delete pending task",
    "The task is being sent.",
  );
});

it("does not offer to delete a task that is being sent", () => {
  launchingCreationIds.add(messageId);
  confirmDelete(task);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("clears the leftover row of a sent task and says it was sent", async () => {
  recordPendingThreadCreationOutcome({ kind: "delivered", message } as never);
  confirmDelete(task);
  expect(mocks.confirm).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(mocks.release).toHaveBeenCalledWith(messageId, true));
  expect(mocks.alert).toHaveBeenCalledWith("Fix it", "The task had already been sent.");
  expect(mocks.goBack).not.toHaveBeenCalled();
});
