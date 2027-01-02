import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import {
  FleetError,
  isFleetError,
  type FleetEnrollmentId,
  type FleetId,
  type FleetProof,
  type FleetProofPurpose,
} from "@supaterm/contracts/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import { isLocalLoopbackHost, isTailnetHost } from "@supaterm/shared/hostClassification";
import { isRelayAddress, relayAddressOf } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as RelayCompanion from "../relay/RelayCompanion.ts";
import type { FleetSigner } from "./FleetIdentity.ts";
import type { FleetView } from "./FleetMembership.ts";

const FleetHttpApi = HttpApi.make(EnvironmentHttpApi.identifier)
  .add(EnvironmentHttpApi.groups.metadata)
  .add(EnvironmentHttpApi.groups.fleet)
  .annotateMerge(EnvironmentHttpApi.annotations);

export type FleetHttpClient = HttpApiClient.ForApi<typeof FleetHttpApi>;

/** A computer that answered as the one expected, until the scope closes. */
export interface FleetHost {
  readonly client: FleetHttpClient;
  readonly environmentId: EnvironmentId;
  /** The address it answered at, before any tunnel. */
  readonly address: string;
}

// A relay or tailnet route to a machine that is waking up is slow.
const ANSWER_TIMEOUT = Duration.seconds(10);
const REQUEST_TIMEOUT = Duration.seconds(20);

/** Requests from this computer to others in its fleet, over the routes peer links already use. */
export class FleetTransport extends Context.Service<
  FleetTransport,
  {
    /** The first of `addresses` that answers as `expected`, or as anyone when that is unknown. */
    readonly reach: (input: {
      readonly addresses: ReadonlyArray<string>;
      readonly irohRelayUrls?: IrohRelayUrls | undefined;
      readonly expected?: EnvironmentId | undefined;
      readonly name: string;
    }) => Effect.Effect<FleetHost, FleetError, Scope.Scope>;
    /**
     * A proof for one request to `host`. With `view`, the host first proves it is the member it
     * answers as, since an address is only a hint.
     */
    readonly prove: (input: {
      readonly host: FleetHost;
      readonly purpose: FleetProofPurpose;
      readonly fleetId: FleetId;
      readonly enrollmentId: FleetEnrollmentId;
      readonly signer: FleetSigner;
      readonly view?: FleetView;
    }) => Effect.Effect<FleetProof, FleetError>;
    /** The next proof of an exchange, over the challenge its last answer carried. */
    readonly continueProof: (input: {
      readonly proof: FleetProof;
      readonly purpose: FleetProofPurpose;
      readonly challenge: string;
      readonly audience: EnvironmentId;
      readonly signer: FleetSigner;
    }) => FleetProof;
  }
>()("supaterm/fleet/FleetTransport") {}

const unreachable = (message: string) => new FleetError({ reason: "unreachable", message });

/** A refusal passes through. Anything else means the other computer could not be asked. */
export const askFleetHost = <A, E, R>(name: string, request: Effect.Effect<A, E, R>) =>
  request.pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.mapError((cause) =>
      isFleetError(cause) ? cause : unreachable(`${name} stopped answering.`),
    ),
  );

const signProof = ({
  signer,
  ...input
}: Parameters<typeof fleetProofBytes>[0] & { readonly signer: FleetSigner }): FleetProof => ({
  fleetId: input.fleetId,
  enrollmentId: input.enrollmentId,
  challenge: input.challenge,
  signature: signer.sign(fleetProofBytes(input)),
});

/** Where credentials may go: an encrypted address, or plain HTTP that never leaves encryption. */
const safeAddress = (address: string) => {
  const relay = relayAddressOf(address);
  if (relay !== null) return relay;
  const url = URL.parse(address);
  if (url === null) return undefined;
  return url.protocol === "https:" ||
    (url.protocol === "http:" && (isLocalLoopbackHost(url.hostname) || isTailnetHost(url.hostname)))
    ? url.origin
    : undefined;
};

const make = Effect.gen(function* () {
  const relay = yield* RelayCompanion.RelayCompanion;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const random = yield* SecureRandom.SecureRandom;
  // A redirect could forward an invitation or a proof anywhere.
  const httpClient = HttpClient.transform(yield* HttpClient.HttpClient, (response) =>
    Effect.provideService(response, FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
  const relayAllowed = ManagedLimits.allowsRelay(managedPolicy);

  const reach: FleetTransport["Service"]["reach"] = Effect.fn("FleetTransport.reach")(function* ({
    addresses,
    irohRelayUrls,
    expected,
    name,
  }) {
    const candidates = [
      ...new Set(addresses.flatMap((address) => safeAddress(address) ?? [])),
    ].filter((address) => relayAllowed || !isRelayAddress(address));
    if (candidates.length === 0) {
      return yield* unreachable(
        `${name} has no address this computer can use. Turn on Encrypted Relay there, or use its HTTPS or Tailscale address.`,
      );
    }
    const tunnels = yield* relay.session;
    const answer = Effect.fnUntraced(function* (address: string) {
      const baseUrl = isRelayAddress(address)
        ? yield* tunnels.open(address, irohRelayUrls && { iroh: { relayUrls: irohRelayUrls } })
        : address;
      const client = yield* HttpApiClient.make(FleetHttpApi, { baseUrl }).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
      );
      const descriptor = yield* client.metadata.descriptor();
      if (expected !== undefined && descriptor.environmentId !== expected) {
        return yield* unreachable(`${address} answered as another computer.`);
      }
      return { client, descriptor, address };
    });
    const { client, descriptor, address } = yield* Effect.raceAll(candidates.map(answer)).pipe(
      Effect.timeout(ANSWER_TIMEOUT),
      Effect.mapError(() => unreachable(`${name} did not answer.`)),
    );
    if (descriptor.capabilities.fleetComputers !== true) {
      return yield* new FleetError({
        reason: "incompatible",
        message: `${descriptor.label} runs a Supaterm version without fleets. Update it, then try again.`,
      });
    }
    return { client, environmentId: descriptor.environmentId, address };
  });

  const prove: FleetTransport["Service"]["prove"] = Effect.fn("FleetTransport.prove")(function* ({
    host,
    purpose,
    fleetId,
    enrollmentId,
    signer,
    view,
  }) {
    const nonce = Base64Url.encode(yield* random.randomBytes(24).pipe(Effect.orDie));
    const { challenge, host: answer } = yield* askFleetHost(
      "The other computer",
      host.client.fleet.challenge({ payload: { fleetId, nonce } }),
    );
    if (view !== undefined) {
      const member = answer === null ? undefined : view.enrollments.get(answer.enrollmentId);
      if (
        answer === null ||
        member?.subject.kind !== "computer" ||
        member.subject.environmentId !== host.environmentId ||
        member.status === "removed" ||
        member.status === "departed" ||
        !verifyFleetBytes(
          member.subject.publicKey,
          fleetProofBytes({
            purpose: "host",
            fleetId,
            enrollmentId: answer.enrollmentId,
            audience: host.environmentId,
            challenge: nonce,
          }),
          answer.signature,
        )
      ) {
        return yield* unreachable(
          `${host.address} did not prove that it is the computer this fleet knows.`,
        );
      }
    }
    return signProof({
      purpose,
      fleetId,
      enrollmentId,
      audience: host.environmentId,
      challenge,
      signer,
    });
  });

  return FleetTransport.of({
    reach,
    prove,
    continueProof: ({ proof, ...next }) =>
      signProof({ ...next, fleetId: proof.fleetId, enrollmentId: proof.enrollmentId }),
  });
});

export const layer = Layer.effect(FleetTransport, make);
