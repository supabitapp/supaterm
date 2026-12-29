import "vite-plus/test/config";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- tsdown embeds the server assets and Pi extension as source text.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- tsdown needs the asset path when it reads this config.
import * as NodePath from "node:path";
import { defineConfig, mergeConfig } from "vite-plus";

import baseConfig from "../../vite.config.ts";
import { SEA_NODE_VERSION } from "./scripts/seaNodeVersion.ts";
import { resolveTaggedSourceVersion } from "../../scripts/lib/tagged-source-version.ts";
import packageJson from "./package.json" with { type: "json" };
import { WeightedShardSequencer } from "./src/testUtils/weightedShardSequencer.ts";

// NSIS install time tracks file count, not bytes.
import { cliAssets } from "../../scripts/lib/cli-assets.ts";
import {
  isExternalCliDependency,
  shouldBundleCliDependency,
} from "../../scripts/lib/cli-external-packages.ts";

export { shouldBundleCliDependency };

const sourceDir = NodePath.join(import.meta.dirname, "src");
const serverAssets = Object.fromEntries(
  NodeFS.globSync("**/*.raw.{html,js,mjs,cjs}", { cwd: sourceDir })
    .sort()
    .map((file) => [
      file.replaceAll("\\", "/"),
      NodeFS.readFileSync(NodePath.join(sourceDir, file), "utf8"),
    ]),
);

const serverManifestPath = NodePath.join(import.meta.dirname, "package.json");
// The desktop packager passes APP_VERSION; it can equal the manifest at a commit tagged otherwise.
const buildVersion =
  process.env.APP_VERSION?.trim() ||
  resolveTaggedSourceVersion(NodePath.join(import.meta.dirname, "../.."), packageJson.version);
const TELEMETRY_CHANNELS = ["stable", "nightly", "preview", "dev"];
const telemetryChannel = process.env.SUPATERM_TELEMETRY_CHANNEL?.trim() || "dev";
if (!TELEMETRY_CHANNELS.includes(telemetryChannel)) {
  throw new Error(
    `SUPATERM_TELEMETRY_CHANNEL must be one of ${TELEMETRY_CHANNELS.join(", ")}, got "${telemetryChannel}".`,
  );
}

// tsdown's exe step refuses multi-chunk output (sourcemaps count), so build:exe packs separately.
// "bundle" emits the embedded CLI. "1" builds dist-exe/supaterm from the bootstrap.
const packMode = process.env.SUPATERM_PACK_EXE;
const packExecutable = packMode === "1" || packMode === "bundle";
const cliAssetDir = process.env.SUPATERM_CLI_ASSET_DIR ?? "";
if (packExecutable && !cliAssetDir) throw new Error("Build the executable with build:exe.");
const bundledOfficeEngines = new Set<string>();
const SEA_TARGETS = {
  "darwin-arm64": { platform: "darwin", arch: "arm64" },
  "darwin-x64": { platform: "darwin", arch: "x64" },
  "linux-arm64": { platform: "linux", arch: "arm64" },
  "linux-x64": { platform: "linux", arch: "x64" },
  "win-arm64": { platform: "win", arch: "arm64" },
  "win-x64": { platform: "win", arch: "x64" },
} as const;
const packExecutableTarget = process.env.SUPATERM_PACK_EXE_TARGET?.trim();
if (packExecutable && !packExecutableTarget && process.versions.node !== SEA_NODE_VERSION) {
  throw new Error(
    `Native CLI executables must be built with Node ${SEA_NODE_VERSION}; running ${process.versions.node}.`,
  );
}
if (packExecutableTarget && !Object.hasOwn(SEA_TARGETS, packExecutableTarget)) {
  throw new Error(
    `SUPATERM_PACK_EXE_TARGET must be one of ${Object.keys(SEA_TARGETS).join(", ")}, got "${packExecutableTarget}".`,
  );
}
const packExecutableTargets = packExecutableTarget
  ? [
      {
        ...SEA_TARGETS[packExecutableTarget as keyof typeof SEA_TARGETS],
        nodeVersion: SEA_NODE_VERSION,
      },
    ]
  : undefined;

// The root config's `projects` route repo-root runs to package configs,
// including this one. Inheriting them would make this config a container.
const { projects: _rootTestProjects, ...baseTestConfig } = baseConfig.test ?? {};

