import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ConnectionTransientError } from "../connection/model.ts";
import type { ConnectionCatalogDocument, FleetDeviceIdentity } from "./storageDocument.ts";

/** Where a phone or browser keeps the key it is a Fleet member by. */
export class FleetDeviceStore extends Context.Service<
  FleetDeviceStore,
  {
    readonly get: Effect.Effect<Option.Option<FleetDeviceIdentity>, ConnectionTransientError>;
    readonly set: (identity: FleetDeviceIdentity) => Effect.Effect<void, ConnectionTransientError>;
    readonly clear: Effect.Effect<void, ConnectionTransientError>;
  }
>()("@supaterm/client-runtime/platform/fleetDevice/FleetDeviceStore") {}

export const makeFleetDeviceStore = (catalog: {
  readonly read: Effect.Effect<ConnectionCatalogDocument, ConnectionTransientError>;
  readonly update: (
    transform: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) => Effect.Effect<void, ConnectionTransientError>;
}) =>
  FleetDeviceStore.of({
    get: catalog.read.pipe(Effect.map((document) => Option.fromUndefinedOr(document.fleetDevice))),
    set: Effect.fn("FleetDeviceStore.set")((identity) =>
      catalog.update((document) => ({ ...document, fleetDevice: identity })),
    ),
    clear: catalog.update(({ fleetDevice: _, ...document }) => document),
  });
