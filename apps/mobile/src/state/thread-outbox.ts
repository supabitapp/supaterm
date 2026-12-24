import { logDiagnostic } from "../lib/diagnosticLog";
import type { VoiceTranscriptionDestination } from "@supaterm/contracts/settings";

import { appAtomRegistry } from "./atom-registry";
import { createThreadOutboxManager } from "./thread-outbox-manager";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import { expoThreadOutboxStorage, flushThreadOutboxWrites } from "./thread-outbox-storage";

export * from "./thread-outbox-model";

export const threadOutboxManager = createThreadOutboxManager({
  registry: appAtomRegistry,
  storage: expoThreadOutboxStorage,
});

/** Drain queued mutations too; optimistic publication precedes the durable file write. */
export async function flushThreadOutbox(): Promise<void> {
  await threadOutboxManager.serialize(async () => {});
  await flushThreadOutboxWrites();
}

const enqueueListeners = new Set<(message: QueuedThreadMessage) => void>();

export function onThreadOutboxEnqueue(listener: (message: QueuedThreadMessage) => void) {
  enqueueListeners.add(listener);
  return () => {
    enqueueListeners.delete(listener);
  };
}

export function enqueueThreadOutboxMessage(message: QueuedThreadMessage): Promise<void> {
  logDiagnostic("message.queued");
  for (const listener of enqueueListeners) listener(message);
  return threadOutboxManager.enqueue(message).catch((error) => {
    logDiagnostic("storage.failed");
    throw error;
  });
}

export function confirmThreadOutboxMessageQueued(message: QueuedThreadMessage): Promise<boolean> {
  return threadOutboxManager.confirmQueued(message);
}

/** Returns false if removed or if expectedRevision differs from threadOutboxRevision; otherwise rewrites the message. */
export function updateThreadOutboxMessage(
  message: QueuedThreadMessage,
  expectedRevision?: number,
  canUpdate?: () => boolean,
): Promise<boolean> {
  return threadOutboxManager.update(message, expectedRevision, canUpdate);
}

/**
 * Lets the drain deliver a held message again. A held recording is transcribed through
 * `destination`, the choice in effect now.
 */
export function retryHeldThreadOutboxMessage(
  message: QueuedThreadMessage,
  destination: VoiceTranscriptionDestination | null,
): Promise<boolean> {
  const { failure: _, ...retried } = message;
  return threadOutboxManager.update(
    retried.voice ? { ...retried, voice: { ...retried.voice, destination } } : retried,
    threadOutboxManager.revisionOf(message.messageId),
  );
}

export function threadOutboxRevision(messageId: QueuedThreadMessage["messageId"]): number {
  return threadOutboxManager.revisionOf(messageId);
}

// Removal needs draft-state ownership to release files; keep that dependency outside this module.
