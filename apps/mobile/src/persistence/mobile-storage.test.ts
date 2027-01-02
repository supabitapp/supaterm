import { describe, expect, it } from "@effect/vitest";
import {
  BearerConnectionCredential,
  BearerConnectionTarget,
} from "@supaterm/client-runtime/connection";
import {
  removeConnectionFromCatalog,
  setLastConnectedRouteInCatalog,
} from "@supaterm/client-runtime/platform";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { beforeEach, vi } from "vite-plus/test";

const { values, getItemAsync, setItemAsync, uuidv4 } = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    values,
    getItemAsync: vi.fn(async (key: string): Promise<string | null> => {
      const value = values.get(key) ?? null;
      await Promise.resolve();
      return value;
    }),
    setItemAsync: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    uuidv4: vi.fn(),
  };
});

vi.mock("expo-secure-store", () => ({ getItemAsync, setItemAsync }));
vi.mock("expo-crypto", () => ({ randomUUID: uuidv4 }));

import * as CatalogStore from "../connection/catalog-store";
import { CONNECTION_CATALOG_KEY, readSecureItem, startLaunchReads } from "../lib/launchReads";

import * as MobileSecureStorage from "./mobile-secure-storage";
import * as MobileStorage from "./mobile-storage";

const deviceIdKey = "supaterm.agent-awareness.device-id";
const makeStorage = MobileStorage.make().pipe(Effect.provide(MobileSecureStorage.layer));

beforeEach(() => {
  values.clear();
  getItemAsync.mockClear();
  setItemAsync.mockClear();
  uuidv4.mockReset();
  let generated = 0;
  uuidv4.mockImplementation(() => `generated-device-${++generated}`);
});

it.effect("keeps unreadable pairings until secure storage can back them up", () =>
  Effect.gen(function* () {
    const key = "supaterm.connection-catalog.v1";
    const raw = JSON.stringify({ schemaVersion: 2, credentials: [{ type: "future" }] });
    values.set(key, raw);
    const store = yield* CatalogStore.make().pipe(Effect.provide(MobileSecureStorage.layer));
    const empty = yield* store.read;
    expect(empty.targets).toEqual([]);
    expect([...values.values()]).toEqual([raw]);

    setItemAsync.mockRejectedValueOnce(new Error("storage full"));
    yield* Effect.flip(store.update(() => empty));
    expect([...values.values()]).toEqual([raw]);

    yield* store.update(() => empty);
    expect(JSON.parse(values.get(key)!)).toEqual(empty);
    expect([...values.values()]).toContain(raw);
  }),
);

describe("mobile device identity", () => {
  it.effect("concurrent first-use callers share one persisted device identity", () =>
    Effect.gen(function* () {
      const storage = yield* makeStorage;
      const deviceIds = yield* Effect.all(
        [storage.loadOrCreateDeviceId, storage.loadOrCreateDeviceId],
        { concurrency: "unbounded" },
      );

      expect(deviceIds).toEqual(["generated-device-1", "generated-device-1"]);
      expect(values.get(deviceIdKey) ?? null).toBe(deviceIds[0]);
      expect(values.get(deviceIdKey)).toBe(deviceIds[0]);
      expect(uuidv4).toHaveBeenCalledTimes(1);
      expect(setItemAsync).toHaveBeenCalledTimes(1);
    }),
  );

  // regression: #18837 serialize initial device identity creation
  it.effect("reuses an existing device identity without generating or writing", () =>
    Effect.gen(function* () {
      values.set(deviceIdKey, "existing-device");
      const storage = yield* makeStorage;

      expect(yield* storage.loadOrCreateDeviceId).toBe("existing-device");
      expect(uuidv4).not.toHaveBeenCalled();
      expect(setItemAsync).not.toHaveBeenCalled();
    }),
  );
});

describe("launch reads", () => {
  it("answer the first read of a key, and none after it", async () => {
    values.set(CONNECTION_CATALOG_KEY, "at launch");
    startLaunchReads();
    values.set(CONNECTION_CATALOG_KEY, "saved since");

    expect(await readSecureItem(CONNECTION_CATALOG_KEY)).toBe("at launch");
    expect(await readSecureItem(CONNECTION_CATALOG_KEY)).toBe("saved since");
  });

  it("do not count while the device is locked", async () => {
    for (const locked of [() => Promise.reject(new Error("locked")), () => Promise.resolve(null)]) {
      values.set(CONNECTION_CATALOG_KEY, "unlocked");
      getItemAsync.mockImplementationOnce(locked);
      startLaunchReads();
      expect(await readSecureItem(CONNECTION_CATALOG_KEY)).toBe("unlocked");
    }
  });
});

