import { FleetHttpApi } from "@supaterm/contracts/environmentHttp";
import {
  FleetError,
  type FleetJoinRequest,
  type FleetLinkResult,
  type FleetSessionRequest,
  type FleetSessionResult,
  type FleetSyncRequest,
} from "@supaterm/contracts/fleet";
import type { FleetChange } from "@supaterm/contracts/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import * as RelayCompanion from "../relay/RelayCompanion.ts";

export interface FleetPeer {
  readonly relayAddress: string;
  readonly irohRelayUrls?: IrohRelayUrls | undefined;
}

type WithProof<Request> = (challenge: string) => Request;

/** Calls another Fleet computer's `/api/fleet` routes through its relay address. */
export class FleetPeers extends Context.Service<
  FleetPeers,
  {
    readonly join: (
      peer: FleetPeer,
      request: FleetJoinRequest,
    ) => Effect.Effect<ReadonlyArray<FleetChange>, FleetError>;
    readonly sync: (
      peer: FleetPeer,
      request: WithProof<FleetSyncRequest>,
    ) => Effect.Effect<ReadonlyArray<FleetChange>, FleetError>;
    readonly session: (
      peer: FleetPeer,
      request: WithProof<FleetSessionRequest>,
    ) => Effect.Effect<FleetSessionResult, FleetError>;
    /** `origin` is one PeerLinks already checked answers as the peer. */
    readonly link: (
      origin: string,
      request: WithProof<FleetSyncRequest>,
    ) => Effect.Effect<FleetLinkResult, FleetError>;
  }
>()("supaterm/fleet/FleetPeers") {}

type FleetClient = HttpApiClient.ForApi<typeof FleetHttpApi>;
type CallError = FleetError | HttpClientError.HttpClientError | Schema.SchemaError;

const CALL_TIMEOUT = Duration.seconds(20);

const unreachable = (address: string) => (cause: unknown) =>
  new FleetError({
    reason: "unreachable",
    message: `${address} did not answer through the relay.`,
    cause,
  });

const make = Effect.gen(function* () {
  const relay = yield* RelayCompanion.RelayCompanion;
  const httpClient = yield* HttpClient.HttpClient;

  const at = <A>(origin: string, use: (client: FleetClient) => Effect.Effect<A, CallError>) =>
    clientAt(origin).pipe(
      Effect.flatMap(use),
      Effect.timeout(CALL_TIMEOUT),
      Effect.catchTags({
        FleetError: (error) => Effect.fail(error),
        TimeoutError: (cause) => Effect.fail(unreachable(origin)(cause)),
        HttpClientError: (cause) => Effect.fail(unreachable(origin)(cause)),
        SchemaError: (cause) =>
          Effect.fail(
            new FleetError({
              reason: "incompatible",
              message: "That computer runs a Supaterm version without Fleet. Update it first.",
              cause,
            }),
          ),
      }),
    );

  const clientAt = (origin: string) =>
    HttpApiClient.make(FleetHttpApi, { baseUrl: origin }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

  /** Each call holds the tunnel under its own lease, so one finishing never closes another's. */
  const through = <A>(peer: FleetPeer, use: Parameters<typeof at<A>>[1]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const session = yield* relay.session;
        const origin = yield* session
          .open(
            peer.relayAddress,
            peer.irohRelayUrls && { iroh: { relayUrls: peer.irohRelayUrls } },
          )
          .pipe(Effect.mapError(unreachable(peer.relayAddress)));
        return yield* at(origin, use);
      }),
    );

  const challenged = <Request, A>(
    client: FleetClient,
    request: WithProof<Request>,
    send: (payload: Request) => Effect.Effect<A, CallError>,
  ) => client.fleet.challenge().pipe(Effect.flatMap(({ challenge }) => send(request(challenge))));

  return FleetPeers.of({
    join: Effect.fn("FleetPeers.join")((peer, payload) =>
      through(peer, (client) =>
        client.fleet.join({ payload }).pipe(Effect.map((result) => result.changes)),
      ),
    ),
    sync: Effect.fn("FleetPeers.sync")((peer, request) =>
      through(peer, (client) =>
        challenged(client, request, (payload) =>
          client.fleet.sync({ payload }).pipe(Effect.map((result) => result.changes)),
        ),
      ),
    ),
    session: Effect.fn("FleetPeers.session")((peer, request) =>
      through(peer, (client) =>
        challenged(client, request, (payload) => client.fleet.session({ payload })),
      ),
    ),
    link: Effect.fn("FleetPeers.link")((origin, request) =>
      at(origin, (client) =>
        challenged(client, request, (payload) => client.fleet.link({ payload })),
      ),
    ),
  });
});

export const layer = Layer.effect(FleetPeers, make);
