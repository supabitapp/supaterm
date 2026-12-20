import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const WindowsProfileKey = Schema.fromJsonString(
  Schema.Struct({ os_crypt: Schema.Struct({ encrypted_key: Schema.NonEmptyString }) }),
);
const decodeWindowsProfileKey = Schema.decodeUnknownOption(WindowsProfileKey);
const encodeWindowsProfileKey = Schema.encodeEffect(WindowsProfileKey);

export const migrateWindowsProfileKey = Effect.fn("desktop.userData.migrateWindowsProfileKey")(
  function* (input: {
    readonly source: string;
    readonly userDataPath: string;
    readonly connectionCatalogPath: string;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const destination = path.join(input.userDataPath, "Local State");
    if (yield* fs.exists(destination)) return;
    if (!(yield* fs.exists(input.connectionCatalogPath))) return;
    if (!(yield* fs.exists(input.source))) return;
    const key = decodeWindowsProfileKey(yield* fs.readFileString(input.source));
    if (Option.isNone(key)) return;
    yield* fs.makeDirectory(input.userDataPath, { recursive: true });
    const state = yield* encodeWindowsProfileKey(key.value);
    yield* fs.writeFileString(destination, state, { flag: "wx" }).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "AlreadyExists",
        () => Effect.void,
      ),
    );
  },
);

const GPU_CACHE_DIRECTORIES = [
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
];

// Keyed on Electron, not Chromium: Electron patches ship Chromium backports under the same Chrome version.
export const clearStaleGpuCaches = Effect.fn("desktop.userData.clearStaleGpuCaches")(
  function* (input: { readonly userDataPath: string; readonly electronVersion: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const markerPath = path.join(input.userDataPath, "gpu-cache-electron-version");
    const cachedVersion = yield* fs.readFileString(markerPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
    if (cachedVersion?.trim() === input.electronVersion) return;
    for (const name of GPU_CACHE_DIRECTORIES) {
      yield* fs.remove(path.join(input.userDataPath, name), { recursive: true, force: true });
    }
    yield* fs.makeDirectory(input.userDataPath, { recursive: true });
    yield* fs.writeFileString(markerPath, input.electronVersion);
  },
  (effect, input) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("could not clear stale GPU caches", {
          userDataPath: input.userDataPath,
          electronVersion: input.electronVersion,
          error: error.message,
        }),
      ),
    ),
);
