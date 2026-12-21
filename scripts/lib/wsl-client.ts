import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Header } from "tar/header";

export const WSL_RUNTIME_ARCHIVE_NAME = "wsl-runtime.tar.zst";
export const WSL_RUNTIME_MANIFEST_NAME = "wsl-runtime.json";

const Sha256 = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const ClientPath = Schema.String.check(
  Schema.isPattern(/^(?=.{1,99}$)(?:\.?[\w@+-][\w.@+-]*\/)*\.?[\w@+-][\w.@+-]*$/),
);
export const isSharedClientPath = Schema.is(ClientPath);

const Manifest = Schema.Struct({
  /** Of the decompressed tar, which is what WSL receives. */
  sha256: Sha256,
  /**
   * Compressed bytes of each Zstandard frame, in file order. Decode them one by one: Node 26 stops
   * after the first frame of a concatenated stream without an error.
   */
  frames: Schema.NonEmptyArray(Schema.Int.check(Schema.isGreaterThan(0))),
  clientSha256: Sha256,
  files: Schema.Array(ClientPath),
});
export type WslRuntimeManifest = typeof Manifest.Type;
const ManifestJson = Schema.fromJsonString(Manifest);
export const decodeWslRuntimeManifest = Schema.decodeUnknownEffect(ManifestJson);
export const encodeWslRuntimeManifest = Schema.encodeEffect(ManifestJson);

export const wslClientTar = <E>(
  files: ReadonlyArray<string>,
  read: (file: string) => Effect.Effect<Uint8Array, E>,
) =>
  Stream.fromIterable(files).pipe(
    Stream.mapEffect((path) => Effect.map(read(path), (bytes) => ({ path, bytes }))),
    Stream.flatMap(({ path, bytes }) => {
      const header = Buffer.alloc(512);
      new Header({ path, size: bytes.length, mode: 0o644, type: "File" }).encode(header);
      return Stream.make(header, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
    }),
    Stream.concat(Stream.make(new Uint8Array(1024))),
  );
