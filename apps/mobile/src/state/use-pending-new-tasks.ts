import { groupUpdates } from "@supaterm/client-runtime/state/grouped-updates";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { deriveUnsentThreadTitle } from "../lib/projectThreadStartTurn";
import { appAtomRegistry } from "./atom-registry";
import {
  applyHeldNewTaskDraft,
  buildPendingDraftTasks,
  buildPendingQueuedTasks,
  isQueuedCreationSending,
  pendingDraftTask,
  type HeldNewTaskDraft,
  type PendingNewTask,
  type ThreadOutboxSendGate,
} from "./pending-new-tasks-model";
import { pendingThreadCreationOutcomesAtom, withLaunchingThreads } from "./pending-thread-creation";
import { visibleThreadRefs } from "@supaterm/client-runtime/state/threads";
import { flattenQueuedThreadMessages } from "./thread-outbox-model";
import { environmentThreadShells } from "./threads";
import { newTaskComposerDraftsAtom } from "./use-composer-drafts";
import {
  editingQueuedMessageIdsAtom,
  retryingQueuedMessageIdsAtom,
  threadOutboxShellStatusesAtom,
  useThreadOutboxMessages,
} from "./use-thread-outbox";
import { environmentSession, sessionHasScope } from "./session";
import { workspaceConnections } from "./workspace";

export type {
  PendingDraftTask,
  PendingNewTask,
  PendingQueuedTask,
} from "./pending-new-tasks-model";

const heldNewTaskDraftAtom = Atom.make<HeldNewTaskDraft | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:held-new-task-draft"),
);

export function holdNewTaskDraft(draftKey: string): () => void {
  const draft = appAtomRegistry.get(newTaskComposerDraftsAtom)[draftKey];
  const held: HeldNewTaskDraft = {
    draftKey,
    content:
      draft !== undefined && pendingDraftTask(draftKey, draft) !== null
        ? { text: draft.text, attachments: draft.attachments }
        : null,
  };
  appAtomRegistry.set(heldNewTaskDraftAtom, held);
  return () => {
    if (appAtomRegistry.get(heldNewTaskDraftAtom) === held) {
      appAtomRegistry.set(heldNewTaskDraftAtom, null);
    }
  };
}

const pendingDraftTasksAtom = Atom.make((get) =>
  buildPendingDraftTasks(
    applyHeldNewTaskDraft(get(newTaskComposerDraftsAtom), get(heldNewTaskDraftAtom)),
  ),
).pipe(
  Atom.withEquality(Equal.equals),
  Atom.keepAlive,
  Atom.withLabel("mobile:pending-draft-tasks"),
);

const threadOutboxSendGateAtom = Atom.make((get): ThreadOutboxSendGate => {
  const connected = get(workspaceConnections.environmentsAtom).flatMap((environment) =>
    environment.connectionState === "connected" ? [environment.environmentId] : [],
  );
  return {
    connectedEnvironmentIds: new Set(connected),
    operableEnvironmentIds: new Set(
      connected.filter((environmentId) =>
        sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        ),
      ),
    ),
    shellStatuses: get(threadOutboxShellStatusesAtom),
    retryingMessageIds: get(retryingQueuedMessageIdsAtom),
    heldMessageIds: get(editingQueuedMessageIdsAtom),
  };
}).pipe(Atom.withLabel("mobile:pending-new-tasks:send-gate"));
const shownSendGateAtom = groupUpdates(threadOutboxSendGateAtom);

export function usePendingNewTasks(): ReadonlyArray<PendingNewTask> {
  const resolve = useMessages();
  const queuedMessagesByThreadKey = useThreadOutboxMessages();
  const draftTasks = useAtomValue(pendingDraftTasksAtom).map((task) => ({
    ...task,
    title: deriveUnsentThreadTitle(task.draft, resolve),
  }));
  const sendGate = useAtomValue(shownSendGateAtom);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const visibleMessages = visibleThreadRefs(
    flattenQueuedThreadMessages(queuedMessagesByThreadKey),
    hiddenKeys,
  );
  return [...draftTasks, ...buildPendingQueuedTasks(visibleMessages, sendGate, resolve)];
}

/** The list's threads, with creations the outbox is sending placed as working. */
export function useLaunchingThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  const resolve = useMessages();
  const queuedMessagesByThreadKey = useThreadOutboxMessages();
  const outcomes = useAtomValue(pendingThreadCreationOutcomesAtom);
  const hiddenThreadKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const sendGate = useAtomValue(shownSendGateAtom);
  return useMemo(() => {
    const launches = [
      ...flattenQueuedThreadMessages(queuedMessagesByThreadKey).filter((message) =>
        isQueuedCreationSending(message, sendGate),
      ),
      ...Object.values(outcomes).flatMap((outcome) =>
        outcome.kind === "delivered" ? [outcome.message] : [],
      ),
    ];
    return withLaunchingThreads({ threads, launches, hiddenThreadKeys }, resolve);
  }, [threads, queuedMessagesByThreadKey, outcomes, hiddenThreadKeys, sendGate, resolve]);
}
