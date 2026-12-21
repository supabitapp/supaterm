// oxlint-disable effecttsgo/node-builtin-import -- @electron/asar reads the header synchronously and the hook hashes it as Electron does.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeModule from "node:module";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { getRawHeader } from "@electron/asar";
import plist from "plist";
import { layoutAsarFileForUpdates } from "./lib/asar-layout.ts";

interface AfterPackContext {
  readonly appOutDir: string;
  readonly packager: { readonly appInfo: { readonly productFilename: string } };
}

const prepareServerCompileCache: (context: AfterPackContext) => Promise<void> =
  NodeModule.createRequire(import.meta.url)("./prepare-server-compile-cache.cjs");

// A fixed mtime keeps an unchanged loose asset's ZIP entry byte-identical across builds,
// so the Mac updater can reuse it instead of downloading it again.
// Seconds since the epoch, as `utimes` takes them.
const assetModifiedTime = Date.UTC(2000, 0, 1, 12) / 1000;

class UnpackedAssetsSymlinkError extends Schema.TaggedError<UnpackedAssetsSymlinkError>()(
  "UnpackedAssetsSymlinkError",
  { path: Schema.String },
) {
  override get message() {
    return `Unexpected symlink in unpacked client assets: ${this.path}`;
  }
}

class ServerCompileCacheError extends Schema.TaggedError<ServerCompileCacheError>()(
  "ServerCompileCacheError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Preparing the server compile cache failed";
  }
}

const pinUnpackedAssetTimes = Effect.fn("pinUnpackedAssetTimes")(function* (
  context: AfterPackContext,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const assets = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents/Resources/app.asar.unpacked/apps/server/dist/client/assets",
  );
  const actual = yield* fs
    .realPath(assets)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
  if (actual === undefined) return;
  const expected = path.join(
    yield* fs.realPath(context.appOutDir),
    path.relative(context.appOutDir, assets),
  );
  // Never follow a staged link out of the build tree.
  if (actual !== expected) return yield* new UnpackedAssetsSymlinkError({ path: assets });
  for (const entry of yield* fs.readDirectoryEntries(actual)) {
    // Directory entries report symlinks as their own type, so `utimes` only touches regular files.
    if (entry.type === "File") {
      yield* fs.utimes(path.join(actual, entry.name), assetModifiedTime, assetModifiedTime);
    }
  }
});

class AsarLayoutError extends Schema.TaggedError<AsarLayoutError>()("AsarLayoutError", {
  cause: Schema.Defect(),
}) {
  override get message() {
    return "Laying out app.asar for updates failed";
  }
}

const layoutAppAsar = Effect.fn("layoutAppAsar")(function* (context: AfterPackContext) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
  );
  const asar = path.join(contents, "Resources/app.asar");
  yield* Effect.tryPromise({
    try: () => layoutAsarFileForUpdates(asar),
    catch: (cause) => new AsarLayoutError({ cause }),
  });
  // electron-builder recorded the hash of the header it wrote before this hook.
  const infoPath = path.join(contents, "Info.plist");
  const source = yield* fs.readFileString(infoPath);
  const updated = yield* Effect.try({
    try: () => {
      const hash = NodeCrypto.createHash("sha256")
        .update(getRawHeader(asar).headerString)
        .digest("hex");
      return plist.build({
        ...(plist.parse(source) as plist.PlistObject),
        ElectronAsarIntegrity: { "Resources/app.asar": { algorithm: "SHA256", hash } },
      });
    },
    catch: (cause) => new AsarLayoutError({ cause }),
  });
  yield* fs.writeFileString(infoPath, updated);
});

const afterPackEffect = Effect.fn("macosAfterPack")(function* (context: AfterPackContext) {
  yield* layoutAppAsar(context);
  yield* pinUnpackedAssetTimes(context);
  yield* Effect.tryPromise({
    try: () => prepareServerCompileCache(context),
    catch: (cause) => new ServerCompileCacheError({ cause }),
  });
});

export default function afterPack(context: AfterPackContext): Promise<void> {
  return afterPackEffect(context).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
}
