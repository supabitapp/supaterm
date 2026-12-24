import { CommandId, EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

const disk = vi.hoisted(() => ({
  files: new Set<string>(),
  queued: [] as Array<import("./thread-outbox-model").QueuedThreadMessage>,
  loaded: true,
}));

vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;
    constructor(parent: string | { readonly uri: string }, name: string) {
      this.uri = `${typeof parent === "string" ? parent : parent.uri}/${name}`;
    }
    create() {}
    list() {
      return [...disk.files].flatMap((uri) =>
        uri.startsWith(`${this.uri}/`) ? [new File(uri)] : [],
      );
    }
  }
  class File {
    readonly uri: string;
    constructor(parent: string | { readonly uri: string }, name?: string) {
      this.uri = name === undefined ? String(parent) : `${(parent as Directory).uri}/${name}`;
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf("/") + 1);
    }
    get exists() {
      return disk.files.has(this.uri);
    }
    delete() {
      disk.files.delete(this.uri);
    }
    moveSync(destination: File) {
      disk.files.delete(this.uri);
      disk.files.add(destination.uri);
    }
  }
  return { Directory, File, Paths: { document: "file:///documents" } };
});

vi.mock("./thread-outbox", () => ({
  enqueueThreadOutboxMessage: async (message: (typeof disk.queued)[number]) => {
    disk.queued.push(message);
  },
  threadOutboxManager: {
    load: async () => disk.loaded,
    getSnapshot: () => disk.queued,
  },
}));

import {
  enqueueVoiceThreadOutboxMessage,
  releaseUnusedQueuedVoiceRecordings,
} from "./thread-outbox-audio";

it("moves a recording into the outbox and deletes only recordings no message owns", async () => {
  const recorder = "file:///cache/recording-1.M4A?token=1";
  disk.files.add(recorder);
  disk.files.add("file:///documents/thread-outbox-audio/legacy.wav");
  disk.files.add("file:///documents/thread-outbox-audio/discarded.m4a");
  disk.queued.push({
    environmentId: EnvironmentId.make("environment-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make("legacy"),
    commandId: CommandId.make("command-legacy"),
    text: "",
    attachments: [],
    voice: { durationMs: 1_000, language: "en-US", extension: ".wav" },
    createdAt: "2026-12-04T00:00:00.000Z",
  });

  await enqueueVoiceThreadOutboxMessage(
    recorder,
    {
      environmentId: EnvironmentId.make("environment-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("voice-1"),
      commandId: CommandId.make("command-voice-1"),
      text: "",
      attachments: [],
      createdAt: "2026-12-04T00:00:01.000Z",
    },
    { durationMs: 2_000, language: "en-US", destination: null },
  );
  expect(disk.queued.at(-1)?.voice).toEqual({
    durationMs: 2_000,
    language: "en-US",
    extension: ".m4a",
    destination: null,
  });

  disk.loaded = false;
  await releaseUnusedQueuedVoiceRecordings();
  expect(disk.files.has("file:///documents/thread-outbox-audio/discarded.m4a")).toBe(true);

  disk.loaded = true;
  await releaseUnusedQueuedVoiceRecordings();
  expect([...disk.files].toSorted()).toEqual([
    "file:///documents/thread-outbox-audio/legacy.wav",
    "file:///documents/thread-outbox-audio/voice-1.m4a",
  ]);
});