describe("mobile connection catalog storage", () => {
  const machines = ["a", "b", "c"].map((name) => EnvironmentId.make(`environment-${name}`));
  const routeOf = (environmentId: EnvironmentId) => `route-${environmentId}`;

  /** A store with three saved machines, whose saves each wait for `beforeSave`. */
  const openStore = Effect.fn(function* (
    beforeSave: () => Effect.Effect<void, MobileSecureStorage.MobileSecureStorageError>,
  ) {
    const saves: Array<string> = [];
    const listeners = new Set<(state: string) => void>();
    let current = "active";
    const scope = yield* Scope.make();
    const catalog = yield* CatalogStore.make({
      current: () => current,
      onChange: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    }).pipe(
      Effect.provideService(MobileSecureStorage.MobileSecureStorage, {
        getItem: () => Effect.succeed(null),
        setItem: (_key, value) =>
          Effect.suspend(beforeSave).pipe(
            Effect.andThen(Effect.sync(() => void saves.push(value))),
          ),
        removeItem: () => Effect.void,
      }),
      Scope.provide(scope),
    );
    yield* catalog.update((document) => ({
      ...document,
      targets: machines.map(
        (environmentId) =>
          new BearerConnectionTarget({
            environmentId,
            label: environmentId,
            connectionId: routeOf(environmentId),
          }),
      ),
    }));
    saves.length = 0;
    return {
      catalog,
      saves,
      listeners,
      close: Scope.close(scope, Exit.void),
      moveApp: (state: string) => {
        current = state;
        for (const listener of Array.from(listeners)) listener(state);
      },
      connect: (environmentId: EnvironmentId) =>
        catalog.updateSoon((document) =>
          setLastConnectedRouteInCatalog(document, environmentId, routeOf(environmentId)),
        ),
      lastRoutes: Effect.map(catalog.read, ({ lastConnectedRoutes }) =>
        (lastConnectedRoutes ?? []).map(({ routeId }) => routeId),
      ),
    };
  });
  const lastRoutesIn = (raw: string | undefined) =>
    (JSON.parse(raw!).lastConnectedRoutes as ReadonlyArray<{ readonly routeId: string }>).map(
      ({ routeId }) => routeId,
    );

  it.effect("saves the routes of a launch once, and a credential at once with them", () =>
    Effect.gen(function* () {
      const store = yield* openStore(() => Effect.void);
      for (const environmentId of machines) yield* store.connect(environmentId);
      expect(yield* store.lastRoutes).toEqual(machines.map(routeOf));
      expect(store.saves).toHaveLength(0);
      yield* TestClock.adjust("1 second");
      expect(store.saves).toHaveLength(1);
      expect(lastRoutesIn(store.saves[0])).toEqual(machines.map(routeOf));

      // The same route again changes nothing.
      yield* store.connect(machines[0]!);
      yield* TestClock.adjust("10 seconds");
      expect(store.saves).toHaveLength(1);

      yield* store.catalog.update((document) => ({ ...document, lastConnectedRoutes: [] }));
      yield* store.connect(machines[1]!);
      yield* store.catalog.update((document) => ({
        ...document,
        credentials: [
          {
            connectionId: routeOf(machines[1]!),
            credential: new BearerConnectionCredential({ token: "renewed" }),
          },
        ],
      }));
      expect(store.saves).toHaveLength(3);
      expect(store.saves[2]).toContain("renewed");
      expect(lastRoutesIn(store.saves[2])).toEqual([routeOf(machines[1]!)]);
      // That save took the route along.
      yield* TestClock.adjust("10 seconds");
      yield* store.close;
      expect(store.saves).toHaveLength(3);
    }),
  );

  it.effect("saves a route before the app is closed or the store ends", () =>
    Effect.gen(function* () {
      const store = yield* openStore(() => Effect.void);
      // The system can end a closed app, and the clock stands still in one on Android.
      yield* store.connect(machines[0]!).pipe(Effect.andThen(Effect.yieldNow));
      store.moveApp("background");
      yield* TestClock.adjust(0);
      expect(store.saves).toHaveLength(1);
      store.moveApp("active");
      yield* store.connect(machines[1]!);
      yield* store.close;
      expect(store.saves).toHaveLength(2);
      expect(lastRoutesIn(store.saves[1])).toHaveLength(2);
    }),
  );

  it.effect("a delayed save never brings back a machine that was removed meanwhile", () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      let slow = false;
      const store = yield* openStore(() =>
        slow
          ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      );
      yield* store.connect(machines[0]!);
      slow = true;
      yield* TestClock.adjust("1 second");
      yield* Deferred.await(started);

      // The removal waits for the save under way, and then saves after it.
      const removal = yield* store.catalog
        .update((document) =>
          machines.reduce(
            (next, environmentId) => removeConnectionFromCatalog(next, environmentId),
            document,
          ),
        )
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.succeed(release, undefined);
      yield* Effect.yieldNow;
      // A connect that began before the removal ends after it.
      yield* store.connect(machines[1]!);
      expect(removal.pollUnsafe()).toEqual(Exit.void);
      yield* TestClock.adjust("1 minute");
      yield* store.close;
      expect(store.saves).toHaveLength(2);
      expect(store.saves.at(-1)).not.toContain("route-");
      expect(yield* store.lastRoutes).toEqual([]);
    }),
  );

  it.effect("tries a failed save again when the app moves or a timer ends", () =>
    Effect.gen(function* () {
      let locked = false;
      const store = yield* openStore(() =>
        locked
          ? Effect.fail(
              new MobileSecureStorage.MobileSecureStorageError({
                operation: "write",
                key: CONNECTION_CATALOG_KEY,
                cause: "locked",
              }),
            )
          : Effect.void,
      );
      locked = true;
      yield* store.connect(machines[0]!);
      yield* TestClock.adjust("1 second");
      expect(store.saves).toHaveLength(0);
      expect(yield* store.lastRoutes).toHaveLength(1);

      // Coming back unlocks the Keychain.
      locked = false;
      store.moveApp("active");
      yield* TestClock.adjust(0);
      expect(store.saves).toHaveLength(1);
      expect(store.listeners.size).toBe(0);

      // Without a move of the app, or another change, a timer saves it.
      locked = true;
      yield* store.connect(machines[1]!);
      yield* TestClock.adjust("20 seconds");
      expect(store.saves).toHaveLength(1);
      locked = false;
      yield* TestClock.adjust("1 minute");
      expect(store.saves).toHaveLength(2);
      expect(lastRoutesIn(store.saves[1])).toHaveLength(2);
      yield* store.close;
    }),
  );
});
