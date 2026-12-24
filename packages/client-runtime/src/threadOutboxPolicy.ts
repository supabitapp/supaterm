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

export function threadOutboxRetryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.max(0, attempt - 1), 16_000);
}

export function shouldRetryThreadOutboxDelivery(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    switch (error._tag) {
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

/** Only an unreachable speech destination is worth retrying; anything it answered needs the user. */
export function shouldRetryVoiceTranscription(error: unknown): boolean {
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthTimeoutError")) return true;
  if (Predicate.isTagged(error, "RemoteEnvironmentAuthFetchError")) {
    const cause = "cause" in error ? error.cause : undefined;
    return HttpClientError.isHttpClientError(cause) && cause.reason._tag === "TransportError";
  }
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
