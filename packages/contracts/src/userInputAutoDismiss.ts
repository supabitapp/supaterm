import * as DateTime from "effect/DateTime";
import type { OrchestrationV2RuntimeRequest } from "./orchestrationV2.ts";

export function questionExpiryFields(
  questionExpiry: NonNullable<OrchestrationV2RuntimeRequest["questionExpiry"]>,
) {
  return questionExpiry === "never"
    ? { questionExpiry, autoDismissPaused: true }
    : { questionExpiry };
}

export function survivesProviderTurn(request: OrchestrationV2RuntimeRequest): boolean {
  return (
    request.responseCapability.type === "message" &&
    (request.questionExpiry !== "turnEnd" || request.autoDismissPaused === true)
  );
}

export function canDismissUserInput(request: OrchestrationV2RuntimeRequest): boolean {
  return (
    request.kind === "user_input" &&
    request.status === "pending" &&
    (request.responseCapability.type === "message" ||
      (request.responseCapability.type === "live" && request.questionExpiry !== undefined))
  );
}

export function canAutoDismissUserInput(request: OrchestrationV2RuntimeRequest): boolean {
  return (
    canDismissUserInput(request) &&
    (request.responseCapability.type === "message"
      ? request.questionExpiry === "turnEnd"
      : typeof request.questionExpiry === "object")
  );
}

export function userInputAutoDismissAt(
  request: OrchestrationV2RuntimeRequest,
): DateTime.Utc | null {
  if (
    !canAutoDismissUserInput(request) ||
    request.autoDismissPaused === true ||
    typeof request.questionExpiry !== "object"
  )
    return null;
  return DateTime.makeUnsafe(request.questionExpiry.atMs);
}
