// oxlint-disable effecttsgo/node-builtin-import -- Tar callbacks hash entries incrementally and ASAR uses host path separators.
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { extractFile, listPackage } from "@electron/asar";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Tar from "tar";
import { isSharedClientPath, wslClientTar } from "./wsl-client.ts";

class WslRuntimePackError extends Schema.TaggedError<WslRuntimePackError>()("WslRuntimePackError", {
  cause: Schema.Defect(),
}) {}

const clientRoot = "apps/server/dist/client/";

export const sharedClientDigest = Effect.fn("sharedClientDigest")(function* (
  asarPath: string,
  files: ReadonlyArray<string>,
) {
  const hash = NodeCrypto.createHash("sha256");
  yield* wslClientTar(files, (file) =>
    Effect.try({
      try: () => extractFile(asarPath, NodePath.join(clientRoot, file)),
      catch: (cause) => new WslRuntimePackError({ cause }),
    }),
  ).pipe(Stream.runForEach((chunk) => Effect.sync(() => hash.update(chunk))));
  return hash.digest("hex");
});

export const packWslRuntime = Effect.fn("packWslRuntime")(function (
  source: string,
  destination: string,
  asarPath: string,
) {
  return Effect.try({
    try: () => {
      const assets = new Set(
        listPackage(asarPath, { isPack: false }).map((file) => file.replaceAll("\\", "/").slice(1)),
      );
      const shared = new Map<string, string>();
      Tar.list({
        sync: true,
        file: source,
        strict: true,
        onReadEntry(entry) {
          const file = /^(?:\.\/)?[^/]+\/client\/(.+)$/.exec(entry.path)?.[1];
          if (entry.type !== "File" || !isSharedClientPath(file) || !assets.has(clientRoot + file))
            return;
          const bytes = extractFile(asarPath, NodePath.join(clientRoot, file));
          const expected = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
          const hash = NodeCrypto.createHash("sha256");
          entry.on("data", (chunk) => hash.update(chunk));
          entry.on("end", () => {
            if (hash.digest("hex") === expected) shared.set(entry.path, file);
          });
        },
      });
      Tar.create(
        {
          sync: true,
          file: destination,
          gzip: true,
          strict: true,
          filter: (member) => !shared.has(member),
        },
        [`@${source}`],
      );
      return [...shared.values()];
    },
    catch: (cause) => new WslRuntimePackError({ cause }),
  });
});
