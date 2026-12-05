import type { MessageId } from "@supaterm/contracts";

import { loadExpoFileSystem } from "../lib/expoFileSystem";
import { enqueueThreadOutboxMessage, threadOutboxManager } from "./thread-outbox";
import type { QueuedThreadMessage, QueuedVoiceRecording } from "./thread-outbox-model";

const THREAD_OUTBOX_AUDIO_DIRECTORY = "thread-outbox-audio";

async function audioDirectory() {
  const { Directory, Paths } = await loadExpoFileSystem();
  const directory = new Directory(Paths.document, THREAD_OUTBOX_AUDIO_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  return directory;
}

export function recordingExtension(uri: string): string {
  return /(\.[a-z\d]{1,5})$/i.exec(uri.split(/[?#]/)[0] ?? "")?.[1]?.toLowerCase() ?? "";
}

export async function queuedVoiceRecordingFile(
  messageId: MessageId,
  voice: Pick<QueuedVoiceRecording, "extension">,
) {
  const { File } = await loadExpoFileSystem();
  return new File(await audioDirectory(), `${encodeURIComponent(messageId)}${voice.extension}`);
}

/**
 * Moves the recorder's file into the outbox and queues its message in one step, so the
 * unused-recording sweep never finds the file without its owner.
 */
export async function enqueueVoiceThreadOutboxMessage(
  recordingUri: string,
  draft: Omit<QueuedThreadMessage, "voice">,
  voice: Omit<QueuedVoiceRecording, "extension">,
): Promise<void> {
  const message: QueuedThreadMessage = {
    ...draft,
    voice: { ...voice, extension: recordingExtension(recordingUri) },
  };
  const { File } = await loadExpoFileSystem();
  const destination = await queuedVoiceRecordingFile(message.messageId, message.voice!);
  if (destination.exists) destination.delete();
  new File(recordingUri).moveSync(destination);
  try {
    await enqueueThreadOutboxMessage(message);
  } catch (error) {
    if (destination.exists) destination.delete();
    throw error;
  }
}

/** Deletes recordings that no queued voice message owns any more. */
export async function releaseUnusedQueuedVoiceRecordings(): Promise<void> {
  // An unreadable outbox record may still own a recording.
  if (!(await threadOutboxManager.load())) return;
  const { File } = await loadExpoFileSystem();
  const directory = await audioDirectory();
  const owners = new Set<string>(
    threadOutboxManager
      .getSnapshot()
      .flatMap((message: QueuedThreadMessage) =>
        message.voice ? [`${encodeURIComponent(message.messageId)}${message.voice.extension}`] : [],
      ),
  );
  for (const entry of directory.list()) {
    if (entry instanceof File && !owners.has(entry.name)) entry.delete();
  }
}
