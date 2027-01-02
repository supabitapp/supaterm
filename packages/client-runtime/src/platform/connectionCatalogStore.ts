import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { ConnectionTransientError } from "../connection/model.ts";
import { ConnectionCatalogDocument, EMPTY_CONNECTION_CATALOG_DOCUMENT } from "./storageDocument.ts";

const documentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decode = Schema.decodeOption(documentJson);
const encode = Schema.encodeEffect(documentJson);

const encodeSync = Schema.encodeSync(documentJson);

interface CatalogChange {
  readonly catalog: ConnectionCatalogDocument;
  readonly replacement?: string;
  readonly quarantine?: string;
}

export type ConnectionCatalogBackend = {
  readonly read: Effect.Effect<string | null, ConnectionTransientError>;
} & (
  | {
      readonly write: (
        raw: string,
        sshTunnelClaim?: string,
      ) => Effect.Effect<void, ConnectionTransientError>;
      readonly quarantine?: (raw: string) => Effect.Effect<void, ConnectionTransientError>;
    }
  | {
      readonly modify: (
        edit: (raw: string | null) => CatalogChange,
      ) => Effect.Effect<ConnectionCatalogDocument, ConnectionTransientError>;
    }
);

function parseCatalog(raw: string | null) {
  return raw?.trim() ? Option.getOrUndefined(decode(raw)) : EMPTY_CONNECTION_CATALOG_DOCUMENT;
}

export const makeConnectionCatalogStore = Effect.fn("ConnectionCatalogStore.make")(function* (
  backend: ConnectionCatalogBackend,
  options: {
    readonly reloadBeforeUpdate: boolean;
    readonly encodeError: (cause: Schema.SchemaError) => ConnectionTransientError;
  },
) {
  const lock = yield* Semaphore.make(1);
  // Taken after `lock`, never before it. Every save writes the newest catalog, so one that was
  // delayed cannot bring back a credential that was removed meanwhile.
  const saveLock = yield* Semaphore.make(1);
  let cached: ConnectionCatalogDocument | undefined;
  let unsaved = false;

  const load = Effect.fn("ConnectionCatalogStore.load")(function* (updating: boolean) {
    if (cached && (!updating || !options.reloadBeforeUpdate)) return cached;
    const raw = yield* backend.read;
    cached = parseCatalog(raw);
    if (!cached) {
      yield* Effect.logWarning("Could not decode the saved connection catalog.");
      if (updating && raw && "write" in backend && backend.quarantine)
        yield* backend.quarantine(raw);
      return EMPTY_CONNECTION_CATALOG_DOCUMENT;
    }
    return cached;
  });

  const update = Effect.fn("ConnectionCatalogStore.update")(function* (
    transform: (catalog: ConnectionCatalogDocument) => ConnectionCatalogDocument,
    sshTunnelClaim?: string,
  ) {
    if ("modify" in backend) {
      cached = yield* backend.modify((raw) => {
        const current = parseCatalog(raw);
        const catalog = transform(current ?? EMPTY_CONNECTION_CATALOG_DOCUMENT);
        if (catalog === current) return { catalog };
        return {
          catalog,
          replacement: encodeSync(catalog),
          ...(!current && raw ? { quarantine: raw } : {}),
        };
      });
      return;
    }
    const next = transform(yield* load(true));
    const raw = yield* encode(next).pipe(Effect.mapError(options.encodeError));
    yield* backend.write(raw, sshTunnelClaim).pipe(
      Effect.andThen(
        Effect.sync(() => {
          cached = next;
          unsaved = false;
        }),
      ),
      Effect.uninterruptible,
      saveLock.withPermits(1),
    );
  }, lock.withPermits(1));

  /**
   * Ends once readers see the change, and resolves to whether there is one. `flush` saves it, as
   * does the next `update`. Only for what the app can find out again: a crash before then loses it.
   */
  const updateUnsaved = Effect.fn("ConnectionCatalogStore.updateUnsaved")(function* (
    transform: (catalog: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) {
    const current = yield* load(false);
    const next = transform(current);
    // A catalog that could not be read stays as it is until an `update` keeps a copy of it.
    if (next === current || cached === undefined) return false;
    cached = next;
    unsaved = true;
    return true;
  }, lock.withPermits(1));

  /** Saves what `updateUnsaved` changed. Readers go on meanwhile, as it holds only `saveLock`. */
  const flush = Effect.suspend(() => {
    if (!unsaved || cached === undefined || !("write" in backend)) return Effect.void;
    // A change during the save asks for the next one.
    unsaved = false;
    return encode(cached).pipe(
      Effect.mapError(options.encodeError),
      Effect.flatMap((raw) => backend.write(raw)),
      Effect.tapError(() =>
        Effect.sync(() => {
          unsaved = true;
        }),
      ),
    );
  }).pipe(
    Effect.uninterruptible,
    saveLock.withPermits(1),
    Effect.withSpan("ConnectionCatalogStore.flush"),
  );

  return { read: lock.withPermits(1)(load(false)), update, updateUnsaved, flush };
});
