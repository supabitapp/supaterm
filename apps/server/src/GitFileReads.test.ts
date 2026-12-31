// oxlint-disable effecttsgo/node-builtin-import -- Synchronous FIFO cleanup must work even when every libuv worker is blocked.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as GitFileReads from "./GitFileReads.ts";

const services = GitFileReads.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-io-" })),
  Layer.provideMerge(NodeServices.layer),
);

const workers = Number(HostProcess.Environment.defaultValue().UV_THREADPOOL_SIZE ?? 4);

it.live.skipIf(HostProcess.Platform.defaultValue() === "win32" || workers !== 4)(
  "keeps server state responsive while interrupted worktree reads are stuck in open",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const gate = path.join(config.worktreesDir, ".git");
      const state = path.join(config.stateDir, "settings.json");
      const healthy = path.join(config.worktreesDir, "healthy");
      yield* fs.makeDirectory(healthy);
      const pointer = path.join(healthy, ".git");
      yield* fs.writeFileString(pointer, "gitdir: ../admin");
      NodeChildProcess.execFileSync("mkfifo", [gate]);
      let writer: number | undefined;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          NodeFS.closeSync(writer ?? NodeFS.openSync(gate, "r+"));
          NodeFS.unlinkSync(gate);
        }),
      );
      for (let i = 0; i < workers * 2; i++) {
        const reader = yield* Effect.forkChild(fs.readFileString(gate), {
          startImmediately: true,
        });
        yield* Fiber.interrupt(reader);
      }
      const next = yield* Effect.forkChild(fs.readFileString(pointer), { startImmediately: true });
      yield* fs.writeFileString(state, "{}").pipe(Effect.timeout("2 seconds"));
      assert.equal(yield* fs.readFileString(state), "{}");
      assert.equal((yield* fs.stat(healthy)).type, "Directory");
      assert.isUndefined(next.pollUnsafe());
      writer = NodeFS.openSync(gate, "r+");
      assert.equal(yield* Fiber.join(next), "gitdir: ../admin");
    }).pipe(Effect.scoped, Effect.provide(services)),
);
