import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import { isBackgroundWorkRefusal } from "./state/threadExecution.ts";
import * as Schema from "effect/Schema";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  type AtomCommandResult,
} from "./state/runtime.ts";
import * as Predicate from "effect/Predicate";
import * as HttpClientError from "effect/http/HttpClientError";
import { isTransportConnectionErrorMessage } from "./errors/transport.ts";
import {
  directFileAttachmentUploadBytes,
  fileAttachmentTooLargeMessage,
} from "./state/attachments.ts";
import type { EnvironmentShellStatus } from "./state/shell.ts";
import type { ThreadFamilyRead } from "./state/threadFamilies.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export const SLOW_MESSAGE_DELAY_MS = 10_000;

export const ThreadOutboxIssue = Schema.Literals(["interrupted", "timeout", "unconfirmed"]);
export type ThreadOutboxIssue = typeof ThreadOutboxIssue.Type;

export const deliveryNotice = {
  slow: { label: msg("Still sending…"), detail: msg("The server is taking longer than usual.") },
  interrupted: {
    label: msg("Reconnecting…"),
    detail: msg("Your message is saved. We'll retry automatically."),
  },
  timeout: {
    label: msg("Retrying shortly"),
    detail: msg("The server hasn't confirmed your message yet."),
  },
  unconfirmed: {
    label: msg("Delivery unconfirmed"),
    detail: msg("We couldn't confirm whether your message was received."),
  },
  offline: { label: msg("Will send when you're back online.") },
};

export function threadOutboxCommandIssue(
  result: AtomCommandResult<unknown, unknown>,
  error: unknown,
): ThreadOutboxIssue | undefined {
  if (isAtomCommandInterrupted(result)) return "interrupted";
  if (isBackgroundWorkRefusal(error) || !isAtomCommandOutcomeUnknown(result)) return undefined;
  if (Predicate.isTagged(error, "EnvironmentRpcUnavailableError")) return "timeout";
  return shouldRetryThreadOutboxDelivery(error) ? "interrupted" : "unconfirmed";
}

export function threadOutboxRetryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.max(0, attempt - 1), 16_000);
}

export function shouldRetryThreadOutboxDelivery(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    switch (error._tag) {
      case "OrchestrationV2DispatchCommandError":
      case "OrchestrationDispatchCommandError":
      case "EnvironmentAuthorizationError":
        return false;
      case "ConnectionTransientError":
      case "RpcClientError":
      case "EnvironmentRpcUnavailableError":
      case "EnvironmentNotRegisteredError":
        return true;
      // A shared upload's failure decides by what made the upload fail.
      case "AttachmentUploadError":
        return "cause" in error && shouldRetryThreadOutboxDelivery(error.cause);
    }
  }
  const message =
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : typeof error === "string"
        ? error
        : null;
  return isTransportConnectionErrorMessage(message);
}

export function canQueueVoiceMessage(draft: {
  readonly text: string;
  readonly attachments: ReadonlyArray<{ readonly type: string }>;
  readonly contextCount: number;
}): boolean {
  return (
    draft.text.trim() === "" &&
    draft.contextCount === 0 &&
    draft.attachments.length <= PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
    draft.attachments.every((attachment) => attachment.type === "image")
  );
}

// What the relay or another proxy answers when the host behind it is down, and what the host
// answers a request it drops to restart.
const GATEWAY_STATUSES = new Set<unknown>([502, 503, 504]);

/** An unreachable or busy speech destination is worth retrying; any other answer needs the user. */
export function shouldRetryVoiceTranscription(error: unknown): boolean {
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthTimeoutError")) return true;
  if (Predicate.isTagged(error, "VoiceTranscriptionError"))
    return "code" in error && error.code === "disconnected";
  // The environment runs one transcription at a time, and may still be on the copy a lost
  // connection left behind.
  if (Predicate.isTagged(error, "EnvironmentRequestInvalidError"))
    return "reason" in error && error.reason === "speech_busy";
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthUndeclaredStatusError"))
    return "status" in error && GATEWAY_STATUSES.has(error.status);
  const cause =
    typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthFetchError"))
    return HttpClientError.isHttpClientError(cause) && cause.reason._tag === "TransportError";
  // A body cut off partway fails to read; one that arrived whole but malformed fails to parse.
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthInvalidJsonError"))
    return (
      HttpClientError.isHttpClientError(cause) &&
      cause.reason._tag === "DecodeError" &&
      !(cause.reason.cause instanceof SyntaxError)
    );
  return shouldRetryThreadOutboxDelivery(error);
}

