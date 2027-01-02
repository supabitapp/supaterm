import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@supaterm/contracts/environment";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import {
  FleetPairingId,
  type FleetEnrollmentId,
  type FleetItem,
  type FleetMemberKind,
  type FleetProofPurpose,
} from "@supaterm/contracts/fleet";
import type { ManagedPolicyDocument } from "@supaterm/contracts/managedPolicy";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import {
  fleetAppSubject,
  fleetProofBytes,
  fleetPublicKey,
  signFleetBytes,
  signFleetItem,
} from "@supaterm/shared/fleet/records";
import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { buildPairingUrl } from "@supaterm/shared/remote";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import type * as McpServer from "effect/ai/McpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as SqlClient from "effect/sql/SqlClient";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Each computer listens on a socket of its own.
import * as NodeHttp from "node:http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../auth/http.ts";
import * as McpOAuth from "../auth/McpOAuth.ts";
import * as McpOAuthHttp from "../auth/mcpOAuthHttp.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohHelperTestkit from "../iroh/IrohHelper.testkit.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import * as PeerHttp from "../peer/http.ts";
import * as PeerClientPairing from "../peer/PeerClientPairing.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as PairingWords from "../relay/PairingWords.ts";
import * as RelayAccess from "../relay/RelayAccess.ts";
import * as RelayCompanion from "../relay/RelayCompanion.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FleetAccess from "./FleetAccess.ts";
import * as FleetCommands from "./FleetCommands.ts";
import * as FleetMembership from "./FleetMembership.ts";
import * as FleetStore from "./FleetStore.ts";
import * as FleetSync from "./FleetSync.ts";
import * as FleetTransport from "./FleetTransport.ts";
import * as FleetHttp from "./http.ts";

const OWN_RELAYS: IrohRelayUrls = ["https://relay.example/"];

class FleetTestApi extends HttpApi.make("environment")
  .add(EnvironmentHttpApi.groups.metadata)
  .add(EnvironmentHttpApi.groups.auth)
  .add(EnvironmentHttpApi.groups.mcpOAuth)
  .add(EnvironmentHttpApi.groups.peerLink)
  .add(EnvironmentHttpApi.groups.fleet) {}

export interface ComputerOptions {
  /** Keeps its database and keys here, so the same computer can be started again. */
  readonly home?: string;
  readonly policy?: ManagedPolicyDocument;
  /** What the four words open, for a computer that joins with them. */
  readonly words?: () => Promise<string>;
  readonly capabilities?: Partial<ExecutionEnvironmentDescriptor["capabilities"]>;
  /** What agents of other computers can call on its `/mcp`. */
  readonly tools?: Layer.Layer<
    never,
    never,
    | McpServer.McpServer
    | McpServer.McpRequest<"Requires", McpInvocationContext.McpInvocationContext>
  >;
  /** More of its HTTP routes, whose handlers get the same auth. */
  readonly routes?: Layer.Layer<
    never,
    never,
    HttpRouter.HttpRouter | HttpRouter.Request<"Requires", EnvironmentAuth.EnvironmentAuth>
  >;
  /** The relay address it tells its fleet, in place of the one its socket listens at. */
  readonly relay?: string;
}

