const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const moduleDir = path.resolve(__dirname, "..");
const project = path.resolve(moduleDir, "../../../..");
const script = path.join(__dirname, "build-native.sh");

function sourceHash(root = project) {
  const inputs = [
    "native/iroh/Cargo.toml",
    "native/iroh/Cargo.lock",
    "native/iroh/src/**/*",
    "apps/mobile/modules/supaterm-iroh/Sources/SupatermIrohFFI/*",
    "apps/mobile/modules/supaterm-iroh/scripts/build-native.sh",
  ];
  const files = fs
    .globSync(inputs, { cwd: root })
    .map((file) => file.replaceAll(path.sep, "/"))
    .sort();
  const hash = createHash("sha256");
  for (const file of files) {
    const source = path.join(root, file);
    if (fs.statSync(source).isFile()) {
      const bytes = fs.readFileSync(source);
      hash.update(file).update(`\0${bytes.length}\0`).update(bytes);
    }
  }
  return hash.digest("hex");
}

function androidNdk() {
  if (process.env.ANDROID_NDK_HOME) return process.env.ANDROID_NDK_HOME;
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(os.homedir(), os.platform() === "darwin" ? "Library/Android/sdk" : "Android/Sdk");
  const root = path.join(sdk, "ndk");
  const latest = fs
    .readdirSync(root)
    .filter((name) => /^\d/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  if (!latest) throw new Error("Install the Android NDK or set ANDROID_NDK_HOME");
  return path.join(root, latest);
}

function nativeInputs(platform) {
  if (platform !== "ios" && platform !== "android") throw new Error("Expected ios or android");
  const ndk = platform === "android" ? androidNdk() : undefined;
  const toolchain = ndk
    ? fs.readFileSync(path.join(ndk, "source.properties"))
    : execFileSync("xcodebuild", ["-version"]);
  const sources = sourceHash();
  const key = createHash("sha256")
    .update(sources)
    .update(execFileSync("rustc", ["-vV"]))
    .update(toolchain)
    .digest("hex");
  return { key, sources, ndk };
}

function ensureNative(platform) {
  const { key, sources, ndk } = nativeInputs(platform);
  const root = path.join(os.homedir(), ".cache/supaterm/iroh", platform);
  const cached = path.join(root, key);
  const output = ndk ? "android" : "SupatermIrohFFI.xcframework";
  if (!fs.existsSync(cached)) {
    fs.mkdirSync(root, { recursive: true });
    const stage = fs.mkdtempSync(path.join(root, ".build-"));
    try {
      execFileSync("bash", [script, platform, stage], {
        stdio: "inherit",
        env: { ...process.env, ANDROID_NDK_HOME: ndk },
      });
      if (sourceHash() !== sources) throw new Error("Iroh sources changed during the build");
      try {
        fs.renameSync(path.join(stage, output), cached);
      } catch (error) {
        if (!fs.existsSync(cached)) throw error;
      }
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  } else {
    console.log(`[supaterm-iroh] using cached ${platform} libraries ${key}`);
  }
  const destination = path.join(moduleDir, "Vendor", output);
  fs.rmSync(destination, { recursive: true, force: true });
  fs.cpSync(cached, destination, { recursive: true });
}

module.exports = { sourceHash, ensureNative };
if (require.main === module) {
  if (process.argv[3] === "--key") console.log(nativeInputs(process.argv[2]).key);
  else ensureNative(process.argv[2]);
}
