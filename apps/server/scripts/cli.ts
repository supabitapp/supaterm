#!/usr/bin/env node
import * as NodeZlib from "node:zlib";
import {
  brotliIndex,
  brotliPath,
  decodeBuildManifest,
  encodeBrotliSizes,
} from "@supaterm/shared/webAssets";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { DEVELOPMENT_ICON_OVERRIDES } from "../../../scripts/lib/brand-assets.ts";
import { cliAssets } from "../../../scripts/lib/cli-assets.ts";
import { findEsmImportsOfExternalPackages } from "../../../scripts/lib/cli-executable-imports.ts";
import { injectLinuxArm64Sea } from "../../../scripts/lib/linux-arm64-sea.ts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { resolveSpawnCommand } from "@supaterm/shared/shell";
import {
  ServerCliBootstrapTooLargeError,
  ServerCliBuildAssetMissingError,
  ServerCliCommandExitError,
  ServerCliDevelopmentIconSourceMissingError,
  ServerCliDevelopmentIconTargetMissingError,
  ServerCliExecutableImportError,
  ServerCliManifestEntryMissingError,
} from "./cliErrors.ts";
import { SEA_NODE_VERSION } from "./seaNodeVersion.ts";

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("../../..", import.meta.url))),
);

const runCommand = Effect.fn("runCommand")(function* (command: ChildProcess.StandardCommand) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(command);
  const exitCode = yield* child.exitCode;

  if (exitCode !== 0) {
    return yield* new ServerCliCommandExitError({
      command: command.command,
      args: command.args.map(String),
      cwd: command.options.cwd,
      exitCode,
    });
  }
});

const applyDevelopmentIconOverrides = Effect.fn("applyDevelopmentIconOverrides")(function* (
  repoRoot: string,
  serverDir: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;

  for (const override of DEVELOPMENT_ICON_OVERRIDES) {
    const sourcePath = path.join(repoRoot, override.sourceRelativePath);
    const targetPath = path.join(serverDir, override.targetRelativePath);

    if (!(yield* fs.exists(sourcePath))) {
      return yield* new ServerCliDevelopmentIconSourceMissingError({ sourcePath });
    }
    if (!(yield* fs.exists(targetPath))) {
      return yield* new ServerCliDevelopmentIconTargetMissingError({ targetPath });
    }

    yield* fs.copyFile(sourcePath, targetPath);
  }

  yield* Effect.log("[cli] Applied development icon overrides to dist/client");
});

const WEB_ASSET_BROTLI_QUALITY = 5;

const precompressWebAssets = Effect.fn("precompressWebAssets")(function* (root: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const manifest = yield* decodeBuildManifest(
    yield* fs.readFileString(path.join(root, ".vite", "manifest.json")),
  );
  const startup = new Set<string>();
  const entries = ["index.html", "src/main.tsx"];
  for (const key of entries) {
    const chunk = manifest[key];
    if (!chunk) return yield* new ServerCliManifestEntryMissingError({ key });
    if (startup.has(chunk.file)) continue;
    startup.add(chunk.file);
    entries.push(...(chunk.imports ?? []));
  }

  const files = yield* fs.readDirectory(path.join(root, "assets"), { recursive: true });
  const sizes: Record<string, number> = {};
  for (const name of files) {
    if (!/\.m?js$/.test(name) && !/^(?:docx|pptx|xlsx)_.*\.wasm$/.test(name)) continue;
    const relative = `assets/${name.replaceAll("\\", "/")}`;
    if (startup.has(relative)) continue;
    const file = path.join(root, relative);
    const bytes = yield* fs.readFile(file);
    const compressed = NodeZlib.brotliCompressSync(bytes, {
      params: { [NodeZlib.constants.BROTLI_PARAM_QUALITY]: WEB_ASSET_BROTLI_QUALITY },
    });
    yield* fs.writeFile(brotliPath(file), compressed);
    yield* fs.remove(file);
    sizes[relative] = bytes.byteLength;
  }
  yield* fs.writeFileString(path.join(root, brotliIndex), yield* encodeBrotliSizes(sizes));
});

const buildCmd = Command.make(
  "build",
  {
    verbose: Flag.Boolean("verbose").pipe(Flag.withDefault(false)),
  },
  (config) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const repoRoot = yield* RepoRoot;
      const serverDir = path.join(repoRoot, "apps/server");

      yield* Effect.log("[cli] Running tsdown...");
      yield* runCommand(
        ChildProcess.make(process.execPath, ["--run", "build:bundle"], {
          cwd: serverDir,
          stdout: config.verbose ? "inherit" : "ignore",
          stderr: "inherit",
          shell: false,
        }),
      );

      const webDist = path.join(repoRoot, "apps/web/dist");
      const clientTarget = path.join(serverDir, "dist/client");

      if (yield* fs.exists(webDist)) {
        yield* fs.copy(webDist, clientTarget);
        yield* precompressWebAssets(clientTarget);
        yield* applyDevelopmentIconOverrides(repoRoot, serverDir);
        yield* Effect.log("[cli] Bundled web app into dist/client");
      } else {
        yield* Effect.logWarning("[cli] Web dist not found. Skipping client bundle.");
      }
    }),
).pipe(Command.withDescription("Build the server package (tsdown + bundle web client)."));

