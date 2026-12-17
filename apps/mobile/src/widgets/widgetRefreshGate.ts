import type { SupervisorConnectionState } from "@supaterm/client-runtime/connection";
import { sessionDeniesScope } from "@supaterm/client-runtime/state/session";
import type { AuthEnvironmentScope, AuthSessionState } from "@supaterm/contracts";
import type { AsyncResult } from "effect/reactivity";
import { createWidgetRefresher, WIDGET_REFRESH_INTERVAL } from "./subscriptionUsageSnapshot";

export function widgetScopeAccess(
  connection: SupervisorConnectionState | null,
  session: AsyncResult.AsyncResult<AuthSessionState, unknown>,
  scope: AuthEnvironmentScope,
) {
  const failure = connection?.lastFailure;
  if (
    (connection?.phase === "blocked" &&
      failure?.hop === "server" &&
      failure.reason === "authentication" &&
      failure.failureCause === "session_revoked") ||
    sessionDeniesScope(session, scope)
  )
    return "denied";
  if (connection?.phase !== "connected" || connection.heldOffline || session._tag === "Failure")
    return "offline";
  return session._tag === "Success" ? "granted" : "pending";
}

export interface WidgetPresenceTracker {
  readonly getSnapshot: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly refresh: () => Promise<boolean>;
}

interface WidgetInstallationProbe {
  readonly hasExpoWidgets: boolean;
  readonly platform: string;
  readonly checkAndroid?: (() => boolean) | undefined;
  readonly checkIos?: (() => Promise<boolean>) | undefined;
}

/**
 * Resolves whether a home-screen widget is installed.
 * Falls back to `true` when `ExpoWidgets` is present on an older native binary
 * without `hasInstalledWidget`, so OTA updates never break active widgets.
 */
export async function resolveWidgetInstalled(probe: WidgetInstallationProbe): Promise<boolean> {
  if (!probe.hasExpoWidgets) return false;
  if (probe.platform === "android") {
    if (probe.checkAndroid === undefined) return true;
    try {
      return probe.checkAndroid();
    } catch {
      return true;
    }
  }
  if (probe.platform === "ios") {
    if (probe.checkIos === undefined) return true;
    try {
      return await probe.checkIos();
    } catch {
      return true;
    }
  }
  return false;
}

export function createWidgetPresenceTracker(
  checkInstalled: () => Promise<boolean>,
): WidgetPresenceTracker {
  let installed = false;
  let latestGeneration = 0;
  const listeners = new Set<() => void>();

  const setInstalled = (next: boolean) => {
    if (next === installed) return;
    installed = next;
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => installed,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: async () => {
      const generation = ++latestGeneration;
      let next = installed;
      try {
        next = await checkInstalled();
      } catch {
        next = true;
      }
      if (generation === latestGeneration) {
        setInstalled(next);
      }
      return installed;
    },
  };
}

interface GatedSubscriptionUsageRefreshDeps<Id> {
  readonly isAppActive: () => boolean;
  readonly isCatalogReady: () => boolean;
  readonly getRefreshableEnvironments: () => readonly Id[];
  readonly refreshEnvironment: (id: Id) => Promise<unknown>;
  readonly subscribeCatalog: (onChange: () => void) => () => void;
  readonly subscribeEnvironments: (onChange: () => void) => () => void;
  readonly subscribeAppState: (onChange: () => void) => () => void;
  readonly widgetPresence: WidgetPresenceTracker;
  readonly intervalMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * Refreshes what a home-screen widget shows, only while that widget is
 * installed and the app is active.
 */
export function installGatedWidgetRefresh<Id>(
  deps: GatedSubscriptionUsageRefreshDeps<Id>,
): () => void {
  const intervalMs = deps.intervalMs ?? WIDGET_REFRESH_INTERVAL;
  const now = deps.now ?? Date.now;
  const refresh = createWidgetRefresher(deps.refreshEnvironment);
  let timer: ReturnType<typeof setInterval> | null = null;
  let wasActive = deps.isAppActive();
  let wasInstalled = deps.widgetPresence.getSnapshot();
  let pendingPresenceCheck: Promise<boolean> | null = null;
  let disposed = false;

  const stopTimer = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  };

  const update = () => {
    if (
      disposed ||
      pendingPresenceCheck !== null ||
      !deps.widgetPresence.getSnapshot() ||
      !deps.isAppActive() ||
      !deps.isCatalogReady()
    ) {
      return;
    }
    void refresh(deps.getRefreshableEnvironments(), now());
  };

  const syncTimerAndUpdate = () => {
    if (disposed) return;
    const installed = deps.widgetPresence.getSnapshot();
    if (installed && !wasInstalled) {
      refresh.resetCooldown();
    }
    wasInstalled = installed;
    const shouldPoll = pendingPresenceCheck === null && installed && deps.isAppActive();
    if (shouldPoll) {
      if (timer === null) {
        timer = setInterval(update, intervalMs);
      }
      update();
    } else {
      stopTimer();
    }
  };

  const runPresenceRefresh = () => {
    stopTimer();
    const check = deps.widgetPresence.refresh();
    pendingPresenceCheck = check;
    const onSettled = () => {
      if (disposed || pendingPresenceCheck !== check) return;
      pendingPresenceCheck = null;
      syncTimerAndUpdate();
    };
    void check.then(onSettled, onSettled);
  };

  const onAppStateChange = () => {
    if (disposed) return;
    const active = deps.isAppActive();
    const resumed = active && !wasActive;
    wasActive = active;
    if (resumed) {
      // Wait for widget presence before refreshing so removing a widget while backgrounded never fires a stale poll.
      runPresenceRefresh();
      return;
    }
    if (!active) {
      pendingPresenceCheck = null;
    }
    syncTimerAndUpdate();
  };

  let initializing = true;
  const unsubscribeCatalog = deps.subscribeCatalog(() => {
    if (!initializing) update();
  });
  const unsubscribeEnvironments = deps.subscribeEnvironments(() => {
    if (!initializing) update();
  });
  const unsubscribeAppState = deps.subscribeAppState(onAppStateChange);
  const unsubscribePresence = deps.widgetPresence.subscribe(syncTimerAndUpdate);
  initializing = false;

  if (wasActive) {
    runPresenceRefresh();
  } else {
    syncTimerAndUpdate();
  }

  return () => {
    disposed = true;
    pendingPresenceCheck = null;
    stopTimer();
    unsubscribeCatalog();
    unsubscribeEnvironments();
    unsubscribeAppState();
    unsubscribePresence();
  };
}

export function withWidgetBindings<Id>(presence: WidgetPresenceTracker) {
  let bindings = new Set<Id>();
  const listeners = new Set<() => void>();
  const getSnapshot = () => presence.getSnapshot() || bindings.size > 0;
  return {
    getSnapshot,
    refresh: async () => {
      await presence.refresh();
      return getSnapshot();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      const unsubscribe = presence.subscribe(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
    needs(id: Id) {
      return presence.getSnapshot() || bindings.has(id);
    },
    setBindings(next: readonly Id[]) {
      if (next.length === bindings.size && next.every((id) => bindings.has(id))) return;
      bindings = new Set(next);
      for (const listener of listeners) listener();
    },
  };
}
