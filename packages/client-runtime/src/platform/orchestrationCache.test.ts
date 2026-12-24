import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  ReadableOrchestrationShellSnapshot,
  StoredOrchestrationShellSnapshot,
  decodeOrDiscardOrchestrationCache,
} from "./orchestrationCache.ts";
import { v2ShellSnapshot } from "../state/orchestrationV2TestFixtures.ts";

const environmentId = EnvironmentId.make("environment-cache-test");
const encodeStoredShellSnapshot = Schema.encodeSync(StoredOrchestrationShellSnapshot);
const decodeStoredShellSnapshotSync = Schema.decodeUnknownSync(ReadableOrchestrationShellSnapshot);

class TestCacheDecodeError extends Schema.TaggedError<TestCacheDecodeError>()(
  "TestCacheDecodeError",
  {
    message: Schema.String,
  },
) {}

describe("orchestration cache envelopes", () => {
  it.effect("discards V1-versioned cache envelopes after a decode failure", () =>
    Effect.gen(function* () {
      let discardCount = 0;
      const encodedShell = encodeStoredShellSnapshot({
        schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
        environmentId,
        snapshot: v2ShellSnapshot,
      });
      const decoded = Effect.try({
        try: () => decodeStoredShellSnapshotSync({ ...encodedShell, schemaVersion: 1 }),
        catch: (cause) => new TestCacheDecodeError({ message: String(cause) }),
      }).pipe(Effect.asSome);

      const result = yield* decodeOrDiscardOrchestrationCache(
        decoded,
        Effect.sync(() => {
          discardCount += 1;
        }),
      );

      expect(Option.isNone(result)).toBe(true);
      expect(discardCount).toBe(1);
    }),
  );

  it("keeps v3 shell rows for offline display and drops their resume origin", () => {
    const grouped = {
      ...v2ShellSnapshot,
      snapshotSequence: 42,
      threads: v2ShellSnapshot.threads.map((thread) => ({
        ...thread,
        group: { id: "pinned-pair", name: "Pinned pair" },
      })),
    };
    const written = encodeStoredShellSnapshot({
      schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
      environmentId,
      snapshot: grouped,
      origin: {
        generation: "before-thread-groups",
        omitIdleSubagents: true,
        omitOlderDone: true,
        snapshotAt: 1_000,
      },
    });
    const writtenByOlderClient = {
      ...written,
      schemaVersion: 3,
      snapshot: {
        ...written.snapshot,
        threads: written.snapshot.threads.map(({ group: _group, ...thread }) => thread),
      },
    };

    const legacy = decodeStoredShellSnapshotSync(writtenByOlderClient);
    expect(legacy.snapshot).toMatchObject({ ...v2ShellSnapshot, snapshotSequence: 42 });
    expect(legacy.snapshot.threads[0]?.group).toBeUndefined();
    expect(legacy.origin).toBeUndefined();
    expect(decodeStoredShellSnapshotSync(written)).toMatchObject({
      snapshot: grouped,
      origin: written.origin,
    });
  });
});
