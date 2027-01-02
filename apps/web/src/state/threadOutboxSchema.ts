import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import {
  ChatAttachment,
  PastedTextAttachmentSource,
  UploadChatAttachment,
} from "@supaterm/contracts/chatAttachment";
import { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import { ModelSelection } from "@supaterm/contracts/modelSelection";
import { OrchestrationV2CreationSource, ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import {
  SpeechPostProcessingOptions,
  SpeechTranscriptionOptions,
} from "@supaterm/contracts/speech";
import * as Schema from "effect/Schema";

import { ThreadOutboxIssue } from "@supaterm/client-runtime/thread-outbox";
import { VoiceMessageDraft } from "@supaterm/client-runtime/voice-input";
import { AudioDestination } from "../speech/audioDestination";

const CreateThread = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  group: Schema.optionalKey(ThreadGroup),
  captain: Schema.optionalKey(Schema.Boolean),
});

export const OutboxTurnInput = Schema.Struct({
  commandId: CommandId,
  threadId: ThreadId,
  createdAt: Schema.optionalKey(Schema.String),
  creationSource: Schema.optionalKey(OrchestrationV2CreationSource),
  manualContinuationOfRunId: Schema.optionalKey(RunId),
  message: Schema.Struct({
    messageId: MessageId,
    role: Schema.Literal("user"),
    text: Schema.String,
    attachments: Schema.Array(Schema.Union([ChatAttachment, UploadChatAttachment])),
    context: Schema.optionalKey(OrchestrationMessageContext),
  }),
  modelSelection: Schema.optionalKey(ModelSelection),
  titleSeed: Schema.optionalKey(Schema.String),
  runtimeMode: RuntimeMode,
  dispatchMode: Schema.optionalKey(Schema.Literals(["auto", "queue", "steer", "restart", "start"])),
  freshContext: Schema.optionalKey(Schema.Boolean),
  bootstrap: Schema.optionalKey(
    Schema.Struct({
      createThread: Schema.optionalKey(CreateThread),
      prepareWorktree: Schema.optionalKey(
        Schema.Struct({
          requireWorktree: Schema.optionalKey(Schema.Boolean),
          projectCwd: Schema.String,
          baseBranch: Schema.optionalKey(Schema.String),
          plainProjectBaseBranch: Schema.optionalKey(Schema.String),
          branch: Schema.optionalKey(Schema.String),
          startFromOrigin: Schema.optionalKey(Schema.Boolean),
          repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String }))),
        }),
      ),
      runSetupScript: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

const outboxAttachmentFields = {
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  bytes: Schema.NullOr(Schema.instanceOf(Blob)),
  uploaded: Schema.optionalKey(ChatAttachment),
};

export const OutboxAttachment = Schema.Union([
  Schema.Struct({ ...outboxAttachmentFields, type: Schema.Literal("image") }),
  Schema.Struct({
    ...outboxAttachmentFields,
    type: Schema.Literal("file"),
    source: Schema.optionalKey(PastedTextAttachmentSource),
  }),
]);

export const OutboxVoice = Schema.Struct({
  audio: Schema.instanceOf(Blob),
  durationMs: Schema.Number,
  locale: Schema.String,
  /** The consent the recording was made under; delivery stops if it was withdrawn. */
  grantId: Schema.String,
  destination: AudioDestination,
  transcription: SpeechTranscriptionOptions,
  cleanup: Schema.NullOr(
    Schema.Struct({ options: SpeechPostProcessingOptions, grantId: Schema.String }),
  ),
  /** The text and caret the recording was made with; absent on rows from older builds. */
  draft: Schema.optionalKey(VoiceMessageDraft),
});
export type OutboxVoice = typeof OutboxVoice.Type;

export const OutboxTurn = Schema.Struct({
  environmentId: EnvironmentId,
  input: OutboxTurnInput,
  localAttachments: Schema.Array(OutboxAttachment),
  voice: Schema.optionalKey(OutboxVoice),
  pendingWorktree: Schema.optionalKey(
    Schema.Struct({
      projectCwd: Schema.String,
      plainProjectBaseBranch: Schema.optionalKey(Schema.String),
      requireWorktree: Schema.optionalKey(Schema.Boolean),
      startFromOrigin: Schema.optionalKey(Schema.Boolean),
      repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String }))),
    }),
  ),
  /** Sent before the project's workspace default was known; delivery decides between checkouts. */
  provisionalWorkspace: Schema.optionalKey(
    Schema.Struct({
      projectCwd: Schema.String,
      plainProjectBaseBranch: Schema.optionalKey(Schema.String),
      repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String }))),
    }),
  ),
  branch: Schema.optionalKey(Schema.String),
  triagePrompt: Schema.optionalKey(Schema.String),
  draftId: Schema.optionalKey(Schema.String),
  linkPullRequestUrl: Schema.optionalKey(Schema.String),
  background: Schema.optionalKey(Schema.Boolean),
});
export type OutboxTurn = typeof OutboxTurn.Type;

export const StoredOutboxEntry = Schema.Struct({
  schemaVersion: Schema.Literals([1, 2, 4, 5, 6, 7]),
  id: Schema.String,
  scope: Schema.String,
  createdAt: Schema.String,
  position: Schema.Number,
  payload: OutboxTurn,
  status: Schema.Literals(["pending", "failed", "delivered"]),
  attempted: Schema.Boolean,
  attempts: Schema.Number,
  retryAt: Schema.Number,
  issue: Schema.optional(ThreadOutboxIssue),
  error: Schema.NullOr(Schema.String),
  paused: Schema.Boolean,
  pauseUntil: Schema.Number,
});

// Older builds skip a version they cannot read. They would send a voice message as an empty prompt
// (4), replace the text sent with it (5), start a captain as an ordinary thread (6), or work in the
// main checkout of a project that asks for worktrees (7).
export function encodeStoredOutboxEntry(
  entry: Omit<typeof StoredOutboxEntry.Type, "schemaVersion">,
) {
  const { voice, input, provisionalWorkspace } = entry.payload;
  const schemaVersion = provisionalWorkspace
    ? 7
    : input.bootstrap?.createThread?.captain
      ? 6
      : voice === undefined
        ? 2
        : input.message.text
          ? 5
          : 4;
  return { schemaVersion, ...entry } as const;
}
