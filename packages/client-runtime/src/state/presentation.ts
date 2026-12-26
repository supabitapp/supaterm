import type { MarkedText } from "../errors/translatable.ts";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import {
  resolveEnvironmentMachineKind,
  type ServerConfig,
  type ServerProvider,
} from "@supaterm/contracts/server";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import { AVAILABLE_CONNECTION_STATE, type SupervisorConnectionState } from "../connection/model.ts";
import {
  connectionCatalogDisplayUrl,
  presentConnectionState,
  type EnvironmentConnectionPhase,
  type EnvironmentConnectionPresentation,
  type EnvironmentPresentation,
  type EnvironmentServerConfig,
} from "../connection/presentation.ts";
import { scopeThreadRef, scopedThreadKey } from "../environment/scoped.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";

function mapsEqual<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  const leftIter = left.entries();
  const rightIter = right.entries();
  for (let index = 0; index < left.size; index += 1) {
    const leftEntry = leftIter.next().value!;
    const rightEntry = rightIter.next().value!;
    if (leftEntry[0] !== rightEntry[0] || leftEntry[1] !== rightEntry[1]) {
      return false;
    }
  }
  return true;
}

/** Places pinned environments ahead of unpinned ones while keeping each group's relative order. */
export function orderPinnedEnvironmentsFirst<T>(
  items: ReadonlyArray<T>,
  isPinned: (item: T) => boolean,
): ReadonlyArray<T> {
  let sawUnpinned = false;
  let needsReorder = false;
  for (const item of items) {
    if (isPinned(item)) {
      if (sawUnpinned) {
        needsReorder = true;
        break;
      }
    } else {
      sawUnpinned = true;
    }
  }
  if (!needsReorder) {
    return items;
  }
  const pinned: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (isPinned(item)) pinned.push(item);
    else rest.push(item);
  }
  return [...pinned, ...rest];
}

function orderedCatalogEntries(
  entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
): ReadonlyArray<readonly [EnvironmentId, ConnectionCatalogEntry]> {
  return orderPinnedEnvironmentsFirst([...entries.entries()], ([, entry]) => entry.pinned === true);
}

function sameConnection(
  left: EnvironmentConnectionPresentation,
  right: EnvironmentConnectionPresentation,
): boolean {
  return (
    left.phase === right.phase &&
    left.isError === right.isError &&
    left.error === right.error &&
    left.traceId === right.traceId
  );
}

function sameRouteIds(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((routeId, index) => right[index] === routeId);
}

function withoutProviders(
  config: ServerConfig | null,
  previous: EnvironmentServerConfig | null,
): EnvironmentServerConfig | null {
  if (config === null) {
    return null;
  }
  const { providers: _providers, ...next } = config;
  if (previous === null) {
    return next;
  }
  const keys = Object.keys(next) as Array<keyof EnvironmentServerConfig>;
  return keys.length === Object.keys(previous).length &&
    keys.every((key) => key in previous && previous[key] === next[key])
    ? previous
    : next;
}

export interface EnvironmentPresentationWithProviders extends Omit<
  EnvironmentPresentation,
  "serverConfig"
> {
  readonly serverConfig: ServerConfig | null;
}