export default mergeConfig(
  { ...baseConfig, test: baseTestConfig },
  defineConfig({
    run: {
      tasks: {
        build: {
          command: "node scripts/cli.ts build",
          dependsOn: ["@supaterm/web#build"],
          cache: false,
        },
      },
    },
    pack: {
      plugins: [
        {
          // Every server module reads its version from this manifest import.
          name: "supaterm:build-version",
          load(id) {
            if (NodePath.resolve(id) !== serverManifestPath) return;
            return {
              code: JSON.stringify({ ...packageJson, version: buildVersion }),
              moduleType: "json",
            };
          },
        },
        {
          // Supaterm always launches the user's Copilot CLI. The SDK's in-process runtime is unused, and
          // it imports koffi, which a single executable cannot load.
          name: "supaterm:copilot-in-process-runtime",
          load: {
            filter: { id: /copilot-sdk[\\/]dist[\\/]ffiRuntimeHost\.js$/ },
            handler: () => ({ code: "export const FfiRuntimeHost = undefined;", moduleType: "js" }),
          },
        },
        {
          // The web client beside the bundle already ships these engines.
          name: "supaterm:office-engines",
          transform: {
            filter: { id: /@betteroffice/, code: /_bg\.wasm/ },
            handler: (source) => ({
              map: null,
              code: source.replaceAll(
                /new URL\("\.\/generated\/(?:edit\/)?((?:docx_edit|pptx_wasm|xlsx_wasm)_bg)\.wasm",import\.meta\.url\)/g,
                (_, engine: string) => {
                  bundledOfficeEngines.add(engine);
                  const assets = 'new URL("./client/assets/",import.meta.url)';
                  return `new URL(process.getBuiltinModule("node:fs").readdirSync(${assets}).find((name)=>name.startsWith("${engine}-")),${assets})`;
                },
              ),
            }),
          },
          buildEnd() {
            if (packMode !== "1" && bundledOfficeEngines.size !== 3)
              this.error("BetterOffice changed how it locates its engines.");
          },
        },
      ],
      // The executable embeds the bootstrap and the CLI as an asset; the history and process
      // launcher workers become hidden subcommands there instead of sibling scripts.
      // Desktop precompiles server.mjs. Shared chunks can also be named server-<hash>.mjs.
      entry:
        packMode === "1"
          ? ["src/bin.ts"]
          : packExecutable
            ? ["src/binMain.ts"]
            : ["src/bin.ts", "src/claude-history-worker.ts", "src/server.ts"],
      outDir: packMode === "1" ? "dist-exe" : packExecutable ? cliAssetDir : "dist",
      sourcemap: !packExecutable,
      // V8 keeps every loaded module's source resident.
      minify: true,
      clean: true,
      outputOptions: {
        // One non-ASCII character makes V8 store a chunk's whole source as UTF-16.
        charset: "ascii",
        keepNames: true,
        // The SEA main can only resolve built-ins; bin.ts serves the CLI's chunks from SEA assets.
        ...(packMode === "1" ? { codeSplitting: false } : {}),
      },
      ...(packMode === "1"
        ? {
            exe: {
              fileName: "supaterm",
              outDir: "dist-exe",
              ...(packExecutableTargets ? { targets: packExecutableTargets } : {}),
              // Node's SEA docs: `import()` does not work when useCodeCache is
              // true, and the server reaches several modules that way.
              seaConfig: {
                ...(process.env.SUPATERM_SEA_EXECUTABLE
                  ? { executable: process.env.SUPATERM_SEA_EXECUTABLE }
                  : {}),
                useCodeCache: false,
                // The bootstrap loads the embedded CLI with require(esm).
                execArgv: ["--require-module"],
                assets: cliAssets(cliAssetDir),
              },
            },
          }
        : {}),
      // jsonc-parser's UMD main requires its own files at runtime, which the bundle cannot follow.
      alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
      deps: {
        // `neverBundle` forces the native packages out: returning false from
        // `alwaysBundle` only means "no opinion", so a transitive dependency
        // would still be bundled — which silently inlined native loaders such
        // as node-gyp-build, losing native acceleration.
        alwaysBundle: shouldBundleCliDependency,
        neverBundle: (id: string) =>
          (packMode === "1" && id === "./binMain.ts") || isExternalCliDependency(id),
        onlyBundle: false,
      },
      banner: {
        js: "#!/usr/bin/env node\n",
      },
      define: {
        ...(packMode === "aot"
          ? {
              "import.meta.dirname":
                'process.getBuiltinModule("node:path").dirname(process.execPath)',
              "import.meta.url":
                'process.getBuiltinModule("node:url").pathToFileURL(process.execPath).href',
            }
          : {}),
        __SUPATERM_SERVER_ASSETS__: JSON.stringify(serverAssets),
        __SUPATERM_PI_MCP_EXTENSION__: JSON.stringify(
          NodeFS.readFileSync(
            new URL("../../packages/provider-pi/src/server/mcpExtension.ts", import.meta.url),
            "utf8",
          ),
        ),
        __SUPATERM_TELEMETRY_CHANNEL__: JSON.stringify(telemetryChannel),
      },
    },
    test: {
      // The server suite exercises sqlite, git, temp worktrees, and orchestration
      // runtimes heavily. Running files in parallel introduces load-sensitive flakes.
      fileParallelism: false,
      sequence: { sequencer: WeightedShardSequencer },
      // Appended to the root setup, which mergeConfig concatenates.
      setupFiles: [
        "./src/testUtils/gitConfig.setup.ts",
        "./src/testUtils/managedServiceEnv.setup.ts",
      ],
      hookTimeout: 120_000,
      testTimeout: 120_000,
    },
  }),
);
