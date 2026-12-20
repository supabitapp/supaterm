import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";
import { clearStaleGpuCaches, migrateWindowsProfileKey } from "./DesktopUserData.ts";

it.effect("preserves the Windows key for an existing catalog without overwriting a profile", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-profile-" });
    const baseDir = path.join(root, "work");
    const stateDir = path.join(baseDir, "userdata");
    const shared = path.join(root, "supaterm-v2");
    yield* fs.makeDirectory(shared);
    const key = '{"os_crypt":{"encrypted_key":"original"}}';
    yield* fs.writeFileString(
      path.join(shared, "Local State"),
      '{"os_crypt":{"encrypted_key":"original"},"other":true}',
    );
    const userDataPath = path.join(baseDir, "electron");
    const connectionCatalogPath = path.join(stateDir, "connection-catalog.json");
    const migrate = migrateWindowsProfileKey({
      source: path.join(shared, "Local State"),
      userDataPath,
      connectionCatalogPath,
    }).pipe(Effect.provideService(FileSystem.FileSystem, DesktopPreReadyFileSystem.make));

    const localState = path.join(userDataPath, "Local State");
    yield* migrate;
    assert.isFalse(yield* fs.exists(localState));
    yield* fs.makeDirectory(stateDir, { recursive: true });
    yield* fs.writeFileString(connectionCatalogPath, "existing catalog");
    yield* migrate;
    assert.equal(yield* fs.readFileString(localState), key);
    yield* fs.writeFileString(localState, "own key");
    yield* migrate;
    assert.equal(yield* fs.readFileString(localState), "own key");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const gpuCacheDirectories = [
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
];

it.effect.each([{ profile: "written by Electron 44.10.0", marker: "44.10.0" }])(
  "clears GPU caches $profile once when Electron 44.10.1 starts",
  ({ marker }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const userDataPath = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-gpu-cache-" });
      for (const name of gpuCacheDirectories) {
        yield* fs.makeDirectory(path.join(userDataPath, name), { recursive: true });
        yield* fs.writeFileString(path.join(userDataPath, name, "data_0"), "44.10.0 shaders");
      }
      yield* fs.makeDirectory(path.join(userDataPath, "Local Storage"), { recursive: true });
      yield* fs.writeFileString(path.join(userDataPath, "Local Storage", "LOCK"), "profile");
      yield* fs.writeFileString(path.join(userDataPath, "Local State"), "profile");
      if (marker !== undefined) {
        yield* fs.writeFileString(path.join(userDataPath, "gpu-cache-electron-version"), marker);
      }

      yield* clearStaleGpuCaches({ userDataPath, electronVersion: "44.10.1" });

      const survivingCaches: Array<string> = [];
      for (const name of gpuCacheDirectories) {
        if (yield* fs.exists(path.join(userDataPath, name))) survivingCaches.push(name);
      }
      assert.deepStrictEqual(survivingCaches, []);
      assert.equal(
        yield* fs.readFileString(path.join(userDataPath, "Local Storage", "LOCK")),
        "profile",
      );
      assert.equal(yield* fs.readFileString(path.join(userDataPath, "Local State")), "profile");

      yield* fs.makeDirectory(path.join(userDataPath, "GPUCache"));
      yield* fs.writeFileString(path.join(userDataPath, "GPUCache", "data_0"), "44.10.1 shaders");
      yield* clearStaleGpuCaches({ userDataPath, electronVersion: "44.10.1" });
      assert.equal(
        yield* fs.readFileString(path.join(userDataPath, "GPUCache", "data_0")),
        "44.10.1 shaders",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
