// oxlint-disable-next-line effecttsgo/node-builtin-import -- the lock under test renames through Node built-ins.
import type * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

import { acquireServiceSelectionLock } from "./serviceSelectionLock.ts";

const rename = vi.hoisted(() => ({ windows: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFS>();
  const renameSync: typeof actual.renameSync = (from, to) => {
    // Windows refuses to rename onto an existing directory with EPERM.
    if (rename.windows && actual.existsSync(to)) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename`), { code: "EPERM" });
    }
    actual.renameSync(from, to);
  };
  return { ...actual, renameSync };
});

it.layer(NodeServices.layer)("service selection lock", (it) => {
  it.effect.each(["Linux and macOS", "Windows"] as const)(
    "reclaims a lease from an earlier boot even when its PID is live again on %s",
    (platform) =>
      Effect.gen(function* () {
        rename.windows = platform === "Windows";
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({
          prefix: "supaterm-service-selection-lock-",
        });
        const selectionPath = path.join(root, "service-state.json");
        const lock = `${selectionPath}.selection-lock`;
        const stale = `${process.pid}.1.00000000-0000-4000-8000-000000000000`;
        yield* fs.makeDirectory(lock, { recursive: true });
        yield* fs.writeFileString(path.join(lock, stale), "");

        const release = yield* Effect.promise(() => acquireServiceSelectionLock(selectionPath));
        const owners = yield* fs.readDirectory(lock);
        assert.equal(owners.length, 1);
        assert.notEqual(owners[0], stale);
        assert.isTrue(owners[0]!.startsWith(`${process.pid}.`));
        release();
        assert.isFalse(yield* fs.exists(lock));
      }),
  );

  it.effect("waits on a contended live lease until the first holder releases it", () =>
    Effect.gen(function* () {
      rename.windows = false;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({
        prefix: "supaterm-service-selection-lock-",
      });
      const selectionPath = path.join(root, "service-state.json");
      const lock = `${selectionPath}.selection-lock`;

      const releaseFirst = yield* Effect.promise(() => acquireServiceSelectionLock(selectionPath));
      let signalRetryStarted!: () => void;
      const retryStarted = new Promise<void>((resolve) => {
        signalRetryStarted = resolve;
      });
      let releaseRetryGate!: () => void;
      const retryGate = new Promise<void>((resolve) => {
        releaseRetryGate = resolve;
      });
      let secondAcquired = false;
      const second = acquireServiceSelectionLock(selectionPath, {
        waitForRetry: () => {
          signalRetryStarted();
          return retryGate;
        },
      }).then((release) => {
        secondAcquired = true;
        return release;
      });
      yield* Effect.promise(() => retryStarted);
      assert.isFalse(secondAcquired);
      releaseFirst();
      releaseRetryGate();
      const releaseSecond = yield* Effect.promise(() => second);
      assert.isTrue(secondAcquired);
      releaseSecond();
      assert.isFalse(yield* fs.exists(lock));
    }),
  );
});
