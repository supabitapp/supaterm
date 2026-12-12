import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { vi } from "vite-plus/test";

import { cli, layerCliRuntime } from "../binCli.ts";

const hooks = vi.hoisted(() => ({
  importsAttempted: [] as string[],
  historyImportStarted: Promise.withResolvers<void>(),
  releaseHistoryImport: Promise.withResolvers<void>(),
  runClaudeHistoryWorker: vi.fn(async () => {}),
}));

vi.mock("../server.ts", () => {
  hooks.importsAttempted.push("server");
  throw new Error("server import failed");
});
vi.mock("../orchestration-v2/runtimeLayer.ts", () => {
  hooks.importsAttempted.push("runtimeLayer");
  throw new Error("runtime import failed");
});
vi.mock("../claudeHistoryWorker.ts", async () => {
  hooks.importsAttempted.push("claudeHistoryWorker");
  hooks.historyImportStarted.resolve();
  await hooks.releaseHistoryImport.promise;
  return { runClaudeHistoryWorker: hooks.runClaudeHistoryWorker };
});

const runCli = (args: ReadonlyArray<string>) => Command.runWith(cli, { version: "0.0.0" })(args);

it.layer(layerCliRuntime)("CLI deferred imports", (it) => {
  it.effect("runs commands that do not need them without loading them", () =>
    Effect.gen(function* () {
      hooks.importsAttempted.length = 0;
      for (const args of [["--version"], ["--help"], ["project", "--help"], ["thread", "--help"]]) {
        yield* runCli(args);
      }
      assert.deepEqual(hooks.importsAttempted, []);
    }),
  );
});
