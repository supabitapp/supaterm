import * as DateTime from "effect/DateTime";

import type {
  ConnectionAttemptError,
  ConnectionFailureCause,
  ConnectionHop,
  SupervisorConnectionState,
} from "./model.ts";
import { isDeviceOffline, presentConnectionState } from "./presentation.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export type ConnectionHopResult = "ok" | "failed" | "unchecked" | "offline" | "unreachable";

export interface ConnectionDiagnosisHop {
  readonly hop: ConnectionHop;
  readonly label: string;
  readonly result: ConnectionHopResult;
  readonly detail: string;
}

export interface ConnectionDiagnosis {
  readonly headline: string;
  readonly isError: boolean;
  readonly retryAttempt: number | null;
  readonly hops: ReadonlyArray<ConnectionDiagnosisHop>;
  readonly steps: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<readonly [label: string, value: string]>;
}

export interface ConnectionDiagnosisInput {
  readonly hostLabel: string;
  readonly state: SupervisorConnectionState;
  readonly via: "relay" | "direct";
  readonly clientVersion?: string | undefined;
  /** From the last connection; the host may have been updated since. */
  readonly serverVersion?: string | null | undefined;
}

interface Located {
  readonly hop: ConnectionHop;
  readonly cause: ConnectionFailureCause | "offline" | "outdated" | null;
}

function locate(input: ConnectionDiagnosisInput): Located | null {
  const failure = input.state.lastFailure;
  if (isDeviceOffline(input.state)) {
    return { hop: "device", cause: "offline" };
  }
  if (failure?._tag === "ConnectionBlockedError" && failure.serverUpdateRequired) {
    return { hop: "server", cause: "outdated" };
  }
  if (failure?.hop !== undefined) {
    return { hop: failure.hop, cause: failure.failureCause ?? null };
  }
  if (failure === null) return null;
  const unreachable =
    failure.reason === "network" || failure.reason === "timeout" || failure.reason === "transport";
  return {
    hop: unreachable && (failure.via ?? input.via) === "relay" ? "tunnel" : "server",
    cause: null,
  };
}

function headline(
  host: string,
  located: Located,
  failure: ConnectionAttemptError | null,
  resolve: M,
): string {
  switch (located.cause) {
    case "offline":
      return resolve(msg("This device is offline"));
    case "outdated":
      return resolve(msg`${{ host }} runs an older Supaterm`);
    case "host-offline":
      return resolve(msg`${{ host }} is offline`);
    case "relay-unreachable":
      return resolve(msg("This device can't reach the relay"));
    case "session_expired":
      return resolve(msg`This device's session on ${{ host }} expired`);
    case "session_revoked":
      return resolve(msg`This device's access to ${{ host }} was revoked`);
    case "missing_credential":
      return resolve(msg`Supaterm on ${{ host }} did not receive this device's sign-in`);
    case "server_error":
      return resolve(msg`Supaterm on ${{ host }} returned an error`);
    case "fleet_pending":
      return resolve(msg`${{ host }} is waiting for a fleet change`);
    case null:
      break;
  }
  switch (located.hop) {
    case "device":
      return resolve(msg("This device could not prepare the connection"));
    case "relay":
      return resolve(msg("This device can't reach the relay"));
    case "tunnel":
      return resolve(msg`The relay connection to ${{ host }} was interrupted`);
    case "server":
      if (failure?.reason === "remote-unavailable") return resolve(msg("Can't connect"));
      if (failure?.reason === "permission") {
        return resolve(msg`This device does not have permission to access ${{ host }}`);
      }
      return failure?.reason === "authentication"
        ? resolve(msg`Supaterm on ${{ host }} did not accept this device`)
        : resolve(msg`Supaterm on ${{ host }} did not answer`);
  }
}

function steps(
  host: string,
  located: Located,
  failure: ConnectionAttemptError | null,
  resolve: M,
): string[] {
  const checkHost = resolve(msg`On ${{ host }}, check Settings → Sharing & access.`);
  switch (located.cause) {
    case "offline":
      return [resolve(msg("Connect this device to the internet. Supaterm reconnects on its own."))];
    case "outdated":
      return [resolve(msg`Update Supaterm on ${{ host }}.`)];
    case "host-offline":
      return [
        resolve(msg`Make sure ${{ host }} is awake, online, and running Supaterm.`),
        checkHost,
      ];
    case "session_expired":
      return [
        resolve(
          msg`This device's session on ${{ host }} expired. Pair it again with a new pairing link from ${{ host }}.`,
        ),
      ];
    case "session_revoked":
      return [
        resolve(
          msg`This device's access to ${{ host }} was revoked. Pair it again with a new pairing link from ${{ host }}.`,
        ),
      ];
    case "missing_credential":
      return [
        resolve(
          msg`Check whether a reverse proxy in front of ${{ host }} is stripping the Authorization header, or pair this device again with a new pairing link from ${{ host }}.`,
        ),
      ];
    case "server_error":
      return [
        resolve(msg`Retry. If it keeps failing, restart Supaterm on ${{ host }}.`),
        resolve(
          msg`If that doesn't help, copy the diagnostics and check Supaterm's log on ${{ host }} for the trace ID.`,
        ),
      ];
    case "fleet_pending":
      return [
        resolve(
          msg`Open Supaterm on ${{ host }} or another computer in your fleet. This app connects once the change arrives.`,
        ),
      ];
    case "relay-unreachable":
      return [resolve(msg("Check this device's internet connection, or try another network."))];
    case null:
      break;
  }
  switch (located.hop) {
    case "device":
      return [
        resolve(msg("Restart Supaterm on this device.")),
        resolve(msg`If it keeps failing, remove ${{ host }} from this device and add it again.`),
      ];
    case "relay":
      return [resolve(msg("Check this device's internet connection, or try another network."))];
    case "tunnel":
      return [
        resolve(msg`Make sure ${{ host }} is awake, online, and running Supaterm.`),
        resolve(
          msg(
            "Check this device's network connection, or try a direct route such as a Tailscale address.",
          ),
        ),
      ];
    case "server":
      return failure?.reason === "authentication" || failure?.reason === "permission"
        ? [checkHost, resolve(msg("Pair this device again or check its access grants."))]
        : [
            resolve(msg`Make sure Supaterm is running on ${{ host }}.`),
            resolve(msg("Retry. If it keeps failing, copy the diagnostics.")),
          ];
  }
}

