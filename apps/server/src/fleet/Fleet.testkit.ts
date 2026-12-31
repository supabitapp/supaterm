// oxlint-disable-next-line effecttsgo/node-builtin-import -- each host answers its relay tunnel on a socket of its own.
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import { FleetError } from "@supaterm/contracts/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../auth/http.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import * as IrohHelperTestkit from "../iroh/IrohHelper.testkit.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerEnvironmentAuth,
  layerLinkingEnvironment,
  layerPeerLinkDependencies,
} from "../peer/PeerLinks.testkit.ts";
import * as RelayIdentity from "../relay/RelayIdentity.ts";
import * as RelayIngress from "../relay/RelayIngress.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Fleet from "./Fleet.ts";
import * as FleetHttp from "./http.ts";
import * as FleetPeers from "./FleetPeers.ts";
import * as FleetRelay from "./FleetRelay.ts";

const OWN_RELAYS: IrohRelayUrls = ["https://relay.example/"];

class FleetTestApi extends HttpApi.make("environment")
  .add(EnvironmentHttpApi.groups.metadata)
  .add(EnvironmentHttpApi.groups.fleet)
  .add(EnvironmentHttpApi.groups.fleetAccess) {}

/** Invitation words every host in one test can look up, as the lookup service would answer them. */
export const makeWords = () => new Map<string, string>();

const layerWords = (
  self: { readonly relayAddress: string; readonly irohRelayUrls?: IrohRelayUrls },
  words: Map<string, string>,
) =>
  Layer.succeed(
    FleetRelay.FleetRelay,
    FleetRelay.FleetRelay.of({
      self: Effect.succeed(self),
      offerWords: (payload) =>
        Effect.sync(() => {
          const spoken = `fleet-words-${words.size}`;
          words.set(spoken, payload);
          return {
            words: spoken,
            proved: new Promise<boolean>(() => {}),
            cancel: () => words.delete(spoken),
          };
        }),
      lookUp: Effect.fnUntraced(function* (input) {
        const payload = words.get(input);
        if (payload !== undefined) return payload;
        if (input.startsWith("fleet-words-")) {
          return yield* new FleetError({ reason: "invitation_invalid", message: "No such words." });
        }
        return input;
      }),
    }),
  );

/**
 * One Fleet computer as it runs: its own database, sessions and relay identity, its Fleet
 * and peer-link services, and the `/api/fleet` routes answering locally and through its relay tunnel.
 */
export const serveFleetHost = Effect.fnUntraced(function* (
  label: string,
  words: Map<string, string>,
) {
  const server = NodeHttp.createServer();
  const listening = yield* Layer.build(
    NodeHttpServer.layer(() => server, { host: "127.0.0.1", port: 0, gracefulShutdownTimeout: 0 }),
  );
  const descriptor = descriptorOf(`env-${label}`, label);
  const authContext = yield* Layer.build(layerEnvironmentAuth(`supaterm-fleet-${label}-`));
  const identity = yield* RelayIdentity.layer.pipe(
    Layer.provide(Layer.succeedContext(authContext)),
    Layer.build,
  );
  const relayAddress = (yield* Context.get(identity, RelayIdentity.RelayIdentity).get).address;
  yield* IrohHelperTestkit.serveTunnel(server, relayAddress, OWN_RELAYS);
  const fleetContext = yield* Fleet.layer.pipe(
    Layer.provideMerge(layerLinkingEnvironment(descriptor)),
    Layer.provide(FleetPeers.layer.pipe(Layer.provide(layerPeerLinkDependencies()))),
    Layer.provide(layerWords({ relayAddress, irohRelayUrls: OWN_RELAYS }, words)),
    Layer.provide(layerPeerLinkDependencies()),
    Layer.provide(Layer.succeedContext(authContext)),
    Layer.build,
  );
  const routes = HttpApiBuilder.layer(FleetTestApi).pipe(
    Layer.provide(FleetHttp.layer),
    Layer.provide(FleetHttp.layerAccess),
    Layer.provide(ServerHttp.layerServerEnvironmentHttpApi),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(AuthHttp.layerAuthenticatedAuth),
    Layer.provide(RelayIngress.layerPathGuard),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(descriptor.environmentId),
        getDescriptor: Effect.succeed(descriptor),
      }),
    ),
    Layer.provide(Layer.succeedContext(fleetContext)),
    Layer.provide(Layer.succeedContext(authContext)),
  );
  yield* HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(Layer.succeedContext(listening)),
    Layer.fresh,
    Layer.build,
  );
  return {
    descriptor,
    origin: HttpServer.formatAddress(Context.get(listening, HttpServer.HttpServer).address),
    peer: { relayAddress, irohRelayUrls: OWN_RELAYS },
    fleet: Context.get(fleetContext, Fleet.Fleet),
    peers: Context.get(
      yield* FleetPeers.layer.pipe(Layer.provide(layerPeerLinkDependencies()), Layer.build),
      FleetPeers.FleetPeers,
    ),
    links: Context.get(fleetContext, PeerLinks.PeerLinks),
    auth: Context.get(authContext, EnvironmentAuth.EnvironmentAuth),
  };
});

export type FleetHost = Effect.Success<ReturnType<typeof serveFleetHost>>;
