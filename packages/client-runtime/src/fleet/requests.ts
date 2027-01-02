import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ClientConnectionMethod } from "@supaterm/contracts/baseSchemas";
import {
  type FleetChallenge,
  type FleetComputerSubject,
  FleetError,
  type FleetErrorReason,
  type FleetId,
  isFleetError,
} from "@supaterm/contracts/fleet";
import { fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import * as Effect from "effect/Effect";
import { msg } from "gt-i18n";

import {
  ConnectionBlockedError,
  type ConnectionAttemptError,
  type ConnectionBlockedReason,
  ConnectionTransientError,
} from "../connection/model.ts";
import { mapRemoteEnvironmentError } from "../connection/errors.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import { type Marked, translatableDetail } from "../errors/translatable.ts";
import {
  executeEnvironmentHttpRequest,
  makeEnvironmentHttpApiGroupClient,
  type RemoteEnvironmentRequestError,
} from "../rpc/http.ts";

const FLEET_REQUEST_TIMEOUT_MS = 10_000;

type FleetPath = "challenge" | "invitation" | "enroll" | "session" | "sync";

/** One request to a computer's fleet API, which answers a refusal with a `FleetError`. */
export const fleetRequest = Effect.fn("fleet.request")(function* <A, E, R>(
  httpBaseUrl: string,
  path: FleetPath,
  send: (
    client: Effect.Success<ReturnType<typeof makeEnvironmentHttpApiGroupClient<"fleet">>>,
  ) => Effect.Effect<A, E, R>,
) {
  const client = yield* makeEnvironmentHttpApiGroupClient(httpBaseUrl, "fleet");
  const answer = yield* executeEnvironmentHttpRequest(
    environmentEndpointUrl(httpBaseUrl, `/api/fleet/${path}`),
    FLEET_REQUEST_TIMEOUT_MS,
    send(client).pipe(
      Effect.map((value) => ({ value, refused: null })),
      Effect.catchIf(
        (error): error is Extract<E, FleetError> => isFleetError(error),
        (refused) => Effect.succeed({ value: null, refused }),
      ),
    ),
  );
  if (answer.refused !== null) return yield* answer.refused as FleetError;
  return answer.value as A;
});

export const isFleetHostIntact = (input: {
  readonly fleetId: FleetId;
  readonly environmentId: EnvironmentId;
  readonly nonce: string;
  readonly host: NonNullable<FleetChallenge["host"]>;
  readonly subject: FleetComputerSubject;
}) =>
  input.host.enrollmentId === input.subject.enrollmentId &&
  input.subject.environmentId === input.environmentId &&
  verifyFleetBytes(
    input.subject.publicKey,
    fleetProofBytes({
      purpose: "host",
      fleetId: input.fleetId,
      enrollmentId: input.host.enrollmentId,
      audience: input.environmentId,
      challenge: input.nonce,
    }),
    input.host.signature,
  );

const blocked = (reason: ConnectionBlockedReason, ...text: ReadonlyArray<Marked>) =>
  new ConnectionBlockedError({ reason, ...translatableDetail(...text), hop: "server" });

/** The computer answers, but the records that would let this app in have not settled there. */
const pending = (...text: ReadonlyArray<Marked>) =>
  new ConnectionTransientError({
    reason: "remote-unavailable",
    ...translatableDetail(...text),
    hop: "server",
    failureCause: "fleet_pending",
  });

export const fleetHostUnverifiedError = (host: string) =>
  blocked(
    "configuration",
    msg`The computer at this address could not prove it is ${{ host }}. Nothing was sent to it.`,
  );

export const fleetKeyLostError = (host: string) =>
  blocked(
    "authentication",
    msg`This app lost the key it joined your fleet with, so ${{ host }} can't recognize it. Pair this app with the fleet again.`,
  );

export function fleetRefusal(reason: FleetErrorReason, host: string): ConnectionAttemptError {
  switch (reason) {
    case "missing-evidence":
      return pending(msg`${{ host }} has not heard yet that this app joined your fleet.`);
    case "suspended":
      return pending(
        msg`This app's access to ${{ host }} is on hold because of conflicting fleet changes.`,
      );
    case "unapproved":
      return pending(msg`${{ host }} no longer accepts the approval this app joined with.`);
    case "not-in-fleet":
      return pending(msg`${{ host }} can't let your fleet in right now.`);
    case "removed":
      return blocked(
        "authentication",
        msg("This app was removed from your fleet. Pair it again to get back in."),
      );
    case "denied-here":
      return blocked(
        "permission",
        msg`Someone revoked this app's access to ${{ host }}. Allow it again in the fleet settings of ${{ host }}.`,
      );
    case "disabled":
      return blocked("configuration", msg`An administrator turned off fleets on ${{ host }}.`);
    case "invitation-invalid":
      return blocked(
        "configuration",
        msg("This invitation was already used or has expired. Create a new one and try again."),
      );
    case "invitation-other-kind":
      return computerInvitationError();
    case "full":
      return blocked(
        "configuration",
        msg("Your fleet has reached its limit, so it can't take another app."),
      );
    case "other-fleet":
      return blocked("configuration", msg`${{ host }} is in a different fleet now.`);
    case "incompatible":
      return blocked("configuration", msg`Update Supaterm on ${{ host }} to use your fleet.`);
    case "already-in-fleet":
    case "unknown-member":
    case "proof-invalid":
    case "identity-lost":
      return blocked("configuration", msg`${{ host }} could not check this app's fleet key.`);
    case "unreachable":
    case "storage":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(msg`${{ host }} could not check its fleet.`),
        hop: "server",
      });
  }
}

export const computerInvitationError = () =>
  new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(
      msg(
        "This invitation adds a computer to a fleet, not an app. Use it in the fleet settings of the computer you want to add.",
      ),
    ),
  });

export const fleetAttemptError =
  (host: string, method?: ClientConnectionMethod) =>
  (error: FleetError | RemoteEnvironmentRequestError): ConnectionAttemptError =>
    isFleetError(error)
      ? fleetRefusal(error.reason, host)
      : mapRemoteEnvironmentError(error, method);