const HOP_ORDER = {
  relay: ["device", "relay", "tunnel", "server"],
  direct: ["device", "server"],
} as const;

function hopLabel(hop: ConnectionHop, host: string, resolve: M): string {
  switch (hop) {
    case "device":
      return resolve(msg("This device"));
    case "relay":
      return resolve(msg({ context: "connection hop" })`Relay`);
    case "tunnel":
      return resolve(msg`${{ host }} connection`);
    case "server":
      return resolve(msg`Supaterm on ${{ host }}`);
  }
}

const HOP_DETAIL = {
  ok: msg({ context: "a connection step" })`Works`,
  failed: msg({ context: "a connection step" })`Failed`,
  unchecked: msg("Not checked"),
  offline: msg({ context: "connection status" })`Offline`,
  unreachable: msg("Unreachable"),
} as const;

function interruptedHopResult(
  located: Located,
  failure: ConnectionAttemptError | null,
): ConnectionHopResult {
  if (located.cause === "offline" || located.cause === "host-offline") return "offline";
  switch (failure?.reason) {
    case "network":
    case "timeout":
    case "transport":
    case "endpoint-unavailable":
      return "unreachable";
    default:
      return "failed";
  }
}

export function presentConnectionDiagnosis(
  input: ConnectionDiagnosisInput,
  resolve: M = mSource,
): ConnectionDiagnosis | null {
  const located = locate(input);
  if (located === null) return null;
  const host = input.hostLabel;
  const failure = input.state.lastFailure;
  const relayPath =
    located.hop === "relay" || located.hop === "tunnel" || (failure?.via ?? input.via) === "relay";
  const order: ReadonlyArray<ConnectionHop> = HOP_ORDER[relayPath ? "relay" : "direct"];
  const failedIndex = order.indexOf(located.hop);
  const unlocatedRelayFailure = relayPath && located.hop === "tunnel" && located.cause === null;
  const hops = order.map((hop, index): ConnectionDiagnosisHop => {
    const result =
      index === failedIndex
        ? interruptedHopResult(located, failure)
        : index < failedIndex && !(unlocatedRelayFailure && hop === "relay")
          ? "ok"
          : "unchecked";
    return {
      hop,
      label: hopLabel(hop, host, resolve),
      result,
      detail: resolve(HOP_DETAIL[result]),
    };
  });
  const facts: Array<readonly [string, string]> = [];
  const add = (label: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") facts.push([label, String(value)]);
  };
  add("Cause", located.cause ?? failure?.reason);
  add("HTTP status", failure?.httpStatus);
  add("Attempts", input.state.attempt > 0 ? input.state.attempt : null);
  add(
    "Next retry",
    input.state.retryAt === null
      ? null
      : DateTime.formatIso(DateTime.makeUnsafe(input.state.retryAt)),
  );
  add("Route", relayPath ? "Relay" : "Direct");
  add("App version", input.clientVersion);
  add("Last known host version", input.serverVersion);
  add("Error", failure?.detail);
  add("Trace ID", failure?.traceId);
  const connection = presentConnectionState(input.state);
  return {
    headline: headline(host, located, failure, resolve),
    isError: connection.isError === true,
    retryAttempt: connection.phase === "reconnecting" ? input.state.attempt : null,
    hops,
    steps: steps(host, located, failure, resolve),
    facts,
  };
}

const HOP_MARK = {
  ok: "ok",
  failed: "FAILED",
  unchecked: "not checked",
  offline: "offline",
  unreachable: "unreachable",
} as const;

export function connectionDiagnosisText(hostLabel: string, diagnosis: ConnectionDiagnosis): string {
  return [
    `Supaterm connection to ${hostLabel}: ${diagnosis.headline}`,
    "",
    ...diagnosis.hops.map((hop) => `${hop.label}: ${HOP_MARK[hop.result]}`),
    "",
    ...diagnosis.facts.map(([label, value]) => `${label}: ${value}`),
  ].join("\n");
}
