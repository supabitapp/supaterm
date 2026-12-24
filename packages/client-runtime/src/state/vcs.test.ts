import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { VcsListRefsResult } from "@supaterm/contracts/git";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Persistence from "../platform/persistence.ts";
import { commitVcsRefsRefresh } from "./vcs.ts";
import {
  invalidateVcsRefsIfChanged,
  vcsRefsCacheStateAtom,
  vcsRefsLiveRevisionAtom,
} from "./vcsRefInvalidation.ts";
import { makeInMemoryStorage } from "../../testkit/FakePlatform.ts";
const TARGET = { environmentId: EnvironmentId.make("environment-1") };
const CACHED_REFS: VcsListRefsResult = {
  refs: [
    {
      name: "main",
      current: true,
      isDefault: true,
      worktreePath: "/repo",
    },
  ],
  isRepo: true,
  hasPrimaryRemote: true,
  nextCursor: null,
  totalCount: 1,
};

const LIVE_REFS: VcsListRefsResult = {
  ...CACHED_REFS,
  refs: [
    {
      name: "release",
      current: true,
      isDefault: true,
      worktreePath: "/repo",
    },
  ],
};

describe("VCS ref cache", () => {
  it.effect("serializes status invalidation after an in-flight ref cache write", () =>
    Effect.gen(function* () {
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (registry) =>
        Effect.sync(() => registry.dispose()),
      );
      const saveStarted = yield* Deferred.make<void>();
      const allowSave = yield* Deferred.make<void>();
      const saved = yield* Ref.make<ReadonlyArray<VcsListRefsResult>>([]);
      const cache = {
        ...(yield* Persistence.EnvironmentCacheStore.pipe(
          Effect.provide(makeInMemoryStorage().makeLayer()),
        )),
        saveVcsRefs: (_environmentId, _cwd, refs) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(saveStarted, undefined);
            yield* Deferred.await(allowSave);
            yield* Ref.update(saved, (current) => [...current, refs]);
          }),
      } satisfies Persistence.EnvironmentCacheStore["Service"];
      const commit = yield* Effect.forkChild(
        commitVcsRefsRefresh(registry, cache, {
          environmentId: TARGET.environmentId,
          cwd: "/repo",
          refs: LIVE_REFS,
          expectedRevision: 0,
          persist: true,
        }),
      );
      yield* Deferred.await(saveStarted);
      const invalidate = yield* Effect.forkChild(
        invalidateVcsRefsIfChanged(
          registry,
          { environmentId: TARGET.environmentId, cwd: "/repo" },
          undefined,
        ),
      );
      yield* Effect.yieldNow;
      expect(registry.get(vcsRefsCacheStateAtom(TARGET)).revision).toBe(0);
      yield* Deferred.succeed(allowSave, undefined);
      expect(yield* Fiber.join(commit)).toBe(true);
      yield* Fiber.join(invalidate);
      expect(registry.get(vcsRefsCacheStateAtom(TARGET)).revision).toBe(1);
      expect(yield* Ref.get(saved)).toEqual([LIVE_REFS]);
    }),
  );

  it.effect("tracks live revisions per cacheable repository ref list", () =>
    Effect.gen(function* () {
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (registry) =>
        Effect.sync(() => registry.dispose()),
      );
      const cache = yield* Persistence.EnvironmentCacheStore.pipe(
        Effect.provide(makeInMemoryStorage().makeLayer()),
      );
      yield* invalidateVcsRefsIfChanged(
        registry,
        { environmentId: TARGET.environmentId, cwd: "/repo" },
        undefined,
      );

      expect(
        yield* commitVcsRefsRefresh(registry, cache, {
          environmentId: TARGET.environmentId,
          cwd: "/repo",
          refs: LIVE_REFS,
          expectedRevision: 1,
          persist: false,
        }),
      ).toBe(true);
      expect(
        registry.get(
          vcsRefsLiveRevisionAtom({ environmentId: TARGET.environmentId, cwd: "/repo" }),
        ),
      ).toBe(-1);

      expect(
        yield* commitVcsRefsRefresh(registry, cache, {
          environmentId: TARGET.environmentId,
          cwd: "/repo",
          refs: LIVE_REFS,
          expectedRevision: 1,
          persist: true,
        }),
      ).toBe(true);
      expect(
        registry.get(
          vcsRefsLiveRevisionAtom({ environmentId: TARGET.environmentId, cwd: "/repo" }),
        ),
      ).toBe(1);
      expect(
        registry.get(
          vcsRefsLiveRevisionAtom({ environmentId: TARGET.environmentId, cwd: "/other" }),
        ),
      ).toBe(-1);
    }),
  );
});
