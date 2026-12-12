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
        dynamicImports: Schema.optional(Schema.Array(Schema.String)),
        css: Schema.optional(Schema.Array(Schema.String)),
        assets: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
);

export const brotliIndex = "brotli.json";

const sizes = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Int));
export const encodeBrotliSizes = Schema.encodeEffect(sizes);
const decodeSizes = Schema.decodeUnknownEffect(sizes);

export const loadBrotliSizes = Effect.fn("webAssets.loadBrotliSizes")(function* (root: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(path.join(root, brotliIndex)).pipe(
    Effect.flatMap(decodeSizes),
    Effect.map((sizes) => new Map(Object.entries(sizes))),
    Effect.orElseSucceed(() => new Map<string, number>()),
  );
});
