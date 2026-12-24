import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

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

/** Reports the fastest of a few samples so one cold socket or tunnel does not set the reading. */
const sampleRouteLatency = Effect.fn("connection.sampleRouteLatency")(function* <E, R>(
  probe: Effect.Effect<boolean, E, R>,
) {
  let fastestMs = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < LATENCY_SAMPLES; sample++) {
    const [duration, answered] = yield* probe.pipe(
      Effect.orElseSucceed(() => false),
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
});

/** Checks direct addresses without credentials; SSH uses only an already active session. */
export const measureConnectionRouteLatency = Effect.fn("connection.measureRouteLatency")(
  function* (input: {
    readonly route: ConnectionRoute;
    readonly preparedOrigin?: string | undefined;
    readonly sshProbe?: Effect.Effect<void, ConnectionAttemptError>;
  }) {
    const httpBaseUrl = routeHttpBaseUrl(input.route);
    if (httpBaseUrl === null) {
      return input.sshProbe === undefined
        ? ({ status: "unmeasured" } as const)
        : yield* sampleRouteLatency(input.sshProbe.pipe(Effect.as(true)));
    }
    const origin =
      input.preparedOrigin ??
      (yield* leaseRouteOrigin(input.route, httpBaseUrl).pipe(
        Effect.timeout(ROUTE_CHECK_TIMEOUT_MS),
      ));
    const environmentId = input.route.target.environmentId;
    return yield* sampleRouteLatency(
      fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: origin,
        timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
      }).pipe(
        Effect.map((descriptor) => descriptor.environmentId === environmentId),
        Effect.provideService(FetchHttpClient.RequestInit, {
          cache: "no-store",
          credentials: "omit",
        }),
      ),
    );
  },
  Effect.scoped,
  Effect.orElseSucceed((): ConnectionRouteLatency => ({ status: "unreachable" })),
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
