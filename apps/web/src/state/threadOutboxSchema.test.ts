import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { OutboxTurn, StoredOutboxEntry, encodeStoredOutboxEntry } from "./threadOutboxSchema";

const decodeStored = Schema.decodeSync(StoredOutboxEntry);
const decodeUnknownStored = Schema.decodeUnknownSync(StoredOutboxEntry);
const { pendingWorktree: _, ...legacyPayloadFields } = OutboxTurn.fields;
const decodeLegacy = Schema.decodeUnknownSync(
  Schema.Struct({
    ...StoredOutboxEntry.fields,
    schemaVersion: Schema.Literal(1),
    payload: Schema.Struct(legacyPayloadFields),
  }),
);

function queuedWorktree() {
  return {
    id: "message",
    scope: "environment:thread",
    createdAt: "2026-10-09T00:00:00Z",
    position: 1,
    payload: {
      environmentId: EnvironmentId.make("environment"),
      input: {
        commandId: CommandId.make("command"),
        threadId: ThreadId.make("thread"),
        message: {
          messageId: MessageId.make("message"),
          role: "user" as const,
          text: "Offline task",
          attachments: [],
        },
        runtimeMode: "full-access" as const,
      },
      pendingWorktree: { projectCwd: "/project", startFromOrigin: true },
      localAttachments: [
        {
          id: "local-file",
          type: "file" as const,
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 5,
          bytes: new Blob(["notes"]),
        },
      ],
    },
    status: "pending" as const,
    attempted: false,
    attempts: 0,
    retryAt: 0,
    error: null,
    paused: false,
    pauseUntil: 0,
  };
}

describe("stored thread outbox compatibility", () => {
  it("retains unresolved worktree intent and attachment bytes in the new format", async () => {
    const saved = encodeStoredOutboxEntry(queuedWorktree());
    const restored = decodeStored(saved);
    expect(restored.schemaVersion).toBe(2);
    expect(restored.payload.pendingWorktree).toEqual({
      projectCwd: "/project",
      startFromOrigin: true,
    });
    expect(await restored.payload.localAttachments[0]?.bytes?.text()).toBe("notes");
  });

  it("starts a queued captain as a captain", () => {
    const entry = queuedWorktree();
    const createThread = {
      projectId: ProjectId.make("project"),
      title: "Run the release",
      modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "haiku" },
      runtimeMode: "full-access" as const,
      branch: null,
      worktreePath: null,
      createdAt: "2026-10-09T00:00:00Z",
      captain: true,
    };
    const saved = encodeStoredOutboxEntry({
      ...entry,
      payload: {
        ...entry.payload,
        input: { ...entry.payload.input, bootstrap: { createThread } },
      },
    });
    expect(decodeStored(saved).payload.input.bootstrap?.createThread).toEqual(createThread);
    // An older tab would send the prompt to an ordinary thread.
    const decodeOlderBuild = Schema.decodeUnknownSync(
      Schema.Struct({ ...StoredOutboxEntry.fields, schemaVersion: Schema.Literals([1, 2, 4, 5]) }),
    );
    expect(() => decodeOlderBuild(saved)).toThrow();
  });

  it("keeps a provisional workspace away from tabs that would send it as it is", () => {
    const { pendingWorktree: _, ...payload } = queuedWorktree().payload;
    const provisionalWorkspace = { projectCwd: "/project" };
    const saved = encodeStoredOutboxEntry({
      ...queuedWorktree(),
      payload: { ...payload, provisionalWorkspace },
    });
    expect(decodeStored(saved).payload.provisionalWorkspace).toEqual(provisionalWorkspace);
    const decodeOlderBuild = Schema.decodeUnknownSync(
      Schema.Struct({
        ...StoredOutboxEntry.fields,
        schemaVersion: Schema.Literals([1, 2, 4, 5, 6]),
      }),
    );
    expect(() => decodeOlderBuild(saved)).toThrow();
  });

  it("prevents older tabs from reading a worktree request without its workspace intent", () => {
    const saved = encodeStoredOutboxEntry(queuedWorktree());
    expect(() => decodeLegacy(saved)).toThrow();
    expect(decodeLegacy({ ...saved, schemaVersion: 1 }).payload).not.toHaveProperty(
      "pendingWorktree",
    );
  });

  it("keeps a voice message away from builds that would send it as an empty prompt", () => {
    const entry = queuedWorktree();
    const saved = encodeStoredOutboxEntry({
      ...entry,
      payload: {
        ...entry.payload,
        voice: {
          audio: new Blob([new Uint8Array(64)]),
          durationMs: 1,
          locale: "en-US",
          grantId: "grant",
          destination: { kind: "device" },
          transcription: {
            speechLanguage: "auto",
            speechTranslateToEnglish: false,
            speechCustomWords: [],
            speechRemoveFillerWords: true,
            speechSilenceFiltering: true,
          },
          cleanup: null,
        },
      },
    });
    expect(decodeStored(saved).payload.voice?.audio).toBeInstanceOf(Blob);
    const decodeOlderBuild = Schema.decodeUnknownSync(
      Schema.Struct({ ...StoredOutboxEntry.fields, schemaVersion: Schema.Literals([1, 2]) }),
    );
    expect(() => decodeOlderBuild(saved)).toThrow();
    const { message } = saved.payload.input;
    const { schemaVersion: _, ...unversioned } = saved;
    const withText = encodeStoredOutboxEntry({
      ...unversioned,
      payload: {
        ...saved.payload,
        input: { ...saved.payload.input, message: { ...message, text: "Fix this:" } },
      },
    });
    expect(withText.schemaVersion).toBeGreaterThan(4);
    expect(decodeStored(withText).payload.input.message.text).toBe("Fix this:");
  });

  it("continues loading messages persisted by older clients", () => {
    const { pendingWorktree: _, ...legacyPayload } = queuedWorktree().payload;
    const restored = decodeStored({
      ...queuedWorktree(),
      schemaVersion: 1,
      payload: legacyPayload,
    });
    expect(restored.payload.input.message.text).toBe("Offline task");
    expect(restored.payload.pendingWorktree).toBeUndefined();
  });

  it.each([false, true])(
    "drops legacy automatic-compaction metadata without losing the queued message: accepted=%s",
    (compactAccepted) => {
      const saved = encodeStoredOutboxEntry(queuedWorktree());
      const legacyEntry = {
        ...saved,
        payload: { ...saved.payload, compactBeforeSend: true, compactAccepted },
      };
      const restored = decodeStored(legacyEntry);
      expect(restored.payload).toEqual(saved.payload);
    },
  );

  it("drops a retired window capture source without losing the queued message", () => {
    const saved = encodeStoredOutboxEntry(queuedWorktree());
    const image = {
      id: "local-image",
      type: "image" as const,
      name: "Finder.png",
      mimeType: "image/png",
      sizeBytes: 5,
      bytes: null,
    };
    const pasted = {
      ...saved.payload.localAttachments[0]!,
      source: { _tag: "pasted-text" as const },
    };
    const restored = decodeUnknownStored({
      ...saved,
      payload: {
        ...saved.payload,
        localAttachments: [
          { ...image, source: { kind: "snap-shot", appName: "Finder", windowTitle: "Downloads" } },
          pasted,
        ],
      },
    });
    expect(restored.payload.localAttachments).toEqual([image, pasted]);
  });
});
