import {
  isListedThreadLineage,
  type OrchestrationV2ShellSnapshot,
} from "@supaterm/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as EnvironmentRegistry from "../connection/registry.ts";
import { type BearerRoute, prepareBackgroundHttp } from "../connection/resolver.ts";
import { connectionRouteId, connectionRouteKind, usableRoutes } from "../connection/routes.ts";
import { ConnectionTargetStore } from "../platform/persistence.ts";
import { EnvironmentShells } from "./environmentShells.ts";
import { EnvironmentThreads } from "./environmentThreads.ts";
import { backgroundPageSavedAtom } from "./idleThreadPages.ts";

export const BACKGROUND_REFRESH_INTERVAL_MINUTES = 30;

function changedConversations(
  previous: OrchestrationV2ShellSnapshot | undefined,
  snapshot: OrchestrationV2ShellSnapshot,
) {
  const before = new Map(previous?.threads.map((row) => [row.id, row]));
  return snapshot.threads
    .filter((row) => {
      if (
        !row.latestRunCompletedAt ||
        row.activeRunId ||
        row.doneOverride === "done" ||
        !isListedThreadLineage(row.lineage) ||
        row.delegatedFrom
      )
        return false;
      const held = before.get(row.id);
      return (
        !held ||
        held.latestRunId !== row.latestRunId ||
        !held.latestRunCompletedAt ||
        held.itemCount !== row.itemCount ||
        DateTime.toEpochMillis(row.latestRunCompletedAt) !==
          DateTime.toEpochMillis(held.latestRunCompletedAt)
      );
    })
    .sort(
      (left, right) =>
        DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
    );
}

export const refreshInBackground = Effect.fn("ClientState.refreshInBackground")(
  function* (atoms: AtomRegistry.AtomRegistry, resumeRelay: Effect.Effect<void>) {
    const ensureRelay = yield* Effect.cached(resumeRelay);
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const shells = yield* EnvironmentShells;
    const threads = yield* EnvironmentThreads;
    const storage = yield* ConnectionTargetStore;
    const lastRoutes = yield* storage.listLastConnectedRoutes;
    const enabled = [...(yield* SubscriptionRef.get(registry.entries)).values()].filter(
      (entry) => entry.enabled && !entry.unsupportedReason && !entry.serverUpdateRequired,
    );
    const summary = { updatedHosts: 0, savedPages: 0 };
    if (!enabled.length) return summary;
    const start =
      Math.floor(
        (yield* Clock.currentTimeMillis) / (BACKGROUND_REFRESH_INTERVAL_MINUTES * 60_000),
      ) % enabled.length;
    const hosts = [...enabled.slice(start), ...enabled.slice(0, start)].slice(0, 4);
    let remainingPages = 3;
    yield* Effect.forEach(
      hosts,
      (entry) =>
        Effect.gen(function* () {
          const environmentId = entry.target.environmentId;
          const current = () =>
            SubscriptionRef.getUnsafe(registry.entries).get(environmentId) === entry;
          const preferred = lastRoutes.get(environmentId);
          const routes = usableRoutes(entry)
            .filter((route): route is BearerRoute => route.target._tag === "BearerConnectionTarget")
            .sort(
              (a, b) =>
                Number(connectionRouteId(b.target) === preferred) -
                Number(connectionRouteId(a.target) === preferred),
            );
          for (const route of routes.slice(0, 2)) {
            if (!current()) return;
            const relay = connectionRouteKind(route) === "relay";
            if (relay) yield* ensureRelay;
            const prepared = yield* prepareBackgroundHttp(route).pipe(
              Effect.timeoutOption(relay ? "9 seconds" : "3 seconds"),
              Effect.orElseSucceed(() => Option.none()),
            );
            if (Option.isNone(prepared)) continue;
            const connection = prepared.value;
            if (!connection.descriptor.capabilities.shellIfChangedSince || !current()) return;
            const refreshed = yield* shells.refresh(connection, current);
            if (!refreshed) return;
            summary.updatedHosts++;
            if (!remainingPages) return;
            for (const row of changedConversations(refreshed.previous, refreshed.snapshot).slice(
              0,
              2,
            )) {
              if (!current() || !remainingPages) return;
              remainingPages--;
              const ref = { environmentId, threadId: row.id };
              const saved = yield* threads.saveLatestPage(ref, connection);
              if (saved === "saved") {
                summary.savedPages++;
                if (row.latestRunId)
                  atoms.set(backgroundPageSavedAtom, { ref, runId: row.latestRunId });
              }
            }
            return;
          }
        }).pipe(Effect.scoped, Effect.timeoutOption("15 seconds")),
      { concurrency: 2, discard: true },
    );
    return summary;
  },
  Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
);
