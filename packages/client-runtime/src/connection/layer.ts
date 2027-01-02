import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ConnectionResolver from "./resolver.ts";
import * as ConnectionDriver from "./driver.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as ConnectionOnboarding from "./onboarding.ts";
import * as PlatformConnectionSource from "../platform/source.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as FleetClient from "../fleet/client.ts";
import * as FleetRecords from "../fleet/records.ts";
import * as RpcSession from "../rpc/session.ts";

export type ConnectionLayerOptions = RpcSession.RpcSessionOptions &
  RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorizationOptions;

export function layerWithOptions(options: ConnectionLayerOptions) {
  const layerFleet = FleetClient.layer.pipe(Layer.provideMerge(FleetRecords.layer));
  const layerResolver = ConnectionResolver.layer.pipe(Layer.provide(layerFleet));
  const layerDriver = ConnectionDriver.layer.pipe(
    Layer.provide(Layer.mergeAll(layerResolver, RpcSession.layer(options))),
  );
  const layerRegistry = EnvironmentRegistry.layer.pipe(
    Layer.provide(Layer.merge(layerDriver, layerFleet)),
  );
  const layerOnboarding = ConnectionOnboarding.layer.pipe(
    Layer.provide(Layer.merge(layerRegistry, layerFleet)),
  );
  const layerConnectionServices = Layer.mergeAll(
    layerRegistry,
    layerOnboarding,
    layerResolver,
    layerFleet,
  );
  const layerConnectionStartup = Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      const platformSource = yield* PlatformConnectionSource.PlatformConnectionSource;
      yield* registry.start;
      yield* platformSource.registrations.pipe(
        // A phone manages no machine of its own, and says so by ending at once.
        Stream.orElseIfEmpty(() => Stream.succeed([])),
        Stream.runForEach(registry.reconcilePlatform),
        Effect.forkScoped,
      );
    }).pipe(Effect.withSpan("clientRuntime.connection.application.start")),
  );
  const layerServerConfigSubscription = Layer.succeed(RpcSession.ServerConfigSubscription, options);
  return layerConnectionStartup.pipe(
    Layer.provideMerge(layerConnectionServices),
    Layer.provideMerge(layerServerConfigSubscription),
    Layer.provideMerge(
      RemoteEnvironmentAuthorization.layerWithOptions(
        options.directWebSocketHeaders === true ? { directWebSocketHeaders: true } : {},
      ),
    ),
  );
}

export const layer = layerWithOptions({});
