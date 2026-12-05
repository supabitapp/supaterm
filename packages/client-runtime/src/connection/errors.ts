import type { ClientConnectionMethod, EnvironmentId } from "@supaterm/contracts";
import type { RemoteEnvironmentAuthError } from "../authorization/remote.ts";
import type { RelayTunnelFailure } from "@supaterm/shared/relay/protocol";
import {
  ConnectionBlockedError,
  type ConnectionAttemptError,
  ConnectionTransientError,
} from "./model.ts";
import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";

export function profileMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(msg`Connection profile ${{ connectionId }} is unavailable.`),
    hop: "device",
  });
}

export function credentialMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(msg`Connection credential ${{ connectionId }} is unavailable.`),
    hop: "device",
  });
}

/** The host itself answered and refused this device's credential, which pairing again fixes. */
export function isHostCredentialRefusal(error: ConnectionAttemptError): boolean {
  return (
    error._tag === "ConnectionBlockedError" &&
    error.hop === "server" &&
    (error.reason === "authentication" || error.reason === "permission")
  );
}

export function environmentMismatchError(input: {
  readonly expected: EnvironmentId;
  readonly actual: EnvironmentId;
}): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(
      msg`This address now runs a different Supaterm install (${{ actual: input.actual }}, not ${{ expected: input.expected }}). Remove this connection and add it again.`,
    ),
  });
}

export function mapRemoteEnvironmentError(
  error: RemoteEnvironmentAuthError,
  connectionMethod?: ClientConnectionMethod,
): ConnectionAttemptError {
  const unreachableHop = connectionMethod === "relay" ? "tunnel" : "server";
  const via = connectionMethod === "relay" ? "relay" : "direct";
  switch (error._tag) {
    case "EnvironmentAuthInvalidError":
      return new ConnectionBlockedError({
        reason: "authentication",
        ...translatableDetail(msg("The environment credential is invalid.")),
        traceId: error.traceId,
        hop: "server",
        via,
      });
    case "EnvironmentScopeRequiredError":
    case "EnvironmentOperationForbiddenError":
      return new ConnectionBlockedError({
        reason: "permission",
        ...translatableDetail(
          msg("The environment credential does not grant the required access."),
        ),
        traceId: error.traceId,
        hop: "server",
        via,
      });
    case "EnvironmentRequestInvalidError":
      return new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(msg("The environment rejected the authentication request.")),
        traceId: error.traceId,
        hop: "server",
        via,
      });
    case "EnvironmentResourceNotFoundError":
      return new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(msg("The environment endpoint could not be found.")),
        traceId: error.traceId,
        hop: "server",
        via,
      });
    case "RemoteEnvironmentAuthTimeoutError":
      return new ConnectionTransientError({
        reason: "timeout",
        detail: error.message,
        hop: unreachableHop,
        via,
      });
    case "RemoteEnvironmentAuthFetchError":
      return new ConnectionTransientError({
        reason: "network",
        detail: error.message,
        hop: unreachableHop,
        via,
      });
    case "EnvironmentInternalError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(msg("The environment could not authorize the connection.")),
        traceId: error.traceId,
        hop: "server",
        via,
      });
    case "RemoteEnvironmentAuthUndeclaredStatusError":
      if (error.relayFailure !== undefined) return relayTunnelError(error.relayFailure);
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: error.message,
        hop: "server",
        via,
      });
    case "RemoteEnvironmentAuthInvalidJsonError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: error.message,
        hop: "server",
        via,
      });
  }
}

const relayTunnelFailures = {
  "host-offline": {
    reason: "endpoint-unavailable",
    ...translatableDetail(
      msg("The environment is offline. Make sure Supaterm is running on that computer."),
    ),
    hop: "tunnel",
  },
  "relay-busy": {
    reason: "remote-unavailable",
    ...translatableDetail(msg("The relay is busy right now.")),
    hop: "relay",
  },
  "relay-timeout": {
    reason: "timeout",
    ...translatableDetail(msg("The relay did not respond in time.")),
    hop: "relay",
  },
  "relay-unreachable": {
    reason: "network",
    ...translatableDetail(msg("The relay could not be reached.")),
    hop: "relay",
  },
} satisfies Record<RelayTunnelFailure, Pick<ConnectionTransientError, "reason" | "detail" | "hop">>;

function relayTunnelError(failure: RelayTunnelFailure): ConnectionTransientError {
  return new ConnectionTransientError({
    ...relayTunnelFailures[failure],
    via: "relay",
    failureCause: failure,
  });
}
