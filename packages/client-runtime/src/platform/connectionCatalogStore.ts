import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { ConnectionTransientError } from "../connection/model.ts";
import { ConnectionCatalogDocument, EMPTY_CONNECTION_CATALOG_DOCUMENT } from "./storageDocument.ts";

const documentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decode = Schema.decodeOption(documentJson);
const encode = Schema.encodeEffect(documentJson);

export interface ConnectionCatalogBackend {
  readonly read: Effect.Effect<string | null, ConnectionTransientError>;
  readonly write: (
    raw: string,
    sshTunnelClaim?: string,
  ) => Effect.Effect<void, ConnectionTransientError>;
  readonly quarantine?: (raw: string) => Effect.Effect<void, ConnectionTransientError>;
}

export const makeConnectionCatalogStore = Effect.fn("ConnectionCatalogStore.make")(function* (
  backend: ConnectionCatalogBackend,
  options: {
    readonly reloadBeforeUpdate: boolean;
    readonly encodeError: (cause: Schema.SchemaError) => ConnectionTransientError;
  },
) {
  const lock = yield* Semaphore.make(1);
  let cached: ConnectionCatalogDocument | undefined;

  const load = Effect.fn("ConnectionCatalogStore.load")(function* (updating: boolean) {
    if (cached && (!updating || !options.reloadBeforeUpdate)) return cached;
    const raw = yield* backend.read;
    if (raw?.trim()) {
      cached = Option.getOrUndefined(decode(raw));
      if (!cached) {
        yield* Effect.logWarning("Could not decode the saved connection catalog.");
        if (updating && backend.quarantine) yield* backend.quarantine(raw);
        return EMPTY_CONNECTION_CATALOG_DOCUMENT;
      }
    } else {
      cached = EMPTY_CONNECTION_CATALOG_DOCUMENT;
    }
    return cached;
  });

  const update = Effect.fn("ConnectionCatalogStore.update")(function* (
    transform: (catalog: ConnectionCatalogDocument) => ConnectionCatalogDocument,
    sshTunnelClaim?: string,
  ) {
    const next = transform(yield* load(true));
    const raw = yield* encode(next).pipe(Effect.mapError(options.encodeError));
    yield* backend.write(raw, sshTunnelClaim);
    cached = next;
  }, lock.withPermits(1));

  return { read: lock.withPermits(1)(load(false)), update };
});
