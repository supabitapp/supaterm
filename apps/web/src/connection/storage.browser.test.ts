import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@supaterm/client-runtime/connection";
import { Persistence } from "@supaterm/client-runtime/platform";
import { EnvironmentQueryStore } from "@supaterm/client-runtime/state/query-persistence";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { makeThreadProjectionFixture } from "../test-fixtures";
import * as ConnectionStorage from "./storage";

describe("IndexedDB connection catalog", () => {
  it.effect("keeps a catalog edit saved concurrently with a route hint", () =>
    Effect.gen(function* () {
      const first = yield* Layer.build(ConnectionStorage.layer);
      const second = yield* Layer.build(ConnectionStorage.layer);
      const registrations = Context.get(first, Persistence.ConnectionRegistrationStore);
      const otherRegistrations = Context.get(second, Persistence.ConnectionRegistrationStore);
      const environmentId = EnvironmentId.make("catalog-concurrent-route-hint");
      const target = new BearerConnectionTarget({
        environmentId,
        connectionId: "direct",
        label: "Test host",
      });
      yield* registrations.register(
        new BearerConnectionRegistration({
          target,
          profile: new BearerConnectionProfile({
            environmentId,
            connectionId: target.connectionId,
            label: target.label,
            httpBaseUrl: "https://test.example.test/",
            wsBaseUrl: "wss://test.example.test/",
          }),
          credential: new BearerConnectionCredential({ token: "test-token" }),
        }),
      );
      yield* Effect.addFinalizer(() => registrations.remove(target).pipe(Effect.ignore));
      yield* Context.get(second, Persistence.ConnectionTargetStore).list;

      yield* Effect.all(
        [
          registrations.setLabel(environmentId, "Renamed host"),
          otherRegistrations.setLastConnectedRoute(environmentId, target.connectionId),
        ],
        { concurrency: "unbounded" },
      );

      const stored = Context.get(
        yield* Layer.build(ConnectionStorage.layer),
        Persistence.ConnectionTargetStore,
      );
      expect(
        (yield* stored.list).find((saved) => saved.environmentId === environmentId)?.label,
      ).toBe("Renamed host");
      expect((yield* stored.listLastConnectedRoutes).get(environmentId)).toBe(target.connectionId);
    }),
  );
});

describe("IndexedDB query cache", () => {
  it.effect("round trips per environment and clears with the environment", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const first = EnvironmentId.make("query-first");
      yield* store.save(first, "pr", "cached");
      expect(yield* store.load(first, "pr")).toEqual(Option.some("cached"));
      expect(yield* store.load(EnvironmentId.make("query-second"), "pr")).toEqual(Option.none());
      yield* (yield* Persistence.EnvironmentCacheStore).clear(first);
      expect(yield* store.load(first, "pr")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});

describe("IndexedDB thread cache", () => {
  it.effect("a background save fills a missing copy and replaces only an older one", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-background-save");
      const projection = makeThreadProjectionFixture();
      const sequenceAfter = (snapshotSequence: number, wanted = true) =>
        cache
          .saveThreadIfNewer(environmentId, { snapshotSequence, projection }, () => wanted)
          .pipe(
            Effect.andThen(cache.loadThread(environmentId, projection.thread.id)),
            Effect.map(Option.map((snapshot) => snapshot.snapshotSequence)),
          );
      expect(yield* sequenceAfter(11, false)).toEqual(Option.none());
      expect(yield* sequenceAfter(11)).toEqual(Option.some(11));
      yield* cache.saveThread(environmentId, { snapshotSequence: 12, projection });
      expect(yield* sequenceAfter(11)).toEqual(Option.some(12));
      expect(yield* sequenceAfter(13)).toEqual(Option.some(13));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("a background save replaces a copy from before the server's backup was restored", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-restored-backup");
      const projection = makeThreadProjectionFixture();
      yield* cache.saveThread(environmentId, {
        snapshotSequence: 500,
        eventLogId: "log-before-restore",
        projection,
      });
      const restored = { snapshotSequence: 100, eventLogId: "log-restored", projection };
      yield* cache.saveThreadIfNewer(environmentId, restored, () => true);
      const saved = yield* cache.loadThread(environmentId, projection.thread.id);
      expect(Option.map(saved, (snapshot) => snapshot.snapshotSequence)).toEqual(Option.some(100));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});
