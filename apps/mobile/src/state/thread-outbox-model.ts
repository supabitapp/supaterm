import {
  flattenThreadOutboxMessages,
  shouldRetryVoiceTranscription,
} from "@supaterm/client-runtime/thread-outbox";
export {
  shouldRetryThreadOutboxDelivery,
  threadOutboxRetryDelayMs,
} from "@supaterm/client-runtime/thread-outbox";
export {
  resolveThreadOutboxDeliveryAction,
  resolveThreadOutboxDispatchStep,
  resolveThreadOutboxFailureAction,
  type ThreadOutboxCommandStage,
  type ThreadOutboxFailureAction,
} from "@supaterm/client-runtime/thread-outbox";
import {
  CommandId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  type ProjectId as ProjectIdType,
} from "@supaterm/contracts/baseSchemas";
import { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import {
  ModelSelection,
  type ModelSelection as ModelSelectionType,
} from "@supaterm/contracts/modelSelection";
import { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  RuntimeMode,
  type RuntimeMode as RuntimeModeType,
} from "@supaterm/contracts/providerPolicy";
import type { ServerProvider, ServerProviderModel } from "@supaterm/contracts/server";
import { VoiceTranscriptionDestination } from "@supaterm/contracts/settings";
import * as Schema from "effect/Schema";
import {
  insertQueuedTranscript,
  VoiceMessageDraft,
  VoiceTranscriptionError,
} from "@supaterm/client-runtime/voice-input";
import { normalizeQueuedCodexEffort } from "@supaterm/shared/model";
import { msg, mSource, type M } from "gt-react-native";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";

import { DraftComposerAttachmentSchema } from "../lib/composer-image-schema";
import { withImplicitFastModeSelection } from "../lib/providerOptions";
import type { ComposerDispatchMode } from "@supaterm/client-runtime/state/composer-dispatch";
import type { DraftComposerAttachment } from "../lib/composerImages";

const THREAD_OUTBOX_SCHEMA_VERSION = 5;
// Builds that read only up to version 5 would replace this text with the transcript.
const VOICE_WITH_TEXT_SCHEMA_VERSION = 6;
// Builds that read only up to version 6 would start the captain as an ordinary thread.
const CAPTAIN_SCHEMA_VERSION = 7;

const QueuedThreadCreationSchema = Schema.Struct({
  projectId: ProjectId,
  projectTitle: Schema.optional(Schema.String),
  projectCwd: Schema.optional(Schema.String),
  workspaceMode: Schema.Literals(["local", "worktree"]),
  branch: Schema.NullOr(Schema.String),
  useDefaultBranch: Schema.optional(Schema.Literal(true)),
  worktreePath: Schema.NullOr(Schema.String),
  startFromOrigin: Schema.optional(Schema.Boolean),
  pullRequestReference: Schema.optional(Schema.String),
  repositories: Schema.optional(Schema.Array(Schema.String)),
  startsFromRepositoryDefaults: Schema.optional(Schema.Boolean),
  captain: Schema.optional(Schema.Boolean),
  group: Schema.optional(ThreadGroup),
});

const QueuedVoiceRecordingSchema = Schema.Struct({
  durationMs: NonNegativeInt,
  language: Schema.String,
  extension: Schema.optional(Schema.String),
  destination: Schema.optional(Schema.NullOr(VoiceTranscriptionDestination)),
  draft: Schema.optional(VoiceMessageDraft),
});

const QueuedThreadMessageSchema = Schema.Struct({
  schemaVersion: Schema.Literals([
    1,
    2,
    3,
    4,
    THREAD_OUTBOX_SCHEMA_VERSION,
    VOICE_WITH_TEXT_SCHEMA_VERSION,
    CAPTAIN_SCHEMA_VERSION,
  ]),
  environmentId: EnvironmentId,
  threadId: ThreadId,
  messageId: MessageId,
  commandId: CommandId,
  text: Schema.String,
  restoreToDraft: Schema.optional(Schema.Boolean),
  context: Schema.optional(OrchestrationMessageContext),
  attachments: Schema.Array(DraftComposerAttachmentSchema),
  modelSelection: Schema.optional(ModelSelection),
  dispatchMode: Schema.optional(Schema.Literals(["auto", "queue", "steer", "restart"])),
  freshContext: Schema.optional(Schema.Boolean),
  runtimeMode: Schema.optional(RuntimeMode),
  creation: Schema.optional(QueuedThreadCreationSchema),
  voice: Schema.optional(QueuedVoiceRecordingSchema),
  failure: Schema.optional(Schema.String),
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
  triagePrompt: Schema.optional(Schema.String),
  sourceDraftKey: Schema.optional(Schema.String),
  createdAt: IsoDateTime,
});

const decodeStoredQueuedThreadMessage = Schema.decodeUnknownSync(QueuedThreadMessageSchema);
const encodeStoredQueuedThreadMessage = Schema.encodeUnknownSync(QueuedThreadMessageSchema);

export interface QueuedThreadCreation {
  readonly projectId: ProjectIdType;
  readonly projectTitle?: string;
  readonly projectCwd?: string;
  readonly workspaceMode: "local" | "worktree";
  readonly branch: string | null;
  readonly useDefaultBranch?: true;
  readonly worktreePath: string | null;
  readonly startFromOrigin?: boolean;
  readonly pullRequestReference?: string;
  /** Tracked repositories the new worktree takes, by path; absent leaves the choice to the server. */
  readonly repositories?: ReadonlyArray<string>;
  /** The project folder is no Git repository, so a new worktree needs no base branch. */
  readonly startsFromRepositoryDefaults?: boolean;
  /** The thread starts as a captain. */
  readonly captain?: boolean;
  /** The group the new thread joins, as the draft stored it. */
  readonly group?: ThreadGroup;
}

/** A recording sent with the message; delivery transcribes it into `text` before sending. */
export interface QueuedVoiceRecording {
  readonly durationMs: number;
  /** BCP 47, or "auto"; captured when recorded. */
  readonly language: string;
  /** Of `thread-outbox-audio/<messageId><extension>`. */
  readonly extension: string;
  /** Where Send was pressed to transcribe it: null on this device, absent on rows from before the port. */
  readonly destination?: VoiceTranscriptionDestination | null;
  /** The text and caret the recording was made with; absent on rows from older builds. */
  readonly draft?: VoiceMessageDraft;
}

export interface QueuedThreadMessage {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly commandId: CommandId;
  readonly text: string;
  readonly restoreToDraft?: boolean;
  readonly context?: OrchestrationMessageContext;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly modelSelection?: ModelSelectionType;
  readonly runtimeMode?: RuntimeModeType;
  /**
   * Captured at enqueue time because the drain can fire long after the tap.
   */
  readonly dispatchMode?: ComposerDispatchMode;
  /** Starts a new provider session (`/clear`). */
  readonly freshContext?: boolean;
  readonly triagePrompt?: string;
  readonly creation?: QueuedThreadCreation;
  readonly voice?: QueuedVoiceRecording;
  /**
   * Why delivery stopped where only the user can continue it. The entry holds its thread's
   * queue until they retry or discard it.
   */
  readonly failure?: string;
  readonly unconfirmed?: true;
  /** The new-task draft this was sent from, so a relaunch can drop a copy the kill left on disk. */
  readonly sourceDraftKey?: string;
  readonly createdAt: string;
}

export interface ThreadSettingsSnapshot {
  readonly modelSelection: ModelSelectionType;
  readonly runtimeMode: RuntimeModeType;
}

export function resolveQueuedThreadSettings(
  message: QueuedThreadMessage,
  thread: ThreadSettingsSnapshot,
  providers: ReadonlyArray<
    Pick<ServerProvider, "instanceId"> & {
      readonly driver?: ServerProvider["driver"];
      readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "capabilities">>;
    }
  > = [],
): ThreadSettingsSnapshot {
  const selection = message.modelSelection ?? thread.modelSelection;
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  return {
    modelSelection:
      provider?.driver === "codex"
        ? normalizeQueuedCodexEffort(
            selection,
            provider.models.find((model) => model.slug === selection.model)?.capabilities,
          )
        : withImplicitFastModeSelection(selection, providers),
    runtimeMode: message.runtimeMode ?? thread.runtimeMode,
  };
}

export function modelSelectionsEqual(left: ModelSelectionType, right: ModelSelectionType): boolean {
  return (
    left.instanceId === right.instanceId &&
    left.model === right.model &&
    JSON.stringify(left.options ?? null) === JSON.stringify(right.options ?? null)
  );
}

export function encodeQueuedThreadMessage(message: QueuedThreadMessage): unknown {
  return encodeStoredQueuedThreadMessage({
    schemaVersion: message.creation?.captain
      ? CAPTAIN_SCHEMA_VERSION
      : message.voice && message.text
        ? VOICE_WITH_TEXT_SCHEMA_VERSION
        : THREAD_OUTBOX_SCHEMA_VERSION,
    ...message,
  });
}

export function decodeQueuedThreadMessage(value: unknown): QueuedThreadMessage {
  const { schemaVersion: _, voice, ...message } = decodeStoredQueuedThreadMessage(value);
  if (voice === undefined) return message;
  const { durationMs, language, extension, destination, draft } = voice;
  const recording = { durationMs, language, extension: extension ?? ".wav" };
  if (destination === undefined) {
    return {
      failure: msg("Recorded before an update, so it wasn't sent. Try again or discard it."),
      ...message,
      voice: recording,
    };
  }
  return { ...message, voice: { ...recording, destination, ...(draft ? { draft } : {}) } };
}

export const flattenQueuedThreadMessages = flattenThreadOutboxMessages<QueuedThreadMessage>;

/**
 * Whether follow-ups wait behind a pending task. They are queued on the task's
 * machine, so the task cannot move to another one without stranding them.
 */
export function hasQueuedFollowUps(
  queues: Readonly<Record<string, ReadonlyArray<QueuedThreadMessage>>>,
  creation: QueuedThreadMessage,
): boolean {
  return (queues[`${creation.environmentId}:${creation.threadId}`] ?? []).some(
    (message) => message.creation === undefined,
  );
}

export function isQueuedThreadCreationSendable(message: QueuedThreadMessage): boolean {
  if (!message.creation) {
    return false;
  }
  const hasContent =
    message.text.trim().length > 0 || message.attachments.length > 0 || message.voice !== undefined;
  if (!hasContent || message.modelSelection === undefined) {
    return false;
  }
  return (
    message.creation.workspaceMode !== "worktree" ||
    Boolean(message.creation.branch) ||
    message.creation.useDefaultBranch === true ||
    message.creation.startsFromRepositoryDefaults === true
  );
}

export type AcknowledgedThreadMessage = QueuedThreadMessage & {
  /** The server sequence that committed the message; older servers do not report it. */
  readonly sequence?: number;
};

type QueuedVoiceTranscriptionStep =
  /** `message` is the text message that replaces the recording. */
  | { readonly step: "transcribed"; readonly message: QueuedThreadMessage }
  /** Waits for the user. `message` replaces the queued entry. */
  | { readonly step: "hold"; readonly message: QueuedThreadMessage }
  | { readonly step: "retry" };

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

// Android's recognizer stays busy until a cancelled dictation releases it, a moment after Send.
function onDeviceSpeechBusy(error: VoiceTranscriptionError): boolean {
  const { cause } = error;
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === "busy";
}

/** Transport failures retry; anything the transcriber refused waits for the user. */
export function resolveQueuedVoiceTranscription(
  message: QueuedThreadMessage,
  outcome: { readonly transcript: string } | { readonly error: unknown },
  m: M = mSource,
): QueuedVoiceTranscriptionStep {
  const hold = (failure: string): QueuedVoiceTranscriptionStep => ({
    step: "hold",
    message: { ...message, failure },
  });
  if ("error" in outcome) {
    const { error } = outcome;
    if (shouldRetryVoiceTranscription(error)) return { step: "retry" };
    if (isVoiceTranscriptionError(error))
      return onDeviceSpeechBusy(error)
        ? { step: "retry" }
        : hold(errorDisplayMessage(error, m) ?? error.message);
    return hold(
      error instanceof Error ? error.message : m(msg("The recording couldn't be transcribed.")),
    );
  }
  const transcript = outcome.transcript.trim();
  if (transcript.length === 0) return hold(m(msg("No speech was detected.")));
  const { voice, failure: _, ...rest } = message;
  const text = insertQueuedTranscript({
    text: message.text,
    draft: voice?.draft,
    transcript,
    locale: voice?.language ?? "auto",
  });
  return { step: "transcribed", message: { ...rest, text } };
}
