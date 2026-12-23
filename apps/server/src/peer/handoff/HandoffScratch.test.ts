import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Tar from "tar";

import * as HandoffScratch from "./HandoffScratch.ts";

it.effect.each([
  { kind: "a symlink", entry: { path: "./bad", type: "SymbolicLink", linkpath: "notes.md" } },
  { kind: "a setuid file", entry: { path: "./bad", mode: 0o4755 } },
] as const)("refuses to unpack $kind", ({ entry }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-scratch-unpack-" });
      const folder = path.join(root, "folder");
      yield* fs.makeDirectory(folder);
      const file = path.join(root, "scratch.tar");
      yield* Effect.promise(() =>
        Tar.create({ file }, [
          new Tar.WriteEntry({ path: "./", type: "Directory" }),
          new Tar.WriteEntry({ path: "./notes.md", mode: 0o644 }, "notes"),
          new Tar.WriteEntry(entry, ""),
        ]),
      );
      const failure = yield* Effect.flip(HandoffScratch.unpack(file, folder));
      expect(failure.message).toBe("The No project folder could not be unpacked safely.");
      expect(yield* fs.readDirectory(folder)).not.toContain("bad");
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);