export function createEnvironmentPresentationAtoms<E>(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly stateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<SupervisorConnectionState, E>>;
  readonly serverConfigValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
}) {
  const presentationAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const entry = get(input.catalogValueAtom).entries.get(environmentId);
      if (entry === undefined) {
        return null;
      }
      const state = AsyncResult.getOrElse(
        get(input.stateAtom(environmentId)),
        () => AVAILABLE_CONNECTION_STATE,
      );
      const previous = Option.getOrNull(get.self<EnvironmentPresentation | null>());
      // The supervisor never publishes this placeholder; an enabled one starts out connecting.
      const connection: EnvironmentConnectionPresentation =
        entry.unsupportedReason !== undefined
          ? { phase: "unsupported", isError: true, error: entry.unsupportedReason, traceId: null }
          : state === AVAILABLE_CONNECTION_STATE && entry.enabled
            ? { phase: "connecting", error: null, traceId: null }
            : presentConnectionState(state);
      const next = {
        entry,
        connection:
          previous !== null && sameConnection(previous.connection, connection)
            ? previous.connection
            : connection,
        serverConfig: withoutProviders(
          get(input.serverConfigValueAtom(environmentId)),
          previous?.serverConfig ?? null,
        ),
        refusedRouteIds:
          previous !== null && sameRouteIds(previous.refusedRouteIds, state.refusedRouteIds)
            ? previous.refusedRouteIds
            : state.refusedRouteIds,
      } satisfies EnvironmentPresentation;
      return previous !== null &&
        previous.entry === next.entry &&
        previous.connection === next.connection &&
        previous.serverConfig === next.serverConfig &&
        previous.refusedRouteIds === next.refusedRouteIds
        ? previous
        : next;
    }).pipe(Atom.withLabel(`environment-presentation:${environmentId}`)),
  );

  const connectionPhaseAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(presentationAtom(environmentId))?.connection.phase),
  );

  const connectionAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(presentationAtom(environmentId))?.connection ?? null),
  );

  let previous: ReadonlyMap<EnvironmentId, EnvironmentPresentation> = new Map();
  const presentationsAtom = Atom.make((get) => {
    const next = new Map<EnvironmentId, EnvironmentPresentation>();
    for (const [environmentId] of orderedCatalogEntries(get(input.catalogValueAtom).entries)) {
      const presentation = get(presentationAtom(environmentId));
      if (presentation !== null) {
        next.set(environmentId, presentation);
      }
    }
    if (mapsEqual(previous, next)) {
      return previous;
    }
    previous = next;
    return previous;
  }).pipe(Atom.withLabel("environment-presentations"));

  // Enabled environments only, like the full server-configs map, but without providers, so
  // capability checks on every sidebar row and markdown link skip provider status pushes.
  const serverConfigsAtom = Atom.make((get) => {
    const next = new Map<EnvironmentId, EnvironmentServerConfig>();
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const serverConfig = get(presentationAtom(environmentId))?.serverConfig;
      if (serverConfig != null) {
        next.set(environmentId, serverConfig);
      }
    }
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentServerConfig>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-server-configs-without-providers"));

  const providersByEnvironmentAtom = Atom.make((get) => {
    const next = new Map<EnvironmentId, ReadonlyArray<ServerProvider>>();
    for (const environmentId of get(input.catalogValueAtom).entries.keys()) {
      const providers = get(input.serverConfigValueAtom(environmentId))?.providers;
      if (providers !== undefined) {
        next.set(environmentId, providers);
      }
    }
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-providers"));

  // Enabled environments only, like serverConfigsAtom: a disabled connection keeps its cached
  // config, and its accounts would otherwise count in usage limits. Usage limits ride on provider
  // statuses, so these surfaces rebuild on every push by design.
  const presentationsWithProvidersAtom = Atom.make((get) => {
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentPresentationWithProviders>>(),
    );
    const next = new Map<EnvironmentId, EnvironmentPresentationWithProviders>();
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const presentation = get(presentationAtom(environmentId));
      if (presentation === null) continue;
      const serverConfig = get(input.serverConfigValueAtom(environmentId));
      const prior = previous?.get(environmentId);
      next.set(
        environmentId,
        prior !== undefined &&
          prior.entry === presentation.entry &&
          prior.connection === presentation.connection &&
          prior.refusedRouteIds === presentation.refusedRouteIds &&
          prior.serverConfig === serverConfig
          ? prior
          : { ...presentation, serverConfig },
      );
    }
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-presentations-with-providers"));

  return {
    presentationAtom,
    connectionAtom,
    connectionPhaseAtom,
    presentationsAtom,
    serverConfigsAtom,
    providersByEnvironmentAtom,
    presentationsWithProvidersAtom,
  };
}

export interface EnvironmentConnectionSummary {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly displayUrl: string;
  readonly isEnabled: boolean;
  readonly isPinned: boolean;
  readonly connectionState: EnvironmentConnectionPhase;
  readonly connectionError: string | null;
  /** `connectionError` as marked text; display sites resolve it with `resolveMarkedText`. */
  readonly i18nConnectionError?: MarkedText;
  readonly connectionErrorTraceId: string | null;
  readonly isExpectedOffline?: boolean;
}

const NO_ENVIRONMENT_IDS: ReadonlySet<EnvironmentId> = new Set();

export function leftOutEnvironmentIds(
  environments: ReadonlyArray<EnvironmentConnectionSummary>,
  offline: ReadonlySet<EnvironmentId> = NO_ENVIRONMENT_IDS,
): ReadonlySet<EnvironmentId> {
  const leftOut = new Set<EnvironmentId>();
  let hasAlternative = false;
  for (const { isEnabled, isExpectedOffline, environmentId, connectionState } of environments) {
    if (!isEnabled || connectionState === "error" || connectionState === "unsupported") continue;
    if (isExpectedOffline || offline.has(environmentId)) {
      leftOut.add(environmentId);
    } else if (
      connectionState === "connected" ||
      connectionState === "connecting" ||
      connectionState === "reconnecting"
    ) {
      hasAlternative = true;
    }
  }
  return hasAlternative && leftOut.size > 0 ? leftOut : NO_ENVIRONMENT_IDS;
}

export function projectEnvironmentConnectionSummary(
  environmentId: EnvironmentId,
  environment: EnvironmentPresentation,
): EnvironmentConnectionSummary {
  return {
    environmentId,
    environmentLabel: environment.entry.target.label,
    displayUrl: connectionCatalogDisplayUrl(environment.entry) ?? "",
    isEnabled: environment.entry.enabled,
    isPinned: environment.entry.pinned === true,
    connectionState: environment.connection.phase,
    connectionError: environment.connection.error,
    ...(environment.connection.i18nError === undefined
      ? {}
      : { i18nConnectionError: environment.connection.i18nError }),
    connectionErrorTraceId: environment.connection.traceId,
    isExpectedOffline:
      environment.serverConfig?.environment.alwaysOn === false &&
      (environment.connection.phase === "connecting" ||
        environment.connection.phase === "reconnecting"),
  };
}

/** How long a disconnected environment retries before it counts as offline, so restarts and blips keep its threads. */
export const OFFLINE_ENVIRONMENT_GRACE_MS = 60_000;

const NOTHING_SAVED = Atom.make<ReadonlySet<EnvironmentId> | null>(null);

type OfflineEnvironmentTracking =
  | { readonly _tag: "Connected" }
  | {
      readonly _tag: "Disconnected";
      readonly since: number;
      readonly connectedThisSession: boolean;
      readonly offline: boolean;
    };

const CONNECTED: OfflineEnvironmentTracking = { _tag: "Connected" };

function sameEnvironmentIds(
  left: ReadonlySet<EnvironmentId>,
  right: ReadonlySet<EnvironmentId>,
): boolean {
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/** The threads a list keeps while it hides offline environments. The open thread's row stays. */
export function withoutOfflineEnvironmentThreads<
  T extends { readonly environmentId: EnvironmentId; readonly id: ThreadId },
>(
  threads: ReadonlyArray<T>,
  offlineEnvironmentIds: ReadonlySet<EnvironmentId>,
  openThreadKey: string | null,
): ReadonlyArray<T> {
  if (offlineEnvironmentIds.size === 0) return threads;
  return threads.filter(
    (thread) =>
      !offlineEnvironmentIds.has(thread.environmentId) ||
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === openThreadKey,
  );
}

export function createEnvironmentSummaryAtoms(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly presentationAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentPresentation | null>;
  /** The offline set the last session saved; null until it loads. Only its first loaded value is read. */
  readonly savedOfflineEnvironmentIdsAtom?: Atom.Atom<ReadonlySet<EnvironmentId> | null>;
}) {
  const savedOfflineEnvironmentIdsAtom = input.savedOfflineEnvironmentIdsAtom ?? NOTHING_SAVED;
  // Frozen once loaded, so this session's own saves never feed back into offline tracking.
  const launchOfflineEnvironmentIdsAtom = Atom.make(
    (get): ReadonlySet<EnvironmentId> | null =>
      Option.getOrNull(get.self<ReadonlySet<EnvironmentId> | null>()) ??
      get(savedOfflineEnvironmentIdsAtom),
  ).pipe(Atom.keepAlive);
  const environmentIdsAtom = Atom.make((get) => {
    const next = orderedCatalogEntries(get(input.catalogValueAtom).entries).map(
      ([environmentId]) => environmentId,
    );
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentId>>());
    return previous !== null &&
      previous.length === next.length &&
      next.every((id, index) => id === previous[index])
      ? previous
      : next;
  });
  const identitiesAtom = Atom.make((get) => {
    const next = orderedCatalogEntries(get(input.catalogValueAtom).entries).map(
      ([environmentId, entry]) => ({
        environmentId,
        label: entry.target.label,
      }),
    );
    const previous = Option.getOrNull(
      get.self<ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>>(),
    );
    return previous !== null &&
      previous.length === next.length &&
      next.every(
        (value, index) =>
          value.environmentId === previous[index]?.environmentId &&
          value.label === previous[index]?.label,
      )
      ? previous
      : next;
  });
  const environmentAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const presentation = get(input.presentationAtom(environmentId));
      if (presentation === null) return null;
      const next = projectEnvironmentConnectionSummary(environmentId, presentation);
      const previous = Option.getOrNull(get.self<EnvironmentConnectionSummary | null>());
      if (
        previous !== null &&
        previous.environmentId === next.environmentId &&
        previous.environmentLabel === next.environmentLabel &&
        previous.displayUrl === next.displayUrl &&
        previous.isEnabled === next.isEnabled &&
        previous.isPinned === next.isPinned &&
        previous.connectionState === next.connectionState &&
        previous.connectionError === next.connectionError &&
        previous.connectionErrorTraceId === next.connectionErrorTraceId &&
        previous.isExpectedOffline === next.isExpectedOffline
      )
        return previous;
      return next;
    }),
  );
  const environmentsAtom = Atom.make((get) => {
    const next: Array<EnvironmentConnectionSummary> = [];
    for (const [environmentId] of orderedCatalogEntries(get(input.catalogValueAtom).entries)) {
      const environment = get(environmentAtom(environmentId));
      if (environment !== null) next.push(environment);
    }
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentConnectionSummary>>());
    return previous !== null &&
      previous.length === next.length &&
      next.every((value, index) => value === previous[index])
      ? previous
      : next;
  }).pipe(Atom.withLabel("environment-connection-summaries"));
  const connectedEnvironmentIdsAtom = Atom.make((get) => {
    const next = get(environmentIdsAtom).filter(
      (id) => get(environmentAtom(id))?.connectionState === "connected",
    );
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentId>>());
    return previous !== null &&
      previous.length === next.length &&
      next.every((id, index) => id === previous[index])
      ? previous
      : next;
  });
  const offlineEnvironmentAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): OfflineEnvironmentTracking | null => {
      const connectionState = get(environmentAtom(environmentId))?.connectionState;
      if (connectionState === undefined) return null;
      if (connectionState === "connected") return CONNECTED;
      // oxlint-disable-next-line effecttsgo/global-date -- Atoms run outside an Effect runtime.
      const now = Date.now();
      const previous = Option.getOrNull(get.self<OfflineEnvironmentTracking | null>());
      const since = previous?._tag === "Disconnected" ? previous.since : now;
      const connectedThisSession =
        previous?._tag === "Connected" ||
        (previous?._tag === "Disconnected" && previous.connectedThisSession);
      // Retrying cannot fix a blocked connection, and the last session already waited out the
      // grace period of an environment it saved as offline.
      const remainingMs =
        connectionState === "error" ||
        connectionState === "unsupported" ||
        (!connectedThisSession && get(launchOfflineEnvironmentIdsAtom)?.has(environmentId))
          ? 0
          : since + OFFLINE_ENVIRONMENT_GRACE_MS - now;
      if (remainingMs > 0) {
        // oxlint-disable-next-line effecttsgo/global-timers -- Mirrors `Atom.withRefresh`, outside an Effect runtime.
        const handle = setTimeout(() => get.refreshSelf(), remainingMs);
        get.addFinalizer(() => clearTimeout(handle));
      }
      return { _tag: "Disconnected", since, connectedThisSession, offline: remainingMs <= 0 };
    }),
  );
  // Kept mounted and eager, so the grace period runs and reconnects reset it while no list is open.
  const offlineEnvironmentIdsAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
    const next = new Set(
      get(environmentIdsAtom).filter((id) => {
        const tracking = get(offlineEnvironmentAtom(id));
        return tracking?._tag === "Disconnected" && tracking.offline;
      }),
    );
    const previous = Option.getOrNull(get.self<ReadonlySet<EnvironmentId>>());
    if (next.size === 0) return NO_ENVIRONMENT_IDS;
    return previous !== null && sameEnvironmentIds(previous, next) ? previous : next;
  }).pipe(Atom.keepAlive, Atom.setLazy(false));
  // Platform environments register after the catalog loads, so saved IDs it does not list yet stay saved.
  const offlineEnvironmentIdsToSaveAtom = Atom.make((get): ReadonlySet<EnvironmentId> | null => {
    const launch = get(launchOfflineEnvironmentIdsAtom);
    const catalog = get(input.catalogValueAtom);
    if (launch === null || !catalog.isReady) return null;
    return new Set([
      ...[...launch].filter((id) => !catalog.entries.has(id)),
      ...get(offlineEnvironmentIdsAtom),
    ]);
  });
  /** Saves the offline set each time it changes. A failed save waits for the next change. */
  const rememberOfflineEnvironments = (
    registry: AtomRegistry.AtomRegistry,
    save: (environmentIds: ReadonlyArray<EnvironmentId>) => void,
  ) => {
    let saved: ReadonlySet<EnvironmentId> | null = null;
    return registry.subscribe(
      offlineEnvironmentIdsToSaveAtom,
      (next) => {
        if (next === null) return;
        const current = saved ?? registry.get(launchOfflineEnvironmentIdsAtom);
        if (current !== null && sameEnvironmentIds(current, next)) return;
        saved = next;
        save([...next]);
      },
      { immediate: true },
    );
  };
  const machineByIdAtom = Atom.make((get) => {
    const next = new Map(
      get(environmentIdsAtom).map(
        (environmentId) =>
          [
            environmentId,
            resolveEnvironmentMachineKind(
              get(input.presentationAtom(environmentId))?.serverConfig ?? null,
            ),
          ] as const,
      ),
    );
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentMachineKind>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  });
  const pullRequestsSupportedAtom = Atom.make((get) =>
    get(environmentIdsAtom).some(
      (environmentId) => get(input.presentationAtom(environmentId))?.serverConfig != null,
    ),
  );
  const issuesSupportedAtom = Atom.make((get) =>
    get(environmentIdsAtom).some(
      (environmentId) =>
        get(input.presentationAtom(environmentId))?.serverConfig?.environment.capabilities
          .issues === true,
    ),
  );
  return {
    environmentIdsAtom,
    connectedEnvironmentIdsAtom,
    offlineEnvironmentIdsAtom,
    rememberOfflineEnvironments,
    identitiesAtom,
    environmentsAtom,
    machineByIdAtom,
    pullRequestsSupportedAtom,
    issuesSupportedAtom,
  };
}
