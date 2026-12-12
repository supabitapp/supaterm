import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export const decodeBuildManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        file: Schema.String,
        imports: Schema.optional(Schema.Array(Schema.String)),
        css: Schema.optional(Schema.Array(Schema.String)),
        assets: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
);

export const brotliIndex = "brotli.json";

const sizes = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
);
export const encodeBrotliSizes = Schema.encodeEffect(sizes);
const decodeSizes = Schema.decodeUnknownEffect(sizes);

export const brotliPath = (file: string) => `${file}.br`;

export const loadWebAssetResolver = Effect.fn("webAssets.loadResolver")(function* (
  root: string | undefined,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const index =
    root === undefined
      ? undefined
      : yield* fs.readFileString(path.join(root, brotliIndex)).pipe(
          Effect.flatMap(decodeSizes),
          Effect.catch((error) =>
            error._tag === "PlatformError" && error.reason._tag === "NotFound"
              ? Effect.undefined
              : Effect.logWarning("Could not load the web asset compression index", error).pipe(
                  Effect.as(undefined),
                ),
          ),
        );
  return (file: string) => {
    const relativePath =
      root === undefined ? file : path.relative(root, file).replaceAll("\\", "/");
    const originalSize =
      index && Object.hasOwn(index, relativePath) ? index[relativePath] : undefined;
    return {
      relativePath,
      storedPath: originalSize === undefined ? file : brotliPath(file),
      originalSize,
    };
  };
});

export type WebAssetResolver = Effect.Success<ReturnType<typeof loadWebAssetResolver>>;
