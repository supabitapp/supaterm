import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { findEsmImportsOfExternalPackages } from "./cli-executable-imports.ts";

import {
  isRuntimeExternalCliDependency,
  findInlinedExternalPackages,
  readInstalledPackages,
  selectCliRuntimeExternalDependencies,
  shouldBundleCliDependency,
} from "./cli-external-packages.ts";

describe("shouldBundleCliDependency", () => {
  it("leaves native addons and their dlopen wrappers external", () => {
    for (const id of [
      "node-pty",
      "ffi-rs",
      "@yuuang/ffi-rs-win32-x64-msvc",
      "@ff-labs/fff-node",
      "@napi-rs/keyring",
      "transcribe-cpp",
      "@transcribe-cpp/win32-x64-cpu-vulkan",
      "koffi",
      "onnxruntime-node",
      "node-addon-api",
    ]) {
      assert.strictEqual(shouldBundleCliDependency(id), false, id);
    }
  });
});

it.layer(NodeServices.layer)("external package dependency closure", (it) => {
  const installedPackages = readInstalledPackages([
    NodeURL.fileURLToPath(new URL("../../apps/server/", import.meta.url)),
  ]).pipe(Effect.cached, Effect.runSync);

  // Runtime-external only. The build-only entries resolve `bun:*` and are never
  // loaded by Node, so their closure genuinely does not need to be external.
  const isRuntimeExternal = isRuntimeExternalCliDependency;
  // Only onnxruntime-node's postinstall requires these; its runtime needs onnxruntime-common.
  const installScriptOnly = new Set([
    "onnxruntime-node -> adm-zip",
    "onnxruntime-node -> global-agent",
  ]);

  it.effect("keeps every runtime dependency of an external package external too", () =>
    Effect.gen(function* () {
      const installed = yield* installedPackages;
      const violations: string[] = [];
      for (const manifest of installed.values()) {
        if (!isRuntimeExternal(manifest.name)) continue;

        const declared = {
          ...manifest.dependencies,
          ...manifest.optionalDependencies,
          ...manifest.peerDependencies,
        };
        for (const dependency of Object.keys(declared)) {
          if (installScriptOnly.has(`${manifest.name} -> ${dependency}`)) continue;
          if (!isRuntimeExternal(dependency)) {
            violations.push(`${manifest.name} -> ${dependency}`);
          }
        }
      }

      assert.deepStrictEqual(
        violations,
        [],
        `these dependencies of external packages would be bundled away and fail to resolve under WSL: ${violations.join(", ")}`,
      );
    }),
  );

  // The stage installs only externals the server lists, so a required peer must be reachable from them.
  it.effect("stages a provider for every required peer of a staged external", () =>
    Effect.gen(function* () {
      const installed = [...(yield* installedPackages).values()];
      const byName = new Map(installed.map((manifest) => [manifest.name, manifest]));
      const server = byName.get("supaterm");
      assert.isDefined(server);

      const staged = new Set<string>();
      const queue = Object.keys(selectCliRuntimeExternalDependencies(server.dependencies ?? {}));
      for (const name of queue) {
        if (staged.has(name)) continue;
        staged.add(name);
        const manifest = byName.get(name);
        queue.push(
          ...Object.keys({ ...manifest?.dependencies, ...manifest?.optionalDependencies }),
        );
      }

      const missing = [...staged].flatMap((name) => {
        const manifest = byName.get(name);
        return Object.keys(manifest?.peerDependencies ?? {})
          .filter((peer) => !manifest?.peerDependenciesMeta?.[peer]?.optional && !staged.has(peer))
          .map((peer) => `${name} -> ${peer}`);
      });

      assert.deepStrictEqual(
        missing,
        [],
        `these peers of staged external packages are missing from the packaged app; add them to apps/server dependencies: ${missing.join(", ")}`,
      );
    }),
  );
});

describe("findInlinedExternalPackages", () => {
  it("flags an external package that was inlined", () => {
    const result = findInlinedExternalPackages([
      "\0rolldown/runtime.js",
      "../../node_modules/.pnpm/node-addon-api@7.1.1/node_modules/node-addon-api/index.js",
      "../../node_modules/.pnpm/node-gyp-build-optional-packages@5.2.2/node_modules/node-gyp-build-optional-packages/index.js",
      "../src/server/main.ts",
    ]);

    assert.deepStrictEqual(result.inlined, ["node-addon-api", "node-gyp-build-optional-packages"]);
    assert.strictEqual(result.moduleCount, 4);
  });
});

describe("findEsmImportsOfExternalPackages", () => {
  it("flags static and dynamic imports of file-backed packages", () => {
    const source = [
      'import { FileFinder } from "@ff-labs/fff-node";',
      'import * as fs from "fs";',
      'import { createRequire } from "node:module";',
      'const pty = () => import("node-pty");',
      'const data = () => import("@ff-labs/fff-bin-linux-x64-gnu", { with: { type: "json" } });',
      'const lazy = () => import(/* @vite-ignore */ "ffi-rs");',
      'const local = () => import("./chunk-abc.mjs");',
    ].join("\n");

    assert.deepStrictEqual(findEsmImportsOfExternalPackages(source), [
      "@ff-labs/fff-bin-linux-x64-gnu",
      "@ff-labs/fff-node",
      "ffi-rs",
      "node-pty",
    ]);
  });
});
