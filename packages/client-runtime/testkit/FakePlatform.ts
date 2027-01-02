import * as Socket from "effect/socket/Socket";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { VcsListRefsResult } from "@supaterm/contracts/git";
import type { DesktopSshEnvironmentTarget } from "@supaterm/contracts/ipc";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
} from "@supaterm/contracts/orchestrationV2";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  type ConnectionCatalogDocument,
  setLastConnectedRouteInCatalog,
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
  setConnectionEnabledInCatalog,
  setConnectionLabelInCatalog,
  setConnectionPinnedInCatalog,
  setRoutesInCatalog,
} from "../src/platform/storageDocument.ts";
import type {
  ConnectionCredential,
  ConnectionProfile,
  ConnectionRegistration,
  PlatformConnectionRegistration,
} from "../src/connection/catalog.ts";
import * as ConnectionCredentialStore from "../src/connection/credentialStore.ts";
import {
  type ConnectionAttemptError,
  type ConnectionTarget,
  type NetworkStatus,
  type PersistedConnectionTarget,
} from "../src/connection/model.ts";
import * as ConnectionProfileStore from "../src/connection/profileStore.ts";
import * as Connectivity from "../src/connection/connectivity.ts";
import * as ConnectionWakeups from "../src/connection/wakeups.ts";
import * as ClientCapabilities from "../src/platform/capabilities.ts";
import * as Persistence from "../src/platform/persistence.ts";
import * as PlatformConnectionSource from "../src/platform/source.ts";
import { EnvironmentQueryStore } from "../src/state/queryPersistence.ts";

export const layerWithoutSockets = Layer.effect(
  Socket.WebSocketConstructor,
  Effect.gen(function* () {
    let attempts = 0;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (attempts > 0) throw new Error(`Unexpected WebSocket connections: ${attempts}`);
      }),
    );
    return () => {
      attempts++;
      throw new Error("Unexpected WebSocket connection");
    };
  }),
);

export type InMemoryStorageLayer = Layer.Layer<
  | Persistence.ConnectionTargetStore
  | Persistence.ConnectionRegistrationStore
  | Persistence.EnvironmentCacheStore
  | ConnectionProfileStore.ConnectionProfileStore
  | ConnectionCredentialStore.ConnectionCredentialStore,
  ConnectionAttemptError
>;

export interface InMemoryStorage {
  readonly targetsByEnv: Map<EnvironmentId, Array<PersistedConnectionTarget>>;
  readonly disabledEnvs: Set<EnvironmentId>;
  readonly pinnedEnvs: Set<EnvironmentId>;
  readonly lastConnectedRoutes: Map<EnvironmentId, string>;
  readonly profiles: Map<string, ConnectionProfile>;
  readonly credentials: Map<string, ConnectionCredential>;
  readonly shellCache: Map<EnvironmentId, Persistence.CachedShellSnapshot>;
  readonly threadCache: Map<string, OrchestrationV2ThreadDetailSnapshot>;
  readonly serverConfigCache: Map<EnvironmentId, ServerConfig>;
  readonly vcsRefsCache: Map<string, VcsListRefsResult>;
  readonly queryCache: Map<string, string>;
  readonly cacheClears: Array<EnvironmentId>;
  readonly ownedDataCleared: Array<EnvironmentId>;
  readonly counters: {
    shellSaves: number;
    serverConfigSaves: number;
    threadLoads: number;
    threadSaves: number;
    threadRemoves: number;
    vcsRefsClears: number;
  };
  /** For a store that can name a config without reading it. */
  serverConfigs?:
    | Pick<Persistence.EnvironmentCacheStore["Service"], "knownServerConfig" | "keepServerConfigs">
    | undefined;
  beforeLoadThread?:
    | ((environmentId: EnvironmentId, threadId: ThreadId) => Effect.Effect<void>)
    | undefined;
  beforeLoadQuery?:
    | ((environmentId: EnvironmentId, key: string) => Effect.Effect<void>)
    | undefined;
  afterSaveShell?: (environmentId: EnvironmentId) => void;
  beforeSaveShell?:
    | ((
        environmentId: EnvironmentId,
        snapshot: OrchestrationV2ShellSnapshot,
        origin?: Persistence.CachedShellSnapshot["origin"],
      ) => Effect.Effect<void>)
    | undefined;
  /** Fault injection hooks (one-shot when cleared by caller or self-clearing). */
  beforeRegister?:
    | ((
        registration: ConnectionRegistration,
        routes: ReadonlyArray<PersistedConnectionTarget>,
      ) => Effect.Effect<void, Persistence.ConnectionPersistenceError>)
    | undefined;
  beforeSetRoutes?:
    | ((
        environmentId: EnvironmentId,
        routes: ReadonlyArray<PersistedConnectionTarget>,
      ) => Effect.Effect<void, Persistence.ConnectionPersistenceError>)
    | undefined;
  beforeRegistrationRemove?:
    | ((
        environmentId: EnvironmentId,
      ) => Effect.Effect<void, Persistence.ConnectionPersistenceError>)
    | undefined;
  beforeCredentialPut?:
    | ((
        connectionId: string,
        credential: ConnectionCredential,
      ) => Effect.Effect<void, ConnectionAttemptError>)
    | undefined;
  /** Build Effect layers backed by this storage (can be called again to simulate app restart!). */
  readonly makeLayer: () => InMemoryStorageLayer;
}

const threadKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  `${environmentId}::${threadId}`;
const vcsKey = (environmentId: EnvironmentId, cwd: string) => `${environmentId}::${cwd}`;
const queryKey = (environmentId: EnvironmentId, key: string) => `${environmentId}::${key}`;

export const makeInMemoryStorage = (): InMemoryStorage => {
  const targetsByEnv = new Map<EnvironmentId, Array<PersistedConnectionTarget>>();
  const disabledEnvs = new Set<EnvironmentId>();
  const pinnedEnvs = new Set<EnvironmentId>();
  const lastConnectedRoutes = new Map<EnvironmentId, string>();
  const profiles = new Map<string, ConnectionProfile>();
  const credentials = new Map<string, ConnectionCredential>();
  const shellCache = new Map<EnvironmentId, Persistence.CachedShellSnapshot>();
  const threadCache = new Map<string, OrchestrationV2ThreadDetailSnapshot>();
  const serverConfigCache = new Map<EnvironmentId, ServerConfig>();
  const vcsRefsCache = new Map<string, VcsListRefsResult>();
  const queryCache = new Map<string, string>();
  const ownedDataCleared: Array<EnvironmentId> = [];
  const counters = {
    shellSaves: 0,
    serverConfigSaves: 0,
    threadLoads: 0,
    threadSaves: 0,
    threadRemoves: 0,
    vcsRefsClears: 0,
  };

  const updateCatalog = (
    update: (catalog: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) => {
    const next = update({
      schemaVersion: 1,
      targets: Array.from(targetsByEnv.values()).flat(),
      profiles: Array.from(profiles.values()),
      credentials: Array.from(credentials, ([connectionId, credential]) => ({
        connectionId,
        credential,
      })),
      disabledEnvironmentIds: Array.from(disabledEnvs),
      pinnedEnvironmentIds: Array.from(pinnedEnvs),
      lastConnectedRoutes: Array.from(lastConnectedRoutes, ([environmentId, routeId]) => ({
        environmentId,
        routeId,
      })),
    });
    targetsByEnv.clear();
    for (const target of next.targets) {
      const routes = targetsByEnv.get(target.environmentId) ?? [];
      routes.push(target);
      targetsByEnv.set(target.environmentId, routes);
    }
    profiles.clear();
    for (const profile of next.profiles) profiles.set(profile.connectionId, profile);
    credentials.clear();
    for (const { connectionId, credential } of next.credentials)
      credentials.set(connectionId, credential);
    disabledEnvs.clear();
    for (const id of next.disabledEnvironmentIds) disabledEnvs.add(id);
    lastConnectedRoutes.clear();
    for (const entry of next.lastConnectedRoutes ?? [])
      lastConnectedRoutes.set(entry.environmentId, entry.routeId);
    pinnedEnvs.clear();
    for (const id of next.pinnedEnvironmentIds) pinnedEnvs.add(id);
  };
  const storage: InMemoryStorage = {
    targetsByEnv,
    disabledEnvs,
    pinnedEnvs,
    lastConnectedRoutes,
    profiles,
    credentials,
    shellCache,
    threadCache,
    serverConfigCache,
    vcsRefsCache,
    queryCache,
    cacheClears: [],
    ownedDataCleared,
    counters,
    makeLayer: () => {
      const targetStore = Layer.succeed(
        Persistence.ConnectionTargetStore,
        Persistence.ConnectionTargetStore.of({
          list: Effect.sync(() => {
            const all: Array<ConnectionTarget> = [];
            for (const routes of targetsByEnv.values()) {
              for (const route of routes) all.push(route);
            }
            return all;
          }),
          listDisabled: Effect.sync(() => Array.from(disabledEnvs)),
          listPinned: Effect.sync(() => Array.from(pinnedEnvs)),
          listLastConnectedRoutes: Effect.sync(() => new Map(lastConnectedRoutes)),
        }),
      );

      const registrationStore = Layer.succeed(
        Persistence.ConnectionRegistrationStore,
        Persistence.ConnectionRegistrationStore.of({
          register: Effect.fn("InMemoryRegistrationStore.register")(function* (
            registration,
            routes = [registration.target],
          ) {
            if (storage.beforeRegister !== undefined) {
              yield* storage.beforeRegister(registration, routes);
            }
            updateCatalog((document) =>
              registerConnectionInCatalog(document, registration, routes),
            );
          }),
          setRoutes: Effect.fn("InMemoryRegistrationStore.setRoutes")(function* (
            environmentId,
            routes,
            updates = [],
            preferredRouteId,
          ) {
            if (storage.beforeSetRoutes !== undefined) {
              yield* storage.beforeSetRoutes(environmentId, routes);
            }
            updateCatalog((document) =>
              setRoutesInCatalog(document, environmentId, routes, updates, preferredRouteId),
            );
          }),
          remove: Effect.fn("InMemoryRegistrationStore.remove")(function* (
            { environmentId },
            options,
          ) {
            if (storage.beforeRegistrationRemove !== undefined) {
              yield* storage.beforeRegistrationRemove(environmentId);
            }
            updateCatalog((document) =>
              removeConnectionFromCatalog(document, environmentId, options),
            );
          }),
          setEnabled: (id, enabled) =>
            Effect.sync(() =>
              updateCatalog((document) => setConnectionEnabledInCatalog(document, id, enabled)),
            ),
          setLabel: (id, label) =>
            Effect.sync(() =>
              updateCatalog((document) => setConnectionLabelInCatalog(document, id, label)),
            ),
          setLastConnectedRoute: (id, routeId) =>
            Effect.sync(() =>
              updateCatalog((document) => setLastConnectedRouteInCatalog(document, id, routeId)),
            ),
          setPinned: (id, pinned) =>
            Effect.sync(() =>
              updateCatalog((document) => setConnectionPinnedInCatalog(document, id, pinned)),
            ),
        }),
      );

      const profileStore = Layer.succeed(
        ConnectionProfileStore.ConnectionProfileStore,
        ConnectionProfileStore.make({
          get: (connectionId) =>
            Effect.sync(() => Option.fromNullishOr(profiles.get(connectionId))),
          put: (profile) =>
            Effect.sync(() => {
              profiles.set(profile.connectionId, profile);
            }),
          remove: (connectionId) =>
            Effect.sync(() => {
              profiles.delete(connectionId);
            }),
        }),
      );

      const credentialStore = Layer.succeed(
        ConnectionCredentialStore.ConnectionCredentialStore,
        ConnectionCredentialStore.make({
          get: (connectionId) =>
            Effect.sync(() => Option.fromNullishOr(credentials.get(connectionId))),
          put: Effect.fn("InMemoryCredentialStore.put")(function* (connectionId, credential) {
            if (storage.beforeCredentialPut !== undefined) {
              yield* storage.beforeCredentialPut(connectionId, credential);
            }
            credentials.set(connectionId, credential);
          }),
          remove: (connectionId) =>
            Effect.sync(() => {
              credentials.delete(connectionId);
            }),
        }),
      );

      const cacheStore = Layer.succeed(
        Persistence.EnvironmentCacheStore,
        Persistence.EnvironmentCacheStore.of({
          loadShell: (environmentId) =>
            Effect.sync(() => Option.fromNullishOr(shellCache.get(environmentId))),
          saveShell: Effect.fn("InMemoryCacheStore.saveShell")(
            function* (environmentId, snapshot, origin) {
              if (storage.beforeSaveShell !== undefined) {
                yield* storage.beforeSaveShell(environmentId, snapshot, origin);
              }
              counters.shellSaves += 1;
              shellCache.set(environmentId, {
                ...snapshot,
                ...(origin === undefined ? {} : { origin }),
              });
              storage.afterSaveShell?.(environmentId);
            },
          ),
          loadThread: Effect.fn("InMemoryCacheStore.loadThread")(
            function* (environmentId, threadId) {
              if (storage.beforeLoadThread !== undefined) {
                yield* storage.beforeLoadThread(environmentId, threadId);
              }
              counters.threadLoads += 1;
              return Option.fromNullishOr(threadCache.get(threadKey(environmentId, threadId)));
            },
          ),
          saveThread: (environmentId, snapshot) =>
            Effect.sync(() => {
              counters.threadSaves += 1;
              threadCache.set(threadKey(environmentId, snapshot.projection.thread.id), snapshot);
            }),
          saveThreadIfNewer: (environmentId, snapshot, wanted) =>
            Effect.sync(() => {
              const key = threadKey(environmentId, snapshot.projection.thread.id);
              const stored = threadCache.get(key);
              const sameLog =
                stored?.eventLogId === undefined ||
                snapshot.eventLogId === undefined ||
                stored.eventLogId === snapshot.eventLogId;
              if (
                !wanted() ||
                (sameLog && (stored?.snapshotSequence ?? -1) >= snapshot.snapshotSequence)
              )
                return false;
              counters.threadSaves += 1;
              threadCache.set(key, snapshot);
              return true;
            }),
          removeThread: (environmentId, threadId) =>
            Effect.sync(() => {
              counters.threadRemoves += 1;
              threadCache.delete(threadKey(environmentId, threadId));
            }),
          loadServerConfig: (environmentId) =>
            Effect.sync(() => Option.fromNullishOr(serverConfigCache.get(environmentId))),
          knownServerConfig: (environmentId) =>
            storage.serverConfigs?.knownServerConfig?.(environmentId) ?? Effect.undefined,
          keepServerConfigs: (environmentId) =>
            storage.serverConfigs?.keepServerConfigs?.(environmentId) ?? (() => {}),
          saveServerConfig: (environmentId, config) =>
            Effect.sync(() => {
              counters.serverConfigSaves += 1;
              serverConfigCache.set(environmentId, config);
            }),
          loadVcsRefs: (environmentId, cwd) =>
            Effect.sync(() => Option.fromNullishOr(vcsRefsCache.get(vcsKey(environmentId, cwd)))),
          saveVcsRefs: (environmentId, cwd, refs) =>
            Effect.sync(() => {
              vcsRefsCache.set(vcsKey(environmentId, cwd), refs);
            }),
          removeVcsRefs: (environmentId, cwd) =>
            Effect.sync(() => {
              vcsRefsCache.delete(vcsKey(environmentId, cwd));
            }),
          clearVcsRefs: (environmentId) =>
            Effect.sync(() => {
              counters.vcsRefsClears += 1;
              const prefix = `${environmentId}::`;
              for (const key of Array.from(vcsRefsCache.keys())) {
                if (key.startsWith(prefix)) vcsRefsCache.delete(key);
              }
            }),
          clear: (environmentId) =>
            Effect.sync(() => {
              storage.cacheClears.push(environmentId);
              shellCache.delete(environmentId);
              serverConfigCache.delete(environmentId);
              const prefix = `${environmentId}::`;
              for (const key of Array.from(threadCache.keys())) {
                if (key.startsWith(prefix)) threadCache.delete(key);
              }
              for (const key of Array.from(vcsRefsCache.keys())) {
                if (key.startsWith(prefix)) vcsRefsCache.delete(key);
              }
              for (const key of Array.from(queryCache.keys())) {
                if (key.startsWith(prefix)) queryCache.delete(key);
              }
            }),
        }),
      );

      const queryStore = Layer.succeed(EnvironmentQueryStore, {
        load: (environmentId, key) =>
          (storage.beforeLoadQuery?.(environmentId, key) ?? Effect.void).pipe(
            Effect.andThen(
              Effect.sync(() => Option.fromNullishOr(queryCache.get(queryKey(environmentId, key)))),
            ),
          ),
        save: (environmentId, key, payload) =>
          Effect.sync(() => {
            queryCache.set(queryKey(environmentId, key), payload);
          }),
      });

      const ownedDataCleanup = Layer.succeed(Persistence.EnvironmentOwnedDataCleanup, {
        clear: (environmentId) =>
          Effect.sync(() => {
            ownedDataCleared.push(environmentId);
          }),
      });

      return Layer.mergeAll(
        targetStore,
        registrationStore,
        profileStore,
        credentialStore,
        cacheStore,
        queryStore,
        ownedDataCleanup,
      );
    },
  };

  return storage;
};

export interface FakePlatform {
  readonly appState: ConnectionWakeups.AppStateSource & { readonly set: (state: string) => void };
  readonly storage: InMemoryStorage;
  readonly setNetworkStatus: (status: NetworkStatus) => Effect.Effect<void>;
  /** Crash the active connectivity change stream with a defect to verify self-healing resubscription. */
  readonly crashConnectivityStream: () => Effect.Effect<void>;
  readonly emitWakeup: (wakeup: ConnectionWakeups.ConnectionWakeup) => Effect.Effect<void>;
  readonly setPlatformRegistrations: (
    registrations: ReadonlyArray<PlatformConnectionRegistration>,
  ) => Effect.Effect<void>;
  readonly setPrimaryBearerToken: (token: string | null) => void;
  readonly ssh: {
    readonly disconnectCalls: Array<DesktopSshEnvironmentTarget>;
    readonly tunnelClaims: Array<boolean>;
    readonly prepareCalls: Array<{
      readonly connectionId: string;
      readonly expectedEnvironmentId: EnvironmentId;
      readonly target: DesktopSshEnvironmentTarget;
      readonly bearerToken: string | undefined;
    }>;
    setProvisionHandler: (
      handler: ClientCapabilities.SshEnvironmentGateway["Service"]["provision"],
    ) => void;
    setPrepareHandler: (
      handler: ClientCapabilities.SshEnvironmentGateway["Service"]["prepare"],
    ) => void;
  };
  readonly makeLayer: () => Layer.Layer<
    | Connectivity.Connectivity
    | ConnectionWakeups.ConnectionWakeups
    | PlatformConnectionSource.PlatformConnectionSource
    | ClientCapabilities.PrimaryEnvironmentAuth
    | ClientCapabilities.ClientPresentation
    | ClientCapabilities.SshEnvironmentGateway
    | SecureRandom.SecureRandom
    | Persistence.ConnectionTargetStore
    | Persistence.ConnectionRegistrationStore
    | Persistence.EnvironmentCacheStore
    | ConnectionProfileStore.ConnectionProfileStore
    | ConnectionCredentialStore.ConnectionCredentialStore,
    ConnectionAttemptError
  >;
}

/** Deterministic Random (returns 1.0 for max jitter) so backoff math is exact under TestClock. */
export const layerDeterministicRandom = Layer.succeed(Random.Random, {
  nextDoubleUnsafe: () => 1,
  nextIntUnsafe: () => 1,
});

export const makeFakePlatform = Effect.fn("ClientTestkit.makeFakePlatform")(function* (
  options: {
    readonly initialNetworkStatus?: NetworkStatus;
    readonly initialPlatformRegistrations?: ReadonlyArray<PlatformConnectionRegistration>;
    readonly clientMetadata?: ClientCapabilities.ClientPresentation["Service"]["metadata"];
    readonly storage?: InMemoryStorage;
  } = {},
) {
  const storage = options.storage ?? makeInMemoryStorage();
  const networkRef = yield* SubscriptionRef.make<NetworkStatus>(
    options.initialNetworkStatus ?? "online",
  );
  const connectivityEvents = yield* PubSub.unbounded<
    { readonly _tag: "status"; readonly status: NetworkStatus } | { readonly _tag: "crash" }
  >();
  let currentAppState = "active";
  const appStateListeners = new Set<(state: string) => void>();
  const appState: FakePlatform["appState"] = {
    current: () => currentAppState,
    onChange: (listener) => {
      appStateListeners.add(listener);
      return () => {
        appStateListeners.delete(listener);
      };
    },
    set: (next) => {
      currentAppState = next;
      for (const listener of Array.from(appStateListeners)) {
        listener(next);
      }
    },
  };
  const wakeupsPubSub = yield* PubSub.unbounded<ConnectionWakeups.ConnectionWakeup>();

  const platformRegistrationsRef = yield* SubscriptionRef.make<
    ReadonlyArray<PlatformConnectionRegistration>
  >(options.initialPlatformRegistrations ?? []);

  let primaryBearerToken: string | null = null;

  const disconnectCalls: Array<DesktopSshEnvironmentTarget> = [];
  const tunnelClaims: Array<boolean> = [];
  const prepareCalls: FakePlatform["ssh"]["prepareCalls"] = [];
  let provisionHandler: ClientCapabilities.SshEnvironmentGateway["Service"]["provision"] = () =>
    Effect.die(new Error("SSH provision handler not configured for this test"));
  let prepareHandler: ClientCapabilities.SshEnvironmentGateway["Service"]["prepare"] = () =>
    Effect.die(new Error("SSH prepare handler not configured for this test"));

  const clientMetadata = options.clientMetadata ?? {
    surface: "web",
    deviceType: "desktop",
    label: "Test Client",
    os: "macos",
  };

  const makeLayer: FakePlatform["makeLayer"] = () =>
    Layer.mergeAll(
      storage.makeLayer(),
      SecureRandom.layerWebCrypto,
      Connectivity.layer({
        status: SubscriptionRef.get(networkRef),
        changes: Stream.fromPubSub(connectivityEvents).pipe(
          Stream.mapEffect((event) =>
            event._tag === "crash"
              ? Effect.die(new Error("Connectivity stream crashed"))
              : Effect.succeed(event.status),
          ),
        ),
      }),
      ConnectionWakeups.layer({
        changes: Stream.fromPubSub(wakeupsPubSub),
        appState,
      }),
      Layer.succeed(
        PlatformConnectionSource.PlatformConnectionSource,
        PlatformConnectionSource.PlatformConnectionSource.of({
          registrations: SubscriptionRef.changes(platformRegistrationsRef),
        }),
      ),
      Layer.succeed(
        ClientCapabilities.PrimaryEnvironmentAuth,
        ClientCapabilities.PrimaryEnvironmentAuth.of({
          bearerToken: Effect.sync(() => Option.fromNullishOr(primaryBearerToken)),
        }),
      ),
      Layer.succeed(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({ metadata: clientMetadata }),
      ),
      Layer.succeed(
        ClientCapabilities.SshEnvironmentGateway,
        ClientCapabilities.SshEnvironmentGateway.of({
          provision: (target, expectedEnvironmentId) =>
            provisionHandler(target, expectedEnvironmentId),
          prepare: (input) => {
            prepareCalls.push({
              connectionId: input.connectionId,
              expectedEnvironmentId: input.expectedEnvironmentId,
              target: input.target,
              bearerToken: input.bearerToken,
            });
            return prepareHandler(input);
          },
          disconnect: (target) =>
            Effect.sync(() => {
              disconnectCalls.push(target);
            }),
        }),
      ),
    );

  return {
    appState,
    storage,
    setNetworkStatus: Effect.fn("FakePlatform.setNetworkStatus")(function* (status) {
      yield* SubscriptionRef.set(networkRef, status);
      yield* PubSub.publish(connectivityEvents, { _tag: "status", status });
    }),
    crashConnectivityStream: () => PubSub.publish(connectivityEvents, { _tag: "crash" }),
    emitWakeup: (wakeup) => PubSub.publish(wakeupsPubSub, wakeup),
    setPlatformRegistrations: (registrations) =>
      SubscriptionRef.set(platformRegistrationsRef, registrations),
    setPrimaryBearerToken: (token) => {
      primaryBearerToken = token;
    },
    ssh: {
      disconnectCalls,
      tunnelClaims,
      prepareCalls,
      setProvisionHandler: (handler) => {
        provisionHandler = handler;
      },
      setPrepareHandler: (handler) => {
        prepareHandler = handler;
      },
    },
    makeLayer,
  } satisfies FakePlatform;
});
