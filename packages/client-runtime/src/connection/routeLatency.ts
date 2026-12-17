import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";

import type { ConnectionRoute } from "./catalog.ts";
import { leaseRouteOrigin, ROUTE_CHECK_TIMEOUT_MS } from "./driver.ts";
import type { ConnectionAttemptError } from "./model.ts";
import { routeHttpBaseUrl } from "./routes.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export type ConnectionRouteLatency =
  | { readonly status: "reachable"; readonly latencyMs: number }
  | { readonly status: "unreachable" }
  | { readonly status: "unmeasured" };

const LATENCY_SAMPLES = 3;

/**
 * Checks direct addresses without credentials; SSH uses only an already active session.
 * Reports the fastest of a few samples so socket and tunnel setup do not count as latency.
 */
export const measureConnectionRouteLatency = Effect.fn("connection.measureRouteLatency")(
  function* (input: {
    readonly route: ConnectionRoute;
    readonly preparedOrigin?: string | undefined;
    readonly sshProbe?: Effect.Effect<void, ConnectionAttemptError>;
  }) {
    const httpBaseUrl = routeHttpBaseUrl(input.route);
    if (httpBaseUrl === null && input.sshProbe === undefined) {
      return { status: "unmeasured" } as const;
    }
    const environmentId = input.route.target.environmentId;
    const check =
      httpBaseUrl === null
        ? Option.some(
            input.sshProbe!.pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            ),
          )
        : yield* (
            input.preparedOrigin === undefined
              ? leaseRouteOrigin(input.route, httpBaseUrl)
              : Effect.succeed(input.preparedOrigin)
          ).pipe(
            Effect.map((origin) =>
              Option.some(
                fetchRemoteEnvironmentDescriptor({
                  httpBaseUrl: origin,
                  timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
                }).pipe(
                  Effect.map((descriptor) => descriptor.environmentId === environmentId),
                  Effect.orElseSucceed(() => false),
                  Effect.provideService(FetchHttpClient.RequestInit, {
                    cache: "no-store",
                    credentials: "omit",
                  }),
                ),
              ),
            ),
            Effect.timeoutOrElse({
              duration: ROUTE_CHECK_TIMEOUT_MS,
              orElse: () => Effect.succeedNone,
            }),
            Effect.orElseSucceed(Option.none),
          );
    if (Option.isNone(check)) return { status: "unreachable" } as const;
    let fastestMs = Number.POSITIVE_INFINITY;
    for (let sample = 0; sample < LATENCY_SAMPLES; sample++) {
      const [duration, answered] = yield* check.value.pipe(
        Effect.timeoutOrElse({
          duration: ROUTE_CHECK_TIMEOUT_MS,
          orElse: () => Effect.succeed(false),
        }),
        Effect.timed,
      );
      if (!answered) break;
      fastestMs = Math.min(fastestMs, Duration.toMillis(duration));
    }
    return fastestMs === Number.POSITIVE_INFINITY
      ? ({ status: "unreachable" } as const)
      : ({ status: "reachable", latencyMs: Math.round(fastestMs) } as const);
  },
  Effect.scoped,
);

export function connectionRouteLatencyLabel(
  latency: ConnectionRouteLatency | null,
  resolve: M = mSource,
): string {
  if (latency === null) return resolve(msg("Checking…"));
  switch (latency.status) {
    case "reachable":
      return resolve(msg`${{ latency: latency.latencyMs }} ms`);
    case "unreachable":
      return resolve(msg("Unreachable"));
    case "unmeasured":
      return resolve(msg("Not measured"));
  }
}
