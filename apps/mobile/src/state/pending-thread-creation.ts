import {
  buildPendingThreadShell,
  type PendingThreadCreation as SharedPendingThreadCreation,
  type PendingThreadCreationOutcome as SharedPendingThreadCreationOutcome,
} from "@supaterm/client-runtime/pending-thread-creation";
import { DEFAULT_RUNTIME_MODE } from "@supaterm/contracts/providerPolicy";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { visibleThreadRefs } from "@supaterm/client-runtime/state/threads";
import { asLaunchingThread } from "@supaterm/client-runtime/state/thread-inbox";
import type { MessageId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { mSource } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { deriveUnsentThreadTitle } from "../lib/projectThreadStartTurn";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import type { QueuedThreadMessage } from "./thread-outbox-model";

export {
  isPendingThreadCreationVisible,
  pendingThreadCreationMessage,
  resolvePendingThreadCreation,
} from "@supaterm/client-runtime/pending-thread-creation";

export type PendingThreadCreationOutcome = SharedPendingThreadCreationOutcome<QueuedThreadMessage>;
export type PendingThreadCreation = SharedPendingThreadCreation<QueuedThreadMessage>;

export const pendingThreadCreationOutcomesAtom = Atom.make<
  Readonly<Record<string, PendingThreadCreationOutcome>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:pending-thread-creation:outcomes"));

/** New tasks whose launch is on its way to the server; before that, a hold still stops the send. */
export const launchingCreationIds = new Set<MessageId>();

export function recordPendingThreadCreationOutcome(outcome: PendingThreadCreationOutcome): void {
  const key = scopedThreadKey(outcome.message.environmentId, outcome.message.threadId);
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {
    ...appAtomRegistry.get(pendingThreadCreationOutcomesAtom),
    [key]: outcome,
  });
}

export function clearPendingThreadCreationOutcome(threadKey: string): void {
  const current = appAtomRegistry.get(pendingThreadCreationOutcomesAtom);
  if (!current[threadKey]) {
    return;
  }
  const next = { ...current };
  delete next[threadKey];
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, next);
}

/** Launches show as preparing from Send, before the server's shell exists, until their first run. */
export function withLaunchingThreads(
  input: {
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly launches: ReadonlyArray<QueuedThreadMessage>;
    readonly hiddenThreadKeys: ReadonlySet<string>;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<EnvironmentThreadShell> {
  if (input.launches.length === 0) return input.threads;
  const launchByKey = new Map<string, QueuedThreadMessage>();
  for (const message of visibleThreadRefs(input.launches, input.hiddenThreadKeys)) {
    if (!message.creation) continue;
    launchByKey.set(scopedThreadKey(message.environmentId, message.threadId), message);
  }
  if (launchByKey.size === 0) return input.threads;
  const threads = input.threads.map((thread) => {
    const key = scopedThreadKey(thread.environmentId, thread.id);
    const launch = launchByKey.get(key);
    if (!launch) return thread;
    launchByKey.delete(key);
    return asLaunchingThread(thread);
  });
  for (const launch of launchByKey.values()) {
    const shell = pendingThreadCreationShell(launch, resolve);
    if (shell) threads.push(asLaunchingThread(shell));
  }
  return threads;
}

/** Adapt the native queue format to the shared pending-thread presentation. */
export function pendingThreadCreationShell(
  message: QueuedThreadMessage,
  resolve: MessageResolver = mSource,
): EnvironmentThreadShell | null {
  const creation = message.creation;
  if (!creation || !message.modelSelection) return null;
  return buildPendingThreadShell({
    environmentId: message.environmentId,
    threadId: message.threadId,
    projectId: creation.projectId,
    title: deriveUnsentThreadTitle(message, resolve),
    modelSelection: message.modelSelection,
    runtimeMode: message.runtimeMode ?? DEFAULT_RUNTIME_MODE,
    branch: creation.branch,
    worktreePath: creation.workspaceMode === "worktree" ? null : creation.worktreePath,
    createdAt: message.createdAt,
    creationSource: "mobile",
  });
}
