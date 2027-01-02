import {
  type ConnectionCatalogEntry,
  type Wakeups,
  EnvironmentRegistry,
} from "@supaterm/client-runtime/connection";
import { EnvironmentRpcSubscriptionObserver, request } from "@supaterm/client-runtime/rpc";
import type { BackgroundScope, ClientActivityReportInput } from "@supaterm/contracts/background";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AppState } from "react-native";

import { whenLaunchQuietOnScreen } from "../lib/launchSettled";
import * as MobileStorage from "../persistence/mobile-storage";
import {
  observeMobileBackgroundActivitySubscription,
  onRetainedMobileBackgroundScopesChange,
  retainedMobileBackgroundScopes,
} from "./background-activity-scopes";

export const appState: Wakeups.AppStateSource = {
  current: () => AppState.currentState,
  onChange: (listener) => {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  },
};

const REPORT_INTERVAL_MS = 75_000;
const REPORT_TIMEOUT_MS = 15_000;
const LEASE_TTL_MS = 120_000;
const BASELINE_SCOPES: ReadonlyArray<BackgroundScope> = [{ type: "provider-status" }];

interface ReportTarget {
  readonly entry: ConnectionCatalogEntry;
  readonly generation: number | undefined;
}

function normalizeAppState(
  state: string | null | undefined,
): NonNullable<ClientActivityReportInput["appState"]> {
  if (state === "active" || state === "inactive" || state === "background") return state;
  return "unknown";
}

// Control Center, alerts, and the app switcher leave the app on screen as `inactive`.
function isForeground(state: string | null | undefined): boolean {
  return state === "active" || state === "inactive";
}

export const layerObserver = Layer.succeed(
  EnvironmentRpcSubscriptionObserver,
  EnvironmentRpcSubscriptionObserver.of({
    observe: observeMobileBackgroundActivitySubscription,
  }),
);

const layerReports = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const storage = yield* MobileStorage.MobileStorage;
    const clientId = yield* storage.loadOrCreateDeviceId.pipe(
      Effect.map((deviceId) => `mobile-${deviceId}`),
      Effect.orElseSucceed(() => "ephemeral-mobile-client"),
    );
    const reports = yield* FiberMap.make<EnvironmentId, void, never>();
    const changes = yield* Queue.sliding<void>(1);
    const pending = new Set<EnvironmentId>();
    const requestReport = (id: EnvironmentId) => {
      pending.add(id);
      Queue.offerUnsafe(changes, undefined);
    };
    const lifecycle = yield* Queue.sliding<void>(1);
    let appState = AppState.currentState;
    const targets = new Map<EnvironmentId, ReportTarget>();

    const report = Effect.fn("mobile.backgroundActivity.report")(function* (
      environmentId: EnvironmentId,
    ) {
      const entry = SubscriptionRef.getUnsafe(registry.entries).get(environmentId);
      if (!entry?.enabled) return;
      let generation: number | undefined;
      const foreground = isForeground(appState);
      for (const retry of [false, true]) {
        if (retry) yield* Effect.sleep("2 seconds");
        const state = yield* registry.state(environmentId).pipe(
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => undefined),
        );
        if (
          foreground !== isForeground(appState) ||
          SubscriptionRef.getUnsafe(registry.entries).get(environmentId) !== entry ||
          (state !== undefined && state.phase !== "connected") ||
          (retry && state?.generation !== generation)
        )
          return;
        generation = state?.generation;
        targets.set(environmentId, { entry, generation });
        const result = yield* registry
          .run(
            environmentId,
            request(WS_METHODS.serverReportClientActivity, {
              environmentId,
              clientId,
              clientKind: "mobile",
              visible: foreground,
              focused: foreground,
              recentlyInteracted: foreground,
              appState: normalizeAppState(appState),
              scopes: [...BASELINE_SCOPES, ...retainedMobileBackgroundScopes(environmentId)],
              ttlMs: LEASE_TTL_MS,
              observedAt: DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
            }),
          )
          .pipe(Effect.timeout(`${REPORT_TIMEOUT_MS} millis`), Effect.exit);
        if (Exit.isSuccess(result) || !foreground) return;
      }
    });

    const flush = Effect.fnUntraced(function* (all: boolean) {
      const ids = all ? SubscriptionRef.getUnsafe(registry.entries).keys() : [...pending];
      pending.clear();
      for (const id of ids) yield* FiberMap.run(reports, id, report(id));
    });

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const removeScopeListener = onRetainedMobileBackgroundScopesChange(requestReport);
        const subscription = AppState.addEventListener("change", (nextState) => {
          const changed = isForeground(appState) !== isForeground(nextState);
          appState = nextState;
          if (!changed) return;
          Queue.offerUnsafe(lifecycle, undefined);
        });
        return { removeScopeListener, subscription };
      }),
      ({ removeScopeListener, subscription }) =>
        Effect.sync(() => {
          removeScopeListener();
          subscription.remove();
        }),
    );
    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.tap((entries) =>
        Effect.sync(() => {
          for (const id of targets.keys()) {
            if (!entries.get(id)?.enabled) targets.delete(id);
          }
          for (const [id, entry] of entries) {
            if (entry.enabled && targets.get(id)?.entry !== entry) requestReport(id);
          }
        }),
      ),
      Stream.switchMap((entries) =>
        Stream.fromIterable(entries).pipe(
          Stream.filter(([, entry]) => entry.enabled),
          Stream.flatMap(
            ([environmentId]) =>
              registry.stateChanges(environmentId).pipe(
                Stream.map((state) => (state.phase === "connected" ? state.generation : undefined)),
                Stream.changes,
                Stream.tap((generation) =>
                  Effect.sync(() => {
                    const target = targets.get(environmentId);
                    if (generation === undefined) {
                      targets.delete(environmentId);
                    } else if (target?.generation !== generation) {
                      requestReport(environmentId);
                    }
                  }),
                ),
                Stream.catch(() => Stream.empty),
              ),
            { concurrency: "unbounded" },
          ),
        ),
      ),
      Stream.runDrain,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* Stream.fromQueue(changes).pipe(
      Stream.runForEach(() => Effect.sleep("250 millis").pipe(Effect.andThen(flush(false)))),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* Stream.fromQueue(lifecycle).pipe(
      Stream.runForEach(() => flush(true)),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* Effect.sleep(`${REPORT_INTERVAL_MS} millis`).pipe(
      Effect.andThen(Effect.suspend(() => (isForeground(appState) ? flush(true) : Effect.void))),
      Effect.forever,
      Effect.forkScoped({ startImmediately: true }),
    );
  }),
);

// Its first report goes to every machine at once. It asks hosts to keep work going for an app on
// screen, so one that is left before that has nothing to report.
export const layerReporter = Layer.effectDiscard(
  Effect.promise(whenLaunchQuietOnScreen).pipe(
    Effect.andThen(Layer.build(layerReports)),
    Effect.forkScoped,
  ),
);
