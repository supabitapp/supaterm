import { expect, it } from "@effect/vitest";
import {
  EnvironmentAuthInvalidError,
  EnvironmentInternalError,
  EnvironmentScopeRequiredError,
} from "@supaterm/contracts/environmentHttp";
import type { RelayTunnelFailure } from "@supaterm/shared/relay/protocol";

import { presentConnectionState } from "./presentation.ts";
import { connectionDiagnosisText, presentConnectionDiagnosis } from "./diagnosis.ts";
import { credentialMissingError, mapRemoteEnvironmentError } from "./errors.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
  type ConnectionAttemptError,
  type SupervisorConnectionState,
} from "./model.ts";
import {
  RemoteEnvironmentAuthTimeoutError,
  RemoteEnvironmentAuthUndeclaredStatusError,
} from "../rpc/http.ts";

const backoff = (lastFailure: ConnectionAttemptError): SupervisorConnectionState => ({
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "backoff",
  attempt: 3,
  lastFailure,
  retryAt: Date.UTC(2026, 9, 19, 12, 0, 30),
});

const relayFailure = (failure: RelayTunnelFailure) =>
  mapRemoteEnvironmentError(
    new RemoteEnvironmentAuthUndeclaredStatusError({
      requestUrl: "https://relay.example.test",
      status: 503,
      relayFailure: failure,
    }),
    "relay",
  );
const diagnose = (state: SupervisorConnectionState, via: "relay" | "direct" = "relay") =>
  presentConnectionDiagnosis({ hostLabel: "Mac mini", state, via });

it("locates an offline host beyond the reachable relay", () => {
  const state = backoff(relayFailure("host-offline"));
  const diagnosis = diagnose(state);
  expect(diagnosis?.retryAttempt).toBe(3);
  expect(diagnose({ ...state, phase: "connecting", attempt: 4, retryAt: null })?.retryAttempt).toBe(
    4,
  );
  expect(diagnose({ ...state, phase: "offline", retryAt: null })?.retryAttempt).toBeNull();
  expect(diagnosis).toMatchObject({ headline: "Mac mini is offline", isError: false });
  expect(diagnosis?.hops.map(({ hop, result }) => `${hop}:${result}`)).toEqual([
    "device:ok",
    "relay:ok",
    "tunnel:offline",
    "server:unchecked",
  ]);
  expect(diagnosis?.steps.join(" ")).toContain("Mac mini is awake");
});

it("reports an unreachable relay at the relay", () => {
  const diagnosis = diagnose(backoff(relayFailure("relay-unreachable")), "direct");
  expect(diagnosis).toMatchObject({
    headline: "This device can't reach the relay",
    isError: false,
  });
  expect(diagnosis?.hops[1]).toMatchObject({ hop: "relay", result: "unreachable" });
  expect(diagnosis?.hops[2]?.result).toBe("unchecked");
});

it("does not claim that the relay answered a request that timed out", () => {
  const failure = mapRemoteEnvironmentError(
    new RemoteEnvironmentAuthTimeoutError({
      requestUrl: "https://relay.example.test",
      timeoutMs: 15000,
    }),
    "relay",
  );
  const diagnosis = diagnose(backoff(failure), "direct");
  expect(diagnosis?.headline).toBe("The relay connection to Mac mini was interrupted");
  expect(diagnosis?.hops[1]).toMatchObject({ hop: "relay", result: "unchecked" });
  expect(diagnosis?.hops[2]).toMatchObject({ hop: "tunnel", result: "unreachable" });
  expect(diagnosis?.facts).toContainEqual(["Route", "Relay"]);
});

it("does not describe an unexpected server response as an unreachable host", () => {
  const failure = mapRemoteEnvironmentError(
    new RemoteEnvironmentAuthUndeclaredStatusError({
      requestUrl: "https://host.example.test",
      status: 502,
    }),
    "direct",
  );
  const diagnosis = diagnose(backoff(failure), "direct");
  expect(diagnosis?.hops.at(-1)).toMatchObject({ hop: "server", result: "failed" });
  expect(diagnosis?.headline).not.toContain("did not answer");
});

