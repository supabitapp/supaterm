// oxlint-disable effecttsgo/node-builtin-import -- The client digest hashes a stream, ASAR uses host path separators, and the gzip check streams a file.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeZlib from "node:zlib";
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
  return Effect.tryPromise({
    // tar's sync commands hold the whole uncompressed archive in memory.
    try: async () => {
      // tar stops at the end-of-archive marker, before gzip checks its trailing checksum.
      await NodeStreamPromises.pipeline(
        NodeFS.createReadStream(source),
        NodeZlib.createGunzip(),
        new NodeStream.Writable({ write: (_chunk, _encoding, done) => done() }),
      );
      const assets = new Set(
        listPackage(asarPath, { isPack: false }).map((file) => file.replaceAll("\\", "/").slice(1)),
      );
      const shared = new Map<string, string>();
      await Tar.list({
        file: source,
        strict: true,
        async onEntry(entry) {
          const file = /^(?:\.\/)?[^/]+\/client\/(.+)$/.exec(entry.path)?.[1];
          if (entry.type !== "File" || !isSharedClientPath(file) || !assets.has(clientRoot + file))
            return;
          const asset = extractFile(asarPath, NodePath.join(clientRoot, file));
          if (asset.equals(await entry.bytes())) shared.set(entry.path, file);
        },
      });
      await Tar.create(
        {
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
  }).pipe(Effect.uninterruptible);
});
