import {
  BearerConnectionTarget,
  ConnectionTransientError,
} from "@supaterm/client-runtime/connection";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  Persistence,
} from "@supaterm/client-runtime/platform";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { afterEach, vi } from "vite-plus/test";

import * as ConnectionStorage from "./storage";

const emptyCatalog = EMPTY_CONNECTION_CATALOG_DOCUMENT;
const decodeCatalog = Schema.decodeUnknownSync(Schema.fromJsonString(ConnectionCatalogDocument));
const encodeCatalog = Schema.encodeSync(Schema.fromJsonString(ConnectionCatalogDocument));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ConnectionStorage.makeCatalogStore", () => {
  it.effect("preserves an unreadable catalog until the first replacement", () =>
    Effect.gen(function* () {
      const writes: string[] = [];
      const quarantined: string[] = [];
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.succeed("{not-json"),
        write: (raw) => Effect.sync(() => writes.push(raw)),
        quarantine: (raw) => Effect.sync(() => quarantined.push(raw)),
      });

      expect(yield* store.read).toEqual(emptyCatalog);
      expect(quarantined).toEqual([]);
      expect(writes).toEqual([]);
      yield* store.update(() => emptyCatalog);
      expect(quarantined).toEqual(["{not-json"]);
      expect(writes).toHaveLength(1);
      expect(decodeCatalog(writes[0]!)).toEqual(emptyCatalog);
    }),
  );

  it.effect(
    "keeps saved environments when a stored catalog still holds retired relay records",
    () =>
      Effect.gen(function* () {
        const quarantined: string[] = [];
        const store = yield* ConnectionStorage.makeCatalogStore({
          read: Effect.succeed(
            encodeJson({
              schemaVersion: 1,
              targets: [
                {
                  _tag: "RelayConnectionTarget",
                  environmentId: "environment-relay",
                  label: "Relay",
                },
                {
                  _tag: "BearerConnectionTarget",
                  environmentId: "environment-remote",
                  label: "Remote",
                  connectionId: "remote-1",
                },
              ],
              profiles: [],
              credentials: [],
              remoteDpopTokens: [
                {
                  _tag: "RemoteDpopAccessToken",
                  environmentId: "environment-relay",
                  label: "Relay",
                  accessToken: "dpop-token",
                  expiresAtEpochMs: 1_000_000,
                  dpopThumbprint: "thumbprint",
                },
              ],
              disabledEnvironmentIds: [],
            }),
          ),
          write: () => Effect.void,
          quarantine: (raw) => Effect.sync(() => quarantined.push(raw)),
        });

        expect((yield* store.read).targets).toEqual([
          new BearerConnectionTarget({
            environmentId: EnvironmentId.make("environment-remote"),
            label: "Remote",
            connectionId: "remote-1",
          }),
        ]);
        expect(quarantined).toEqual([]);
      }),
  );

  it.effect("keeps a newer catalog intact when the backup fails", () =>
    Effect.gen(function* () {
      const failure = new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: "storage full",
      });
      const raw = encodeJson({ ...emptyCatalog, schemaVersion: 2 });
      let stored = raw;
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.sync(() => stored),
        write: (value) => Effect.sync(() => void (stored = value)),
        quarantine: () => Effect.fail(failure),
      });
      expect(yield* store.read).toEqual(emptyCatalog);
      expect(yield* Effect.flip(store.update(() => emptyCatalog))).toBe(failure);
      expect(stored).toBe(raw);
    }),
  );

  it.effect("does not hide catalog read failures", () =>
    Effect.gen(function* () {
      const failure = new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: "permission denied",
      });
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.fail(failure),
        write: () => Effect.void,
      });

      expect(yield* Effect.flip(store.read)).toBe(failure);
    }),
  );

  it.effect("a write keeps what another tab stored after this tab last read", () =>
    Effect.gen(function* () {
      let stored = encodeCatalog(emptyCatalog);
      const backend = {
        read: Effect.sync(() => stored),
        write: (raw: string) => Effect.sync(() => void (stored = raw)),
      };
      const first = yield* ConnectionStorage.makeCatalogStore(backend);
      const second = yield* ConnectionStorage.makeCatalogStore(backend);
      yield* second.read;
      const environmentId = EnvironmentId.make("environment");

      yield* first.update((document) => ({ ...document, pinnedEnvironmentIds: [environmentId] }));
      yield* second.update((document) => ({
        ...document,
        disabledEnvironmentIds: [environmentId],
      }));

      expect(decodeCatalog(stored)).toMatchObject({
        disabledEnvironmentIds: [environmentId],
        pinnedEnvironmentIds: [environmentId],
      });
    }),
  );
});

describe("IndexedDB connection recovery", () => {
  it.effect("reopens after a forced close and finalizes the current connection", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const makeDatabase = () =>
        Object.assign(new EventTarget(), {
          close: vi.fn(),
          transaction: () => ({
            objectStore: () => ({
              get: () => {
                const request = Object.assign(new EventTarget(), {
                  result: undefined,
                  error: null,
                });
                queueMicrotask(() => request.dispatchEvent(new Event("success")));
                return request;
              },
            }),
          }),
        }) as unknown as IDBDatabase;
      const first = makeDatabase();
      const second = makeDatabase();
      const databases = [first, second];
      let openCount = 0;
      const open = vi.fn(() => {
        const request = Object.assign(new EventTarget(), {
          result: databases[openCount++],
          error: null,
        });
        queueMicrotask(() => request.dispatchEvent(new Event("success")));
        return request;
      });
      vi.stubGlobal("indexedDB", { open });

      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const environmentId = EnvironmentId.make("env");
        const threadId = ThreadId.make("thread");
        expect(Option.isNone(yield* cache.loadThread(environmentId, threadId))).toBe(true);
        expect(open).toHaveBeenCalledTimes(1);

        first.dispatchEvent(new Event("close"));
        const recovered = yield* Effect.all(
          [cache.loadThread(environmentId, threadId), cache.loadThread(environmentId, threadId)],
          { concurrency: 2 },
        );
        expect(recovered.every(Option.isNone)).toBe(true);
        expect(open).toHaveBeenCalledTimes(2);
      }).pipe(Effect.provide(ConnectionStorage.layer));

      expect(first.close).not.toHaveBeenCalled();
      expect(second.close).toHaveBeenCalledOnce();
    }),
  );
});