export type ThreadOutboxDeliveryAction = "wait" | "remove" | "send";

export function resolveThreadOutboxDeliveryAction(input: {
  readonly isCreation: boolean;
  readonly threadExists: boolean;
  readonly shellStatus: EnvironmentShellStatus;
  readonly environmentConnected: boolean;
  /** The thread's creation was delivered but its shell has not arrived yet. */
  readonly awaitingCreatedThread: boolean;
  /**
   * Set when the shell can leave idle subagent children out: absence alone is not deletion there,
   * only a settled family read without the row is.
   */
  readonly familyRead?: ThreadFamilyRead;
}): ThreadOutboxDeliveryAction {
  if (input.isCreation) {
    // A pending task creates its thread on delivery. If the thread already
    // exists the creation command went through and only cleanup remains.
    if (input.threadExists) {
      return "remove";
    }
    // Wait for the shell to be live before sending: until the thread list has
    // synchronized, a previously delivered creation whose cleanup failed would
    // look missing and get re-issued, duplicating the thread.
    return input.environmentConnected && input.shellStatus === "live" ? "send" : "wait";
  }
  // A follow-up queued behind its thread's creation becomes the head as soon
  // as the creation leaves the queue, which can be before the shell lands.
  if (!input.threadExists) {
    return input.shellStatus === "live" &&
      !input.awaitingCreatedThread &&
      (input.familyRead === undefined || input.familyRead === "settled")
      ? "remove"
      : "wait";
  }
  return input.environmentConnected ? "send" : "wait";
}

export type ThreadOutboxDispatchStep =
  | { readonly step: "wait" }
  | { readonly step: "remove" }
  | { readonly step: "retry" }
  | { readonly step: "restore"; readonly reason: string }
  | { readonly step: "send" };

/**
 * Wait for provider and file capabilities before sending. Cleanup does not
 * need config: a creation whose thread exists, or a message whose thread is
 * gone, can still be removed while config loads.
 */
export function resolveThreadOutboxDispatchStep(input: {
  readonly deliveryAction: ThreadOutboxDeliveryAction;
  readonly fileAttachments: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number }>;
  /** Null while the environment's server config has not synced yet. */
  readonly serverConfig: {
    readonly maxFileUploadBytes: number | undefined;
    readonly directRoute?: boolean;
  } | null;
  readonly resolve?: M;
}): ThreadOutboxDispatchStep {
  const resolve = input.resolve ?? mSource;
  if (input.deliveryAction !== "send") {
    return { step: input.deliveryAction };
  }
  if (input.serverConfig === null) {
    return { step: "retry" };
  }
  if (input.fileAttachments.length === 0) {
    return { step: "send" };
  }
  const maxBytes = input.serverConfig.maxFileUploadBytes;
  if (maxBytes === undefined) {
    return {
      step: "restore",
      reason: resolve(msg("This server does not support file attachments.")),
    };
  }
  const effectiveMaxBytes = directFileAttachmentUploadBytes(
    maxBytes,
    input.serverConfig.directRoute === true,
  );
  const oversized = input.fileAttachments.find(
    (attachment) => attachment.sizeBytes > effectiveMaxBytes,
  );
  return oversized
    ? {
        step: "restore",
        reason: fileAttachmentTooLargeMessage(oversized.name, effectiveMaxBytes, resolve),
      }
    : { step: "send" };
}

export type ThreadOutboxCommandStage = "settings-sync" | "branch-resolution" | "start-turn";
export type ThreadOutboxFailureAction = "retry" | "restore";

export function resolveThreadOutboxFailureAction(input: {
  readonly stage: ThreadOutboxCommandStage;
  readonly error: unknown;
  readonly interrupted: boolean;
}): ThreadOutboxFailureAction {
  // A rejected command ID is answered from its stored receipt, so only transport failures can heal.
  return input.interrupted || shouldRetryThreadOutboxDelivery(input.error) ? "retry" : "restore";
}
