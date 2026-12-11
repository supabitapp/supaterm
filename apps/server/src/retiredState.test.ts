import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { removeRetiredState } from "./retiredState.ts";

it.layer(NodeServices.layer)("removeRetiredState", (it) => {
  it.effect("deletes the built-in Tailscale node state on every start and nothing beside it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-retired-state-" });
      const nodeKey = path.join(stateDir, "tailscale", "tsnet-supaterm", "tailscaled.state");
      yield* fs.makeDirectory(path.dirname(nodeKey), { recursive: true });
      yield* fs.writeFileString(nodeKey, "node-key");
      yield* fs.writeFileString(path.join(stateDir, "settings.json"), "{}");

      yield* removeRetiredState(stateDir);
      yield* removeRetiredState(stateDir);

      assert.deepEqual(yield* fs.readDirectory(stateDir), ["settings.json"]);
    }),
  );
});