const buildExeCmd = Command.make(
  "build-exe",
  {
    verbose: Flag.Boolean("verbose").pipe(Flag.withDefault(false)),
    target: Flag.String("target").pipe(
      Flag.withDescription(
        "Cross-build for <platform>-<arch> in nodejs.org naming (for example darwin-x64); defaults to the host.",
      ),
      Flag.optional,
    ),
  },
  (config) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const repoRoot = yield* RepoRoot;
      const serverDir = path.join(repoRoot, "apps/server");

      yield* Effect.log("[cli] Building single-executable...");
      const target = Option.getOrUndefined(config.target);
      // TEMPORARY one-time Node fix. Remove when fixed: https://github.com/nodejs/node/issues/67048
      const linuxArm64 =
        !target &&
        (yield* HostProcess.Platform) === "linux" &&
        (yield* HostProcess.Architecture) === "arm64";
      // `vp env exec --node` selects the runtime in managed and system-first
      // modes alike. The pack runs on it, and a native build embeds it.
      const spawnCommand = yield* resolveSpawnCommand("vp", [
        "env",
        "exec",
        "--node",
        SEA_NODE_VERSION,
        "--",
        "vp",
        "pack",
      ]);
      const cliAssetDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-cli-asset-" });
      const pack = (packMode: "bundle" | "bootstrap" | "1") =>
        runCommand(
          ChildProcess.make(spawnCommand.command, spawnCommand.args, {
            cwd: serverDir,
            env: {
              ...process.env,
              SUPATERM_PACK_EXE: packMode,
              SUPATERM_CLI_ASSET_DIR: cliAssetDir,
              SUPATERM_PACK_EXE_TARGET: target ?? "",
            },
            stdout: config.verbose ? "inherit" : "ignore",
            stderr: "inherit",
            shell: spawnCommand.shell,
          }),
        );

      yield* pack("bundle");
      yield* pack(linuxArm64 ? "bootstrap" : "1");

      // Executables reject non-builtin imports even when bundling succeeds; inspect the emitted graph.
      const bootstrapPath = path.join(serverDir, "dist-exe/bin.mjs");
      const cliModulePaths = Object.values(cliAssets(cliAssetDir));
      for (const bundlePath of [bootstrapPath, ...cliModulePaths]) {
        const specifiers = findEsmImportsOfExternalPackages(yield* fs.readFileString(bundlePath));
        if (specifiers.length > 0) {
          return yield* new ServerCliExecutableImportError({ bundlePath, specifiers });
        }
      }
      // The service launcher's memory win depends on the CLI staying out of the bootstrap.
      const bootstrapBytes = (yield* fs.stat(bootstrapPath)).size;
      if (bootstrapBytes > 1024 * 1024) {
        return yield* new ServerCliBootstrapTooLargeError({
          bootstrapPath,
          bytes: Number(bootstrapBytes),
        });
      }
      // TEMPORARY one-time Node fix. Remove when fixed: https://github.com/nodejs/node/issues/67048
      if (linuxArm64) {
        const seaNode = yield* resolveSpawnCommand("vp", [
          "env",
          "exec",
          "--node",
          SEA_NODE_VERSION,
          "--",
          "node",
          "-p",
          "process.execPath",
        ]);
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const nodePath = yield* spawner.string(
          ChildProcess.make(seaNode.command, seaNode.args, { shell: seaNode.shell }),
        );
        yield* injectLinuxArm64Sea({
          bundlePath: bootstrapPath,
          cliAssetDir,
          outputPath: path.join(serverDir, "dist-exe/supaterm"),
          nodePath: nodePath.trim(),
          verbose: config.verbose,
        });
      }
      yield* Effect.log(
        "[cli] Built dist-exe/supaterm (expects client/, resource-monitor/, iroh/, and the runtime-external node_modules beside it; scripts/build-cli-archive.ts assembles that tree)",
      );
    }),
).pipe(
  Command.withDescription(
    `Build the server as a Node ${SEA_NODE_VERSION} single-executable. vp runs the pack on that Node, and native builds reject any other host version. Linux ARM64 builds only on a Linux ARM64 host. The binary still resolves native packages from a node_modules tree beside it.`,
  ),
);

/** Publish after the GitHub release exists; the launcher downloads from it. */
const publishCmd = Command.make(
  "publish",
  {
    packagesDir: Flag.String("packages-dir").pipe(
      Flag.withDescription("Output dir of scripts/build-npm-launcher.ts."),
    ),
    tag: Flag.String("tag").pipe(Flag.withDefault("latest")),
    access: Flag.String("access").pipe(Flag.withDefault("public")),
    provenance: Flag.Boolean("provenance").pipe(Flag.withDefault(false)),
    dryRun: Flag.Boolean("dry-run").pipe(Flag.withDefault(false)),
    verbose: Flag.Boolean("verbose").pipe(Flag.withDefault(false)),
  },
  (config) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const packagesDir = path.resolve(config.packagesDir);
      const launcherTarball = path.join(packagesDir, "supaterm.tgz");
      if (!(yield* fs.exists(launcherTarball))) {
        return yield* new ServerCliBuildAssetMissingError({ assetPath: launcherTarball });
      }

      const args = ["publish", "--access", config.access, "--tag", config.tag];
      if (config.provenance) args.push("--provenance");
      if (config.dryRun) args.push("--dry-run");
      const spawnCommand = yield* resolveSpawnCommand("npm", [...args, launcherTarball]);
      yield* Effect.log(`[cli] npm ${args.join(" ")} supaterm.tgz`);
      yield* runCommand(
        ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          cwd: packagesDir,
          stdout: config.verbose ? "inherit" : "ignore",
          stderr: "inherit",
          shell: spawnCommand.shell,
        }),
      );
    }),
).pipe(Command.withDescription("Publish the supaterm launcher to npm."));

const cli = Command.make("cli").pipe(
  Command.withDescription("Supaterm server build & publish CLI."),
  Command.withSubcommands([buildCmd, buildExeCmd, publishCmd]),
);

Command.run(cli, { version: "0.0.0" }).pipe(
  Effect.scoped,
  Effect.provide([Logger.layer([Logger.consolePretty()]), NodeServices.layer]),
  NodeRuntime.runMain,
);
