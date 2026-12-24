import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import { boundedSnapshotProjection } from "@supaterm/shared/orchestrationV2BoundedSnapshot";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";

import type { PreparedConnection } from "../connection/model.ts";
import {
  executeAuthenticatedEnvironmentHttpRequest,
  withOrchestrationProtocolHeader,
} from "./environmentHttpAuth.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";

const DEFAULT_BOUNDED_THREAD_SNAPSHOT_TIMEOUT_MS = 6_000;

export const fetchEnvironmentBoundedThreadSnapshot = Effect.fn(
  "clientRuntime.state.fetchEnvironmentBoundedThreadSnapshot",
)(function* (input: {
  readonly prepared: PreparedConnection;
  readonly threadId: ThreadId;
  readonly deferTurns?: boolean;
  readonly historyGap?: boolean;
  readonly timeoutMs?: number;
}) {
  const endpoint = {
    params: { threadId: input.threadId },
    query: {
      compactTurnItems: "1",
      dedupeBodies: "1",
      compactIds: "1",
      compactItemBodies: "1",
      pruneOffWindowMessages: "1",
      deferWork: "1",
      ...(input.deferTurns === false ? {} : { deferTurns: "1" }),
      ...(input.historyGap === true ? { historyGap: "1" } : {}),
    },
  };
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    ...input,
    group: "orchestration",
    url: (urls) => urls.threadBoundedSnapshot(endpoint),
    timeoutMs: input.timeoutMs ?? DEFAULT_BOUNDED_THREAD_SNAPSHOT_TIMEOUT_MS,
    request: ({ client, headers }) =>
      client.threadBoundedSnapshot({
        ...endpoint,
        headers: withOrchestrationProtocolHeader(headers),
      }),
  }).pipe(
    Effect.map(({ turnItemsOmitLocalVisible, ...snapshot }) => ({
      ...snapshot,
      projection: boundedSnapshotProjection({ ...snapshot, turnItemsOmitLocalVisible }),
    })),
  );
});

/**
 * Shared ThreadSnapshotLoader for clients that render progressive history.
 * Seeds from the bounded HTTP snapshot. A structured
 * EnvironmentResourceNotFoundError means missing. Other failures report
 * `unavailable` so the socket path remains a last resort for connectivity issues.
 */
export const layer: Layer.Layer<
  ThreadSnapshotLoader.ThreadSnapshotLoader,
  never,
  HttpClient.HttpClient
> = Layer.effect(
  ThreadSnapshotLoader.ThreadSnapshotLoader,
  Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;
    return ThreadSnapshotLoader.ThreadSnapshotLoader.of({
      load: Effect.fn("ThreadSnapshotLoader.load")(function (
        prepared: PreparedConnection,
        threadId: ThreadId,
        options?: ThreadSnapshotLoader.ThreadSnapshotLoadOptions,
      ) {
        return fetchEnvironmentBoundedThreadSnapshot({
          prepared,
          threadId,
          ...(options?.deferTurns === undefined ? {} : { deferTurns: options.deferTurns }),
          ...(options?.historyGap === undefined ? {} : { historyGap: options.historyGap }),
        }).pipe(
          Effect.map((bounded): ThreadSnapshotLoader.ThreadSnapshotLoadResult => ({
            _tag: "present",
            snapshot: {
              snapshotSequence: bounded.snapshotSequence,
              ...(bounded.eventLogId === undefined ? {} : { eventLogId: bounded.eventLogId }),
              projection: bounded.projection,
              latestLocalTurnOrdinal: bounded.latestLocalTurnOrdinal,
            },
            history: {
              historyCursor: bounded.historyCursor,
              hasMoreHistory: bounded.hasMoreHistory,
              latestLocalTurnOrdinal: bounded.latestLocalTurnOrdinal,
              ...(bounded.historyGapCursor === undefined
                ? {}
                : { historyGapCursor: bounded.historyGapCursor }),
            },
          })),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.catchTags({
            EnvironmentResourceNotFoundError: () =>
              Effect.logDebug(
                "Bounded thread snapshot not found over HTTP; treating the thread as deleted.",
              ).pipe(
                Effect.annotateLogs({ threadId }),
                Effect.as({
                  _tag: "missing",
                } satisfies ThreadSnapshotLoader.ThreadSnapshotLoadResult),
              ),
          }),
          Effect.catchCause((cause) =>
            Effect.logWarning(
              "Could not load the bounded thread snapshot over HTTP; using the socket snapshot instead.",
            ).pipe(
              Effect.annotateLogs({ threadId, cause: Cause.pretty(cause) }),
              Effect.as({
                _tag: "unavailable",
              } satisfies ThreadSnapshotLoader.ThreadSnapshotLoadResult),
            ),
          ),
        );
      }),
    });
  }),
);
