import type { ClientConnectionMethod, EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@supaterm/contracts/environment";
import {
  type FleetAppSubject,
  type FleetComputerSubject,
  type FleetEnrollmentId,
  type FleetExchangeRequest,
  type FleetId,
  FleetPairingId,
  isFleetError,
  type FleetProofPurpose,
} from "@supaterm/contracts/fleet";
import { exchangeFleetItems, fleetPage } from "@supaterm/shared/fleet/exchange";
import { decideFleet, fleetSupportChain } from "@supaterm/shared/fleet/membership";
import { fleetAppSubject, fleetItemId } from "@supaterm/shared/fleet/records";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import { encodeBase64 } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { msg } from "gt-i18n";

import { BearerConnectionCredential } from "../connection/catalog.ts";
import * as ConnectionCredentialStore from "../connection/credentialStore.ts";
import {
  type ConnectionAttemptError,
  ConnectionBlockedError,
  ConnectionTransientError,
} from "../connection/model.ts";
import { fleetConnectionId, isTailnetAddress } from "../connection/routes.ts";
import { translatableDetail } from "../errors/translatable.ts";
import { AppIdentity, type AppIdentityError } from "../platform/appIdentity.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import type { HeldFleet } from "./document.ts";
import { FleetRecords, verifyFleetItems } from "./records.ts";
import {
  computerInvitationError,
  fleetAttemptError,
  fleetHostUnverifiedError,
  fleetKeyLostError,
  fleetRequest,
  isFleetHostIntact,
} from "./requests.ts";

const FALLBACK_APP_LABEL = "Supaterm";
const MAX_LABEL_LENGTH = 128;

/** What a host already answered in one connection attempt, so its other routes do not ask again. */
export class FleetAttempt extends Context.Reference<Map<
  FleetEnrollmentId,
  ConnectionAttemptError
> | null>("@supaterm/client-runtime/fleet/client/FleetAttempt", { defaultValue: () => null }) {}

/** Why pairing with a fleet's invitation reached only the computer that made it. */
export type FleetFallbackReason = "app-key-unavailable" | "computer-too-old";

export type FleetInvitationUse =
  | { readonly _tag: "Ordinary"; readonly fallback?: FleetFallbackReason }
  | { readonly _tag: "Fleet"; readonly fleetId: FleetId };

/** The host a pairing reached. */
export interface FleetPairingHost {
  readonly httpBaseUrl: string;
  readonly descriptor: ExecutionEnvironmentDescriptor;
}

export interface FleetEnrollment {
  readonly fleetId: FleetId;
  readonly host: FleetComputerSubject;
  readonly pairedInClear: boolean;
  readonly token: string | undefined;
}

interface FleetComputerAddress {
  readonly environmentId: EnvironmentId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly label: string;
  /** The saved address, which decides whether a secret may travel there. */
  readonly address: string;
  /** Where requests for it go, through a relay tunnel if it has one. */
  readonly httpBaseUrl: string;
  readonly method?: ClientConnectionMethod;
}

export class FleetClient extends Context.Service<
  FleetClient,
  {
    /**
     * A session on a fleet computer, made with this app's own key. `rejected` is the saved token
     * the host just refused. Another route may have replaced it, and then that one is used.
     */
    readonly session: (
      input: FleetComputerAddress & { readonly rejected?: string | undefined },
    ) => Effect.Effect<string, ConnectionAttemptError>;
    /** Whether an invitation is for a fleet. Limited links and older hosts stay as they were. */
    readonly readInvitation: (
      host: FleetPairingHost,
      invitation: {
        readonly credential: string;
        readonly fleetId?: FleetId | undefined;
        /** A typed code cannot say what it is for, so its host is asked. */
        readonly typed: boolean;
      },
    ) => Effect.Effect<FleetInvitationUse, ConnectionAttemptError>;
    /** Null when this app has no place to keep a key. Nothing was sent then. */
    readonly enroll: (
      host: FleetPairingHost,
      invitation: { readonly credential: string; readonly fleetId: FleetId },
    ) => Effect.Effect<FleetEnrollment | null, ConnectionAttemptError>;
    /** Exchanges records without a session, for an app whose own access is on hold. */
    readonly catchUp: (
      fleetId: FleetId,
      computer: FleetComputerAddress,
    ) => Effect.Effect<void, ConnectionAttemptError>;
  }
>()("@supaterm/client-runtime/fleet/client/FleetClient") {}

const travelsInClear = (address: string) => {
  const url = new URL(address);
  return (
    url.protocol === "http:" &&
    !isLocalLoopbackHost(url.hostname) &&
    !isTailnetAddress(url.hostname)
  );
};

/** The records that show who let this app in, nearest first so a cut page keeps the ones it needs. */
const appEvidence = (fleet: HeldFleet) => {
  const { enrollmentId } = fleet.app;
  const support =
    fleet.members.get(enrollmentId)?.support ??
    [...fleet.facts.values()].find(
      ({ body }) => body.type !== "removal" && body.subject.enrollmentId === enrollmentId,
    )?.id;
  if (support === undefined) return [];
  const approvals = [...fleetSupportChain(fleet.facts, support)].reverse();
  // A computer that first meets this app here learns its name from its profile.
  const profile = fleet.profiles.get(enrollmentId);
  return fleetPage(
    [...approvals, ...(profile === undefined ? [] : [profile])].map(({ item }) => item),
  );
};

const isBearerCredential = Schema.is(BearerConnectionCredential);

const make = Effect.gen(function* () {
  const identity = yield* AppIdentity;
  const records = yield* FleetRecords;
  const random = yield* SecureRandom.SecureRandom;
  const httpClient = yield* HttpClient.HttpClient;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const exchanging = new Map<FleetEnrollmentId, Semaphore.Semaphore>();
  const turnFor = (enrollmentId: FleetEnrollmentId) => {
    const turn = exchanging.get(enrollmentId) ?? Semaphore.makeUnsafe(1);
    exchanging.set(enrollmentId, turn);
    return turn;
  };
  const overHttp = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    );

  const challenge = Effect.fn("FleetClient.challenge")(function* (
    httpBaseUrl: string,
    fleetId: FleetId,
  ) {
    const nonce = encodeBase64(yield* random.randomBytes(24));
    const answer = yield* fleetRequest(httpBaseUrl, "challenge", (client) =>
      client.challenge({ payload: { fleetId, nonce } }),
    );
    return { ...answer, nonce };
  });

  const prove = (
    purpose: FleetProofPurpose,
    fleetId: FleetId,
    app: FleetAppSubject,
    audience: EnvironmentId,
    challenge: string,
  ) =>
    Effect.map(
      identity.prove({ purpose, fleetId, enrollmentId: app.enrollmentId, audience, challenge }),
      (signature) => ({ fleetId, enrollmentId: app.enrollmentId, challenge, signature }),
    );

  const keyError = (host: string) => (error: AppIdentityError) =>
    error.reason === "failed"
      ? new ConnectionTransientError({
          reason: "endpoint-unavailable",
          ...translatableDetail(msg("This app's fleet key could not be read.")),
          hop: "device",
        })
      : fleetKeyLostError(host);

  /** The fleet this computer is an active member of, and a challenge it signed as that computer. */
  const meet = Effect.fn("FleetClient.meet")(function* (computer: FleetComputerAddress) {
    const { enrollmentId, environmentId, label } = computer;
    const fleet = [...(yield* records.ready).values()].find(({ members }) =>
      members.has(enrollmentId),
    );
    const member = fleet?.members.get(enrollmentId);
    if (
      fleet === undefined ||
      member?.status !== "active" ||
      member.subject.kind !== "computer" ||
      member.subject.environmentId !== environmentId
    ) {
      return yield* new ConnectionBlockedError({
        reason: "authentication",
        ...translatableDetail(
          msg`This app has no fleet record of ${{ host: label }}. Pair it again to reconnect.`,
        ),
        hop: "device",
      });
    }
    if (!fleet.pairedInClear && travelsInClear(computer.address)) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(
          msg`This app joined your fleet over an encrypted connection, so it does not sign in to ${{ host: label }} over plain HTTP.`,
        ),
        hop: "device",
      });
    }
    const met = yield* challenge(computer.httpBaseUrl, fleet.fleetId).pipe(
      Effect.mapError(fleetAttemptError(label, computer.method)),
    );
    if (
      met.host === null ||
      !isFleetHostIntact({
        fleetId: fleet.fleetId,
        environmentId,
        nonce: met.nonce,
        host: met.host,
        subject: member.subject,
      })
    ) {
      return yield* fleetHostUnverifiedError(label);
    }
    return { fleet, challenge: met.challenge };
  });

  const catchUp = Effect.fn("FleetClient.catchUp")(function* (
    fleetId: FleetId,
    computer: FleetComputerAddress,
  ) {
    const met = yield* meet(computer);
    let next = met.challenge;
    const send = Effect.fnUntraced(function* (exchange: FleetExchangeRequest) {
      const proof = yield* prove("sync", fleetId, met.fleet.app, computer.environmentId, next).pipe(
        Effect.mapError(keyError(computer.label)),
      );
      const answer = yield* fleetRequest(computer.httpBaseUrl, "sync", (client) =>
        client.sync({ payload: { proof, exchange } }),
      ).pipe(Effect.mapError(fleetAttemptError(computer.label, computer.method)));
      next = answer.challenge;
      return answer.exchange;
    });
    yield* exchangeFleetItems({
      fleetId,
      cursor: met.fleet.cursors[computer.enrollmentId] ?? null,
      local: Effect.map(
        SubscriptionRef.get(records.fleets),
        (fleets) => fleets.get(fleetId) ?? met.fleet,
      ),
      send,
      receive: (items) =>
        records.receive(fleetId, items).pipe(Effect.mapError(keyError(computer.label))),
      idOf: fleetItemId,
    });
  }, overHttp);

  const session = Effect.fn("FleetClient.session")(function* (
    input: FleetComputerAddress & { readonly rejected?: string | undefined },
  ) {
    const connectionId = fleetConnectionId(input.enrollmentId);
    return yield* turnFor(input.enrollmentId).withPermits(1)(
      Effect.gen(function* () {
        const saved = Option.getOrUndefined(yield* credentials.get(connectionId));
        if (isBearerCredential(saved) && saved.token !== input.rejected) return saved.token;
        const attempt = yield* FleetAttempt;
        const answered = attempt?.get(input.enrollmentId);
        if (answered !== undefined) return yield* answered;
        const { fleet, challenge } = yield* meet(input);
        const proof = yield* prove(
          "session",
          fleet.fleetId,
          fleet.app,
          input.environmentId,
          challenge,
        ).pipe(Effect.mapError(keyError(input.label)));
        const { accessToken } = yield* fleetRequest(input.httpBaseUrl, "session", (client) =>
          client.session({
            payload: { proof, evidence: appEvidence(fleet), client: presentation.metadata },
          }),
        ).pipe(
          // A removal closes the socket before its final update. Ask for the signed records
          // while this computer is still reachable and let them decide what to hide.
          Effect.tapError((error) =>
            isFleetError(error) && (error.reason === "removed" || error.reason === "suspended")
              ? catchUp(fleet.fleetId, input).pipe(Effect.ignore())
              : Effect.void,
          ),
          Effect.mapError(fleetAttemptError(input.label, input.method)),
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (error.hop === "server") attempt?.set(input.enrollmentId, error);
            }),
          ),
        );
        yield* credentials.put(
          connectionId,
          new BearerConnectionCredential({ token: accessToken }),
        );
        return accessToken;
      }),
    );
  }, overHttp);

  const invitationKey = (host: FleetPairingHost, credential: string): string =>
    fleetItemId({ body: JSON.stringify([host.descriptor.environmentId, credential]) });

  const readInvitation: FleetClient["Service"]["readInvitation"] = Effect.fn(
    "FleetClient.readInvitation",
  )(function* (
    host,
    { credential, fleetId, typed },
  ): Effect.fn.Return<FleetInvitationUse, ConnectionAttemptError, HttpClient.HttpClient> {
    if (host.descriptor.capabilities.fleetApps !== true) {
      return fleetId === undefined
        ? { _tag: "Ordinary" }
        : { _tag: "Ordinary", fallback: "computer-too-old" };
    }
    if (fleetId !== undefined) return { _tag: "Fleet", fleetId };
    if (!typed) return { _tag: "Ordinary" };
    const attempted = yield* records
      .attemptedFleet(invitationKey(host, credential))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (attempted !== undefined) return { _tag: "Fleet", fleetId: attempted };
    const preview = yield* fleetRequest(host.httpBaseUrl, "invitation", (client) =>
      client.invitation({ payload: { credential } }),
    ).pipe(
      // Every other code is an ordinary one, which its host refuses to preview.
      Effect.catchTags({
        FleetError: () => Effect.succeed(null),
        RemoteEnvironmentAuthUndeclaredStatusError: () => Effect.succeed(null),
      }),
      Effect.mapError(fleetAttemptError(host.descriptor.label)),
    );
    if (preview === null) return { _tag: "Ordinary" };
    if (preview.kind !== "app") return yield* computerInvitationError();
    return { _tag: "Fleet", fleetId: preview.fleetId };
  }, overHttp);

  const startPairing = Effect.fn("FleetClient.startPairing")(
    function* (invitation: string, fleetId: FleetId) {
      const publicKey = yield* identity.getOrCreate;
      const candidate = FleetPairingId.make(encodeBase64(yield* random.randomBytes(24)));
      const pairingId = yield* records.pairingId(invitation, fleetId, candidate);
      return fleetAppSubject({ publicKey, pairingId });
    },
    Effect.catch((error) =>
      Effect.logWarning("This app cannot keep a fleet key. Pairing with one computer.", {
        error,
      }).pipe(Effect.as(null)),
    ),
  );

  const appOs = () => {
    const os = presentation.metadata.os?.toLowerCase();
    if (os === undefined) return undefined;
    if (os.startsWith("mac")) return "darwin" as const;
    return os === "windows" || os === "linux" ? os : undefined;
  };

  const enroll: FleetClient["Service"]["enroll"] = Effect.fn("FleetClient.enroll")(function* (
    host,
    { credential, fleetId },
  ) {
    const { environmentId, label } = host.descriptor;
    const invitation = invitationKey(host, credential);
    const app = yield* startPairing(invitation, fleetId);
    if (app === null) return null;
    const held = (yield* records.ready).get(fleetId);
    const met = yield* challenge(host.httpBaseUrl, fleetId).pipe(
      Effect.mapError(fleetAttemptError(label)),
    );
    if (met.host === null) return yield* fleetHostUnverifiedError(label);
    const verifies = (subject: FleetComputerSubject) =>
      isFleetHostIntact({
        fleetId,
        environmentId,
        nonce: met.nonce,
        host: met.host!,
        subject,
      });
    // A computer that joined after this app last synced is checked against the answer instead.
    const known = held?.members.get(met.host.enrollmentId);
    if (
      known !== undefined &&
      (known.subject.kind !== "computer" ||
        known.status === "removed" ||
        known.status === "departed" ||
        !verifies(known.subject))
    ) {
      return yield* fleetHostUnverifiedError(label);
    }
    const os = appOs();
    const [profile, proof] = yield* Effect.all([
      identity.signProfile({
        version: 1,
        type: "profile",
        fleetId,
        enrollmentId: app.enrollmentId,
        revision: 1,
        label: (presentation.metadata.label ?? FALLBACK_APP_LABEL)
          .slice(0, MAX_LABEL_LENGTH)
          .trim(),
        ...(os === undefined ? {} : { os }),
        addresses: [],
      }),
      prove("join", fleetId, app, environmentId, met.challenge),
    ]).pipe(Effect.mapError(keyError(label)));
    const result = yield* fleetRequest(host.httpBaseUrl, "enroll", (client) =>
      client.enroll({
        payload: { credential, subject: app, proof, profile, client: presentation.metadata },
      }),
    ).pipe(Effect.mapError(fleetAttemptError(label)));

    const facts = held?.facts ?? new Map();
    const verified = yield* verifyFleetItems(fleetId, facts, result.exchange.items);
    const members = decideFleet(fleetId, [...facts.values(), ...verified.records]);
    const inviter = members.get(met.host.enrollmentId);
    if (
      result.fleetId !== fleetId ||
      members.get(app.enrollmentId)?.status !== "active" ||
      inviter?.status !== "active" ||
      inviter.subject.kind !== "computer" ||
      !verifies(inviter.subject)
    ) {
      return yield* fleetHostUnverifiedError(label);
    }
    const pairedInClear = travelsInClear(host.httpBaseUrl);
    yield* records
      .join({
        fleetId,
        app,
        pairedInClear,
        items: [
          ...verified.records,
          ...verified.profiles,
          { id: fleetItemId(profile), item: profile },
        ],
        invitation,
        environmentId,
      })
      .pipe(
        Effect.mapError(
          () =>
            new ConnectionTransientError({
              reason: "endpoint-unavailable",
              ...translatableDetail(
                msg("This app could not save your fleet. Use the same invitation to try again."),
              ),
              hop: "device",
            }),
        ),
      );
    return { fleetId, host: inviter.subject, pairedInClear, token: result.session?.accessToken };
  }, overHttp);

  return FleetClient.of({ session, readInvitation, enroll, catchUp });
});

export const layer = Layer.effect(FleetClient, make);
