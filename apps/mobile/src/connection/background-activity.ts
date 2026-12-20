import {
  type ConnectionCatalogEntry,
  EnvironmentRegistry,
} from "@supaterm/client-runtime/connection";
import { EnvironmentRpcSubscriptionObserver, request } from "@supaterm/client-runtime/rpc";
import {
  type BackgroundScope,
  type ClientActivityReportInput,
  type EnvironmentId,
  WS_METHODS,
} from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AppState } from "react-native";

import * as MobileStorage from "../persistence/mobile-storage";
import {
  observeMobileBackgroundActivitySubscription,
  onRetainedMobileBackgroundScopesChange,
  retainedMobileBackgroundScopes,
} from "./background-activity-scopes";

const REPORT_INTERVAL_MS = 75_000;
// Shorter than the interval, so a report that never settles cannot hold up the next one.
const REPORT_TIMEOUT_MS = 15_000;
const LEASE_TTL_MS = 120_000;
const BASELINE_SCOPES: ReadonlyArray<BackgroundScope> = [{ type: "provider-status" }];

interface ReportAttempt {
  readonly entry: ConnectionCatalogEntry;
  generation: number | undefined;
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

export const layerReporter = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const storage = yield* MobileStorage.MobileStorage;
    const clientId = yield* storage.loadOrCreateDeviceId.pipe(
      Effect.map((deviceId) => `mobile-${deviceId}`),
      Effect.orElseSucceed(() => "ephemeral-mobile-client"),
    );
    const scope = yield* Effect.scope;
    const changes = yield* Queue.sliding<void>(1);
    const pending = new Set<EnvironmentId>();
    const requestReport = (id: EnvironmentId) => {
      pending.add(id);
      Queue.offerUnsafe(changes, undefined);
    };
    const lifecycle = yield* Queue.sliding<void>(1);
    let appState = AppState.currentState;
    const attempts = new Map<EnvironmentId, ReportAttempt>();

    const report = Effect.fn("mobile.backgroundActivity.report")(function* (
      environmentId: EnvironmentId,
    ) {
      const entry = SubscriptionRef.getUnsafe(registry.entries).get(environmentId);
      if (!entry?.enabled) return;
      const attempt: ReportAttempt = { entry, generation: undefined };
      attempts.set(environmentId, attempt);
      const foreground = isForeground(appState);
      for (const retry of [false, true]) {
        if (retry) {
          yield* Effect.sleep("2 seconds");
          if (attempts.get(environmentId) !== attempt || !isForeground(appState)) return;
        }
        const state = yield* registry.state(environmentId).pipe(
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => undefined),
        );
        if (
          attempts.get(environmentId) !== attempt ||
          foreground !== isForeground(appState) ||
          SubscriptionRef.getUnsafe(registry.entries).get(environmentId) !== entry ||
          (state !== undefined && state.phase !== "connected") ||
          (retry && state?.generation !== attempt.generation)
        )
          return;
        attempt.generation = state?.generation;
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
      for (const id of ids)
        yield* report(id).pipe(Effect.forkIn(scope, { startImmediately: true }));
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
          for (const id of attempts.keys()) {
            if (!entries.get(id)?.enabled) attempts.delete(id);
          }
          for (const [id, entry] of entries) {
            if (entry.enabled && attempts.get(id)?.entry !== entry) requestReport(id);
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
                    const attempt = attempts.get(environmentId);
                    if (generation === undefined) {
                      attempts.delete(environmentId);
                    } else if (attempt?.generation !== generation) {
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
