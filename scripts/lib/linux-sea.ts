import * as NodeModule from "node:module";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { cliAssets } from "./cli-assets.ts";

class LinuxSeaError extends Schema.TaggedError<LinuxSeaError>()("LinuxSeaError", {
  message: Schema.String,
}) {}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const run = Effect.fn("LinuxSea.run")(function* (
  command: string,
  args: Array<string>,
  verbose: boolean,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(command, args, {
      stdout: verbose ? "inherit" : "ignore",
      stderr: "inherit",
    }),
  );
  const exitCode = yield* child.exitCode;
  if (exitCode !== 0) {
    return yield* new LinuxSeaError({ message: `${command} exited with code ${exitCode}.` });
  }
});

export const injectLinuxSea = Effect.fn("LinuxSea.inject")(function* (input: {
  arch: "arm64" | "x64";
  bundlePath: string;
  cliAssetDir: string;
  outputPath: string;
  nodePath: string;
  verbose: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-sea-" });
  const runtime = path.join(temp, "node");
  yield* run(
    "objcopy",
    ["--only-keep-debug", input.nodePath, `${input.outputPath}.debug`],
    input.verbose,
  );
  yield* run("strip", ["--strip-unneeded", "-o", runtime, input.nodePath], input.verbose);

  // Node --build-sea breaks 16/64 KiB page kernels on ARM64. https://github.com/nodejs/node/issues/67048
  const usePostject = input.arch === "arm64";
  const blobPath = path.join(temp, "sea.blob");
  const configPath = path.join(temp, "sea.json");
  yield* fs.writeFileString(
    configPath,
    yield* encodeJson({
      main: input.bundlePath,
      assets: cliAssets(input.cliAssetDir),
      ...(usePostject ? { output: blobPath } : { output: input.outputPath, executable: runtime }),
      mainFormat: "module",
      disableExperimentalSEAWarning: true,
      // Node SEA useCodeCache breaks import(), which the server needs.
      useCodeCache: false,
      // The bootstrap loads the embedded CLI with require(esm).
      execArgv: ["--require-module"],
    }),
  );
  if (!usePostject) {
    yield* run(input.nodePath, ["--build-sea", configPath], input.verbose);
    return;
  }

  yield* run(input.nodePath, ["--experimental-sea-config", configPath], input.verbose);
  yield* fs.copyFile(runtime, input.outputPath);
  yield* fs.chmod(input.outputPath, 0o755);
  const require = NodeModule.createRequire(import.meta.url);
  yield* run(
    process.execPath,
    [
      require.resolve("postject/dist/cli.js"),
      input.outputPath,
      "NODE_SEA_BLOB",
      blobPath,
      "--sentinel-fuse",
      "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    ],
    input.verbose,
  );
}, Effect.scoped);

// Kernels map LOAD segments in whole pages. Checking at 64 KiB covers 4, 16, and 64 KiB kernels.
export function assertLinuxPageCompatibility(bytes: Uint8Array, arch: "arm64" | "x64") {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 64 ||
    view.getUint32(0, false) !== 0x7f454c46 ||
    bytes[4] !== 2 ||
    bytes[5] !== 1 ||
    view.getUint16(18, true) !== (arch === "arm64" ? 183 : 62)
  ) {
    throw new Error(`Expected a little-endian ELF64 ${arch} executable.`);
  }
  const tableOffset = Number(view.getBigUint64(32, true));
  const entrySize = view.getUint16(54, true);
  const count = view.getUint16(56, true);
  if (
    !Number.isSafeInteger(tableOffset) ||
    entrySize < 56 ||
    count === 0 ||
    tableOffset + entrySize * count > bytes.length
  ) {
    throw new Error("Invalid ELF program header table.");
  }
  const pageSize = arch === "arm64" ? 0x10000n : 0x1000n;
  const pageLabel = `${pageSize / 1024n} KiB`;
  const ranges: Array<{ start: bigint; end: bigint }> = [];
  for (let index = 0; index < count; index++) {
    const header = tableOffset + index * entrySize;
    if (view.getUint32(header, true) !== 1) continue;
    const offset = view.getBigUint64(header + 8, true);
    const address = view.getBigUint64(header + 16, true);
    const size = view.getBigUint64(header + 40, true);
    if (offset % pageSize !== address % pageSize) {
      throw new Error(`${arch} LOAD segment ${index} is incompatible with ${pageLabel} pages.`);
    }
    if (size === 0n) continue;
    const start = address / pageSize;
    const end = (address + size + pageSize - 1n) / pageSize;
    if (ranges.some((range) => start < range.end && range.start < end)) {
      throw new Error(`${arch} LOAD segments overlap on a ${pageLabel} page (segment ${index}).`);
    }
    ranges.push({ start, end });
  }
  if (ranges.length === 0) throw new Error("ELF executable has no LOAD segments.");
}
