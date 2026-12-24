import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import type { IrohRoute } from "@supaterm/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { makeFakePlatform } from "../../testkit/FakePlatform.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RelayGateway from "../relay/gateway.ts";
import { layerRemoteHttpClient } from "../rpc/http.ts";
import * as RpcSession from "../rpc/session.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionRoute,
} from "./catalog.ts";
import * as ConnectionDriver from "./driver.ts";
import { BearerConnectionTarget } from "./model.ts";
import * as ConnectionResolver from "./resolver.ts";

const environmentId = EnvironmentId.make("relay-driver-test");
const relayAddress = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const tunnelOrigin = "http://127.0.0.1:49000";

function bearerRoute(connectionId: string, httpBaseUrl: string): ConnectionRoute {
  const target = new BearerConnectionTarget({ environmentId, connectionId, label: "Test" });
  return {
    target,
    profile: Option.some(
      new BearerConnectionProfile({
        environmentId,
        connectionId,
        label: "Test",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}
const lan = bearerRoute("lan", "http://192.168.1.2:4389/");
const relay = bearerRoute("relay", relayAddress);

const connectWithRealResolver = Effect.fnUntraced(function* (
  lanAnswers: (relayOpened: Promise<void>) => Promise<boolean>,
  iroh?: IrohRoute,
) {
  let opens = 0;
  const offered: Array<IrohRoute | undefined> = [];
  const relayProfile = Option.getOrThrow(relay.profile);
  const relayRoute: ConnectionRoute =
    iroh === undefined || relayProfile._tag !== "BearerConnectionProfile"
      ? relay
      : {
          target: relay.target,
          profile: Option.some(new BearerConnectionProfile({ ...relayProfile, iroh })),
        };
  const relayOpened = Promise.withResolvers<void>();
  const lanAnswered = lanAnswers(relayOpened.promise);
  const descriptor = {
    environmentId,
    label: "Test",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0-test",
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
    capabilities: {},
  };
  const platform = yield* makeFakePlatform({
    clientMetadata: { label: "Test", deviceType: "mobile" },
  });
  for (const connectionId of ["lan", "relay"])
    platform.storage.credentials.set(connectionId, new BearerConnectionCredential({ token: "t" }));
  const dependencies = Layer.mergeAll(
    platform.makeLayer(),
    layerRemoteHttpClient(async (request) => {
      if (String(request).startsWith(tunnelOrigin)) return Response.json(descriptor);
      if (await lanAnswered) return Response.json(descriptor);
      throw new TypeError("Network unreachable");
    }),
    RelayGateway.layer({
      fetch,
      open: async (_address, _report, route) => {
        opens++;
        offered.push(route());
        relayOpened.resolve();
        return {
          prepare: async () => tunnelOrigin,
          close: async () => {},
        };
      },
    }),
    Layer.succeed(
      RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
      RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization.of({
        rememberCheckedDescriptor: () => Effect.void,
        authorizeBearer: (input) =>
          Effect.succeed({
            environmentId: input.expectedEnvironmentId,
            label: "Test",
            httpBaseUrl: input.httpBaseUrl,
            socketUrl: `${input.wsBaseUrl}ws`,
            httpAuthorization: { _tag: "Bearer" as const, token: input.bearerToken },
          }),
      }),
    ),
    Layer.succeed(
      RpcSession.RpcSessionFactory,
      RpcSession.RpcSessionFactory.of({
        connect: () =>
          Effect.succeed({
            client: {} as RpcSession.RpcSession["client"],
            initialConfig: Effect.die("unused"),
            configChanges: Stream.never,
            subscribeServerConfig: () => Stream.empty,
            opened: Effect.void,
            ready: Effect.void,
            probe: Effect.void,
            inboundFrames: Effect.succeed(0),
            awaitingReply: Effect.succeed(false),
            closed: Effect.never,
          } satisfies RpcSession.RpcSession),
      }),
    ),
  );
  return yield* Effect.gen(function* () {
    const driver = yield* ConnectionDriver.make;
    const lease = yield* driver.connect(
      { ...lan, enabled: true, alternateRoutes: [relayRoute] },
      () => Effect.void,
    );
    const gateway = yield* RelayGateway.RelayGateway;
    // A tunnel released when selection ended has to be opened again.
    yield* Effect.promise(() => gateway.resolve(relayAddress));
    return { target: lease.prepared.target, opens, offered };
  }).pipe(
    Effect.provide(ConnectionResolver.layer.pipe(Layer.provideMerge(dependencies))),
    Effect.scoped,
  );
});

describe("relay route checks with the real resolver and gateway", () => {
  it.effect("keeps the tunnel a winning relay connection uses", () =>
    Effect.gen(function* () {
      const result = yield* connectWithRealResolver(async () => false);
      expect(result.target).toEqual(relay.target);
      expect(result.opens).toBe(1);
    }),
  );

  it.effect("releases the tunnel a relay check opened when a direct route wins", () =>
    Effect.gen(function* () {
      const result = yield* connectWithRealResolver((relayOpened) => relayOpened.then(() => true));
      expect(result.target).toEqual(lan.target);
      expect(result.opens).toBe(2);
    }),
  );

  it.effect("offers the gateway what the relay route knows of its host", () =>
    Effect.gen(function* () {
      const iroh: IrohRoute = {
        relayUrls: ["https://iroh.example/"],
        homeRelayUrl: "https://iroh.example/",
      };
      const result = yield* connectWithRealResolver(async () => false, iroh);
      expect(result.target).toEqual(relay.target);
      expect(result.offered).toEqual([iroh]);
    }),
  );
});