/** A computer with its own database, keys, sessions and HTTP socket on 127.0.0.1. */
export const startComputer = Effect.fn("Fleet.testkit.startComputer")(function* (
  name: string,
  options: ComputerOptions = {},
) {
  const scope = yield* Scope.Scope;
  const { words } = options;
  const asleep = yield* Ref.make(false);
  const requests = yield* Ref.make<ReadonlyArray<string>>([]);
  const socket = NodeHttp.createServer();
  const server = yield* Layer.buildWithScope(
    NodeHttpServer.layer(() => socket, { port: 0, host: "127.0.0.1" }).pipe(Layer.fresh),
    scope,
  );
  if (options.relay !== undefined) {
    yield* IrohHelperTestkit.serveTunnel(socket, options.relay, OWN_RELAYS);
  }
  const { address } = Context.get(server, HttpServer.HttpServer);
  if (address._tag === "UnixPathAddress") return yield* Effect.die("expected a TCP address");
  const url = `http://127.0.0.1:${address.port}`;
  const environmentId = EnvironmentId.make(`env-${name}`);
  let activated = false;
  const descriptor = {
    environmentId,
    label: name,
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0-test",
    orchestrationProtocolVersion: 2,

    capabilities: {
      fleetComputers: true,
      fleetApps: true,
      mcpModeLimitHeader: true,
      linkFence: true,
      ...options.capabilities,
    },
  } satisfies ExecutionEnvironmentDescriptor;
  const layerEnvironment = Layer.mergeAll(
    Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed(environmentId),
      getDescriptor: Effect.sync(() =>
        activated && options.relay !== undefined
          ? { ...descriptor, relayEndpoint: options.relay, irohRelayUrls: OWN_RELAYS }
          : descriptor,
      ),
    }),
    Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(environmentId),
    }),
  );
  const layerConfig = ServerConfig.layerTest(
    process.cwd(),
    options.home ?? { prefix: "supaterm-fleet-" },
  );
  const layerDatabase =
    options.home === undefined
      ? Sqlite.layerMemory
      : Layer.unwrap(
          ServerConfig.ServerConfig.pipe(Effect.map(({ dbPath }) => Sqlite.layerFromPath(dbPath))),
        );
  const layerFleet = Layer.mergeAll(FleetAccess.layer, FleetCommands.layer).pipe(
    Layer.provideMerge(FleetSync.layer),
    Layer.provideMerge(FleetTransport.layer),
    Layer.provideMerge(FleetMembership.layer),
    Layer.provideMerge(FleetStore.layer),
    Layer.provideMerge(EnvironmentAuth.layer),
    Layer.provide(
      Layer.succeed(PairingWords.PairingWords, {
        create: () => Effect.fail(new PairingWords.PairingWordsOfferError({ cause: "no relay" })),
      }),
    ),
    Layer.provide(
      Layer.succeed(DirectEndpoints.DirectEndpoints, {
        resolveAvailable: () =>
          Effect.succeed(
            options.relay === undefined ? [{ kind: "lan" as const, httpBaseUrl: url }] : [],
          ),
        resolve: () => Effect.succeed([{ kind: "lan", httpBaseUrl: url }]),
      }),
    ),
    Layer.provide(
      Layer.succeed(RelayAccess.RelayAccess, {
        start: Effect.void,
        prepare: Effect.die("unused"),
        advertisement: Effect.succeed({}),
        advertisements: Stream.empty,
        irohEndpoint: Effect.succeed(null),
        irohEndpoints: Stream.empty,
        activate: Effect.sync(() => {
          activated = true;
        }),
        status: Stream.empty,
      }),
    ),
    Layer.provide(RelayCompanion.layer),
    Layer.provide(
      words === undefined
        ? IrohHelperTestkit.layerTest
        : Layer.succeed(IrohHelper.IrohHelper, {
            client: Effect.succeed({
              ...createIrohHelperClient(
                () => ({ send: () => {}, close: () => {} }),
                () => "",
              ),
              start: () => Promise.resolve(""),
              join: () => ({ payload: words(), cancel: () => {} }),
            }),
          }),
    ),
    Layer.provide(ManagedPolicy.layerTest(options.policy)),
    Layer.provideMerge(layerDatabase),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(layerEnvironment),
    Layer.provideMerge(layerConfig),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.fresh,
  );
  const context = yield* Layer.build(layerFleet);
  const layerSleep = HttpRouter.middleware(
    (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        yield* Ref.update(requests, (seen) => [...seen, request.url]);
        return (yield* Ref.get(asleep))
          ? HttpServerResponse.empty({ status: 503 })
          : yield* httpEffect;
      }),
    { global: true },
  );
  yield* HttpRouter.serve(
    Layer.mergeAll(
      options.routes ?? Layer.empty,
      HttpApiBuilder.layer(FleetTestApi),
      McpHttpServer.layerMcpTransport(options.tools ?? Layer.empty).pipe(
        Layer.provide(McpSessionRegistryTestkit.layer),
        Layer.provide(McpOAuth.layerMcpClientAuthenticator),
      ),
    ).pipe(
      Layer.provide(FleetHttp.layer),
      Layer.provide(PeerHttp.layer.pipe(Layer.provide(PeerClientPairing.layerIssuer))),
      Layer.provide(McpOAuthHttp.layer.pipe(Layer.provide(McpOAuth.layer))),
      Layer.provide(AuthHttp.layer),
      Layer.provide(ServerHttp.layerServerEnvironmentHttpApi),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
      Layer.provide(layerSleep),
    ),
    { disableListenLog: true, disableLogger: true },
  ).pipe(
    Layer.provide(Layer.succeedContext(Context.merge(context, server))),
    Layer.fresh,
    Layer.build,
  );
  const auth = Context.get(context, EnvironmentAuth.EnvironmentAuth);
  const commands = Context.get(context, FleetCommands.FleetCommands);
  const owner = yield* auth.issueSession({ label: "owner" });
  const client = yield* HttpApiClient.make(FleetTestApi, { baseUrl: url }).pipe(
    Effect.provide(FetchHttpClient.layer),
  );
  return {
    name,
    url,
    environmentId,
    auth,
    client,
    commands,
    owner,
    membership: Context.get(context, FleetMembership.FleetMembership),
    sync: Context.get(context, FleetSync.FleetSync),
    sessions: Context.get(context, SessionStore.SessionStore),
    sql: Context.get(context, SqlClient.SqlClient),
    secrets: Context.get(context, ServerSecretStore.ServerSecretStore),
    context,
    /** While set, every request fails, as for a machine that is asleep. */
    asleep,
    /** Every request path it has been asked for. */
    requests,
    /** Each member's status by its label. */
    members: commands.show.pipe(
      Effect.map(({ fleet }) =>
        Object.fromEntries((fleet?.members ?? []).map((member) => [member.label, member.status])),
      ),
    ),
    enrollmentOf: (label: string) =>
      commands.show.pipe(
        Effect.map(
          ({ fleet }) => fleet?.members.find((member) => member.label === label)?.enrollmentId,
        ),
        Effect.filterOrElse(
          (id) => id !== undefined,
          () => Effect.die(`${name} does not know ${label}`),
        ),
      ),
    invitation: (kind: FleetMemberKind) =>
      commands
        .invite({ kind }, owner.sessionId)
        .pipe(
          Effect.map(({ credential, fleetId }) =>
            buildPairingUrl(url, credential, { environmentId, fleet: { kind, fleetId } }),
          ),
        ),
  };
});
export type Computer = Effect.Success<ReturnType<typeof startComputer>>;