it("locates a host authentication rejection after the working relay path", () => {
  const failure = mapRemoteEnvironmentError(
    new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "invalid_credential",
      traceId: "trace-1",
    }),
    "relay",
  );
  const diagnosis = diagnose({
    ...backoff(failure),
    phase: "blocked",
    network: "offline",
    retryAt: null,
  });
  expect(diagnosis).toMatchObject({
    headline: "Supaterm on Mac mini did not accept this device",
    isError: true,
  });
  expect(diagnosis?.hops.map((hop) => hop.result)).toEqual(["ok", "ok", "ok", "failed"]);
  expect(diagnosis?.facts).toContainEqual(["Trace ID", "trace-1"]);
});

it("says the host returned an error when it answered with an internal error", () => {
  const failure = mapRemoteEnvironmentError(
    new EnvironmentInternalError({
      code: "internal_error",
      reason: "internal_error",
      traceId: "trace-500",
    }),
    "direct",
  );
  const state = backoff(failure);
  expect(presentConnectionState(state)).toMatchObject({
    phase: "reconnecting",
    isError: true,
    traceId: "trace-500",
  });
  const diagnosis = diagnose(state, "direct");
  expect(diagnosis).toMatchObject({
    headline: "Supaterm on Mac mini returned an error",
    isError: true,
  });
  expect(diagnosis?.facts).toContainEqual(["HTTP status", "500"]);
  expect(diagnose({ ...state, network: "offline" })?.isError).toBe(false);
});

it("locates missing saved credentials on this device", () => {
  const diagnosis = diagnose(backoff(credentialMissingError("connection-1")), "direct");
  expect(diagnosis?.hops[0]).toMatchObject({ hop: "device", result: "failed" });
});

it("reports this device offline before an earlier host failure", () => {
  const state = { ...backoff(relayFailure("host-offline")), network: "offline" as const };
  expect(diagnose(state)).toMatchObject({ headline: "This device is offline", isError: false });
  expect(diagnose(state)?.hops[0]).toMatchObject({ hop: "device", result: "offline" });
});

it("directs protocol incompatibility to a host update", () => {
  const diagnosis = diagnose(
    backoff(
      new ConnectionBlockedError({
        reason: "unsupported",
        detail: "Update required",
        serverUpdateRequired: true,
      }),
    ),
    "direct",
  );
  expect(diagnosis?.headline).toBe("Mac mini runs an older Supaterm");
  expect(diagnosis?.steps).toEqual(["Update Supaterm on Mac mini."]);
});

it("has nothing to say before a failure", () => {
  expect(diagnose(AVAILABLE_CONNECTION_STATE)).toBeNull();
});

it("includes every hop and fact in copied diagnostics", () => {
  const diagnosis = diagnose(backoff(relayFailure("host-offline")));
  if (diagnosis === null) throw new Error("Expected a diagnosis");
  const text = connectionDiagnosisText("Mac mini", diagnosis);
  expect(text).toContain("Mac mini connection: offline");
  expect(text).toContain("Supaterm on Mac mini: not checked");
  expect(text).toContain("Cause: host-offline");
  expect(text).toContain("Attempts: 3");
});

it.each([
  {
    error: new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "session_expired",
      traceId: "trace-1",
    }),
    headline: "This device's session on Mac mini expired",
  },
  {
    error: new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "session_revoked",
      traceId: "trace-1",
    }),
    headline: "This device's access to Mac mini was revoked",
  },
  {
    error: new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "missing_credential",
      traceId: "trace-1",
    }),
    headline: "Supaterm on Mac mini did not receive this device's sign-in",
  },
  {
    error: new EnvironmentScopeRequiredError({
      code: "insufficient_scope",
      requiredScope: "orchestration:read",
      traceId: "trace-1",
    }),
    headline: "This device does not have permission to access Mac mini",
  },
])("names why the host refused this device: $headline", ({ error, headline }) => {
  const diagnosis = diagnose(backoff(mapRemoteEnvironmentError(error, "direct")), "direct");
  expect(diagnosis).toMatchObject({ headline, isError: true });
  expect(diagnosis?.hops.at(-1)).toMatchObject({ hop: "server", result: "failed" });
  expect(diagnosis?.steps.join(" ")).not.toContain("Make sure Supaterm is running");
});
