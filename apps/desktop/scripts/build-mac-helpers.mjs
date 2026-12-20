import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { wakePulse } from "../../../scripts/lib/wake-art.ts";

// oxlint-disable-next-line supaterm/no-global-process-runtime -- Native compilation only runs on the actual macOS host.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({ options: { output: { type: "string" } } });

const root = NodeURL.fileURLToPath(new URL("../../../native/", import.meta.url));

function outputPath(name, file) {
  return values.output
    ? NodePath.join(values.output, name, file)
    : NodePath.join(root, name, "build", file);
}

function compile(name, file, sourceName, flags) {
  const source = NodePath.join(root, name, sourceName);
  const output = outputPath(name, file);
  let current = false;
  try {
    current =
      NodeFS.statSync(output).mtimeMs >=
      Math.max(
        NodeFS.statSync(source).mtimeMs,
        NodeFS.statSync(NodeURL.fileURLToPath(import.meta.url)).mtimeMs,
      );
  } catch {}
  if (!current) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    try {
      NodeChildProcess.execFileSync(
        "clang",
        [
          ...flags,
          "-O2",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-arch",
          "arm64",
          "-arch",
          "x86_64",
          "-mmacosx-version-min=12.0",
          source,
          "-o",
          temporary,
        ],
        { stdio: "inherit" },
      );
      NodeFS.renameSync(temporary, output);
    } finally {
      NodeFS.rmSync(temporary, { force: true });
    }
  }
}

if (hostPlatform === "darwin") {
  compile("sd-eject-guard", "supaterm-sd-eject-guard", "main.c", [
    "-std=c11",
    "-framework",
    "DiskArbitration",
    "-framework",
    "CoreFoundation",
  ]);
  compile("mission-control", "MissionControl.dylib", "MissionControl.m", [
    "-dynamiclib",
    "-fobjc-arc",
    "-framework",
    "Cocoa",
    "-framework",
    "QuartzCore",
  ]);
  const artwork = NodeURL.fileURLToPath(
    import.meta.resolve("@supaterm/brand/app-store-header.png"),
  );
  const wake = outputPath("mission-control", "Wake.png");
  const width = 1920;
  NodeFS.writeFileSync(
    outputPath("mission-control", "Wake.json"),
    JSON.stringify(wakePulse(width)),
  );
  if (
    !NodeFS.existsSync(wake) ||
    NodeFS.statSync(wake).mtimeMs < NodeFS.statSync(artwork).mtimeMs
  ) {
    NodeChildProcess.execFileSync("sips", ["-Z", String(width), artwork, "--out", wake]);
  }
}
