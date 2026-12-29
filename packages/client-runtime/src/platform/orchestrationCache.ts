import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  OrchestrationV2ShellSnapshotJson,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadProjectionJson,
} from "@supaterm/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const ORCHESTRATION_CACHE_SCHEMA_VERSION = 4 as const;
// Older caches may contain human turns that bypassed server history budgets.
// 7 can hold deferred-turn folds, which a client that reads only 5 would open as work-only folds.
export const ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION = 7 as const;

/**
 * The server run and omissions the cached rows synchronized with. Written only for rows that
 * finished a sync, so a cache from before it existed decodes and never resumes.
 */
export const ShellCacheOrigin = Schema.Struct({
  /** The server's `shellSyncGeneration`; a restarted server mints another. */
  generation: Schema.String,
  omitIdleSubagents: Schema.Boolean,
  omitOlderDone: Schema.Boolean,
  /** Epoch milliseconds of the authoritative snapshot; replay does not renew it. */
  snapshotAt: Schema.Number,
});
export type ShellCacheOrigin = typeof ShellCacheOrigin.Type;

export const StoredOrchestrationShellSnapshot = Schema.Struct({
  schemaVersion: Schema.Literal(ORCHESTRATION_CACHE_SCHEMA_VERSION),
  environmentId: EnvironmentId,
  snapshot: OrchestrationV2ShellSnapshotJson,
  origin: Schema.optionalKey(ShellCacheOrigin),
});

/** Version 3 can have missing thread groups that only a fresh snapshot will restore. */
export const legacyShellSnapshotFields = <Fields extends { readonly origin: unknown }>({
  origin: _origin,
  ...fields
}: Fields) => ({
  ...fields,
  schemaVersion: Schema.Literal(3).transform(ORCHESTRATION_CACHE_SCHEMA_VERSION),
});

const LegacyOrchestrationShellSnapshot = StoredOrchestrationShellSnapshot.mapFields(
  legacyShellSnapshotFields,
).pipe(Schema.decodeTo(Schema.toType(StoredOrchestrationShellSnapshot)));

export const ReadableOrchestrationShellSnapshot = Schema.Union([
  StoredOrchestrationShellSnapshot,
  LegacyOrchestrationShellSnapshot,
]);

export const StoredOrchestrationThreadSnapshot = Schema.Struct({
  // 5 predates deferred-turn folds, so it still reads.
  schemaVersion: Schema.Literals([5, ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION]),
  environmentId: EnvironmentId,
  threadId: ThreadId,
  snapshot: OrchestrationV2ThreadDetailSnapshot.mapFields((fields) => ({
    ...fields,
    projection: OrchestrationV2ThreadProjectionJson,
  })),
});

export function isNewerThreadSnapshot(
  snapshot: Pick<OrchestrationV2ThreadDetailSnapshot, "snapshotSequence" | "eventLogId">,
  sequence: number,
  eventLogId: string | undefined,
): boolean {
  const sameLog =
    eventLogId === undefined ||
    snapshot.eventLogId === undefined ||
    eventLogId === snapshot.eventLogId;
  return !sameLog || sequence < snapshot.snapshotSequence;
}

export function decodeOrDiscardOrchestrationCache<A, E, R, E2, R2>(
  decode: Effect.Effect<Option.Option<A>, E, R>,
  discard: Effect.Effect<void, E2, R2>,
) {
  return decode.pipe(Effect.catch(() => discard.pipe(Effect.as(Option.none<A>()))));
}