/** Adds `joining` to `inviter`'s fleet, founding one first when there is none. */
export const joinFleet = Effect.fn("Fleet.testkit.joinFleet")(function* (
  inviter: Computer,
  joining: Computer,
) {
  if ((yield* inviter.commands.show).fleet === null) yield* inviter.commands.create;
  return yield* joining.commands.join(yield* inviter.invitation("computer"));
});

let installations = 0;

/** An app installation with its own key, doing what a client does over HTTP. */
export const installApp = (label: string) => {
  installations += 1;
  const secret = new Uint8Array(32).fill(installations, 0, 2);
  const publicKey = fleetPublicKey(secret);
  let pairing = 0;
  const prove = Effect.fn("Fleet.testkit.prove")(function* (
    computer: Computer,
    purpose: FleetProofPurpose,
    fleetId: Parameters<typeof fleetProofBytes>[0]["fleetId"],
    enrollmentId: FleetEnrollmentId,
  ) {
    const { challenge } = yield* computer.client.fleet.challenge({
      payload: { fleetId, nonce: "n".repeat(32) },
    });
    const bytes = fleetProofBytes({
      purpose,
      fleetId,
      enrollmentId,
      audience: computer.environmentId,
      challenge,
    });
    return { fleetId, enrollmentId, challenge, signature: signFleetBytes(secret, bytes) };
  });
  return {
    publicKey,
    prove,
    newSubject: () => {
      pairing += 1;
      return fleetAppSubject({
        publicKey,
        pairingId: FleetPairingId.make(`${label}-${pairing}`.padEnd(16, "-")),
      });
    },
    enroll: Effect.fn("Fleet.testkit.enroll")(function* (
      computer: Computer,
      credential: string,
      subject: ReturnType<typeof fleetAppSubject>,
    ) {
      const { fleetId } = yield* computer.client.fleet.invitation({ payload: { credential } });
      const profile = signFleetItem(secret, {
        version: 1,
        type: "profile",
        fleetId,
        enrollmentId: subject.enrollmentId,
        revision: 1,
        label,
        addresses: [],
      });
      const proof = yield* prove(computer, "join", fleetId, subject.enrollmentId);
      return yield* computer.client.fleet.enroll({
        payload: { credential, subject, proof, profile },
      });
    }),
    signIn: Effect.fn("Fleet.testkit.signIn")(function* (
      computer: Computer,
      fleetId: Parameters<typeof fleetProofBytes>[0]["fleetId"],
      enrollmentId: FleetEnrollmentId,
      evidence: ReadonlyArray<FleetItem> = [],
    ) {
      const proof = yield* prove(computer, "session", fleetId, enrollmentId);
      return yield* computer.client.fleet.session({ payload: { proof, evidence } });
    }),
  };
};
export type App = ReturnType<typeof installApp>;
