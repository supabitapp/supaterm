// oxlint-disable effecttsgo/node-builtin-import -- plain Node script that builds the static share site.
// Builds share.supaterm.com into apps/web/dist-share: the guest page and its WebAssembly tunnel.
// Needs the wasm32-unknown-unknown Rust target, a clang and an llvm-ar that know it, and the
// wasm-bindgen CLI at the version native/iroh-guest/Cargo.toml pins.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { resolveWebIconOverrides } from "../../../scripts/lib/brand-assets.ts";

const webDir = NodeURL.fileURLToPath(new URL("../", import.meta.url));
const crateDir = NodePath.resolve(webDir, "../../native/iroh-guest");
const outDir = NodePath.join(webDir, "dist-share");
const target = "wasm32-unknown-unknown";

const run = (command: string, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv = {}) =>
  NodeChildProcess.execFileSync(command, args, {
    cwd: webDir,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });

run("vp", ["build"], { SUPATERM_WEB_TARGET: "share", SUPATERM_WEB_SOURCEMAP: "false" });
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  NodeFS.copyFileSync(NodePath.resolve(webDir, "../..", file), NodePath.join(outDir, file));
}
for (const icon of resolveWebIconOverrides("production", outDir)) {
  NodeFS.copyFileSync(
    NodePath.resolve(webDir, "../..", icon.sourceRelativePath),
    icon.targetRelativePath,
  );
}

// The page's HTML names its main script, so shareBootstrap.ts can tell when it has downloaded.
const manifest: Record<string, { readonly file: string } | undefined> = JSON.parse(
  NodeFS.readFileSync(NodePath.join(outDir, ".vite/manifest.json"), "utf8"),
);
const mainScript = manifest["src/share.tsx"];
if (!mainScript) throw new Error("The share page has no chunk for share.tsx.");
const html = NodeFS.readFileSync(NodePath.join(outDir, "share.html"), "utf8");
NodeFS.writeFileSync(
  NodePath.join(outDir, "index.html"),
  html.replace(
    "<head>",
    `<head><link id="share-main" rel="modulepreload" crossorigin href="/${mainScript.file}">`,
  ),
);
NodeFS.rmSync(NodePath.join(outDir, "share.html"));
NodeFS.copyFileSync(
  NodePath.join(webDir, "cloudflare/share-headers.txt"),
  NodePath.join(outDir, "_headers"),
);

run("cargo", [
  "build",
  "--release",
  "--locked",
  "--target",
  target,
  "--manifest-path",
  NodePath.join(crateDir, "Cargo.toml"),
]);
run("wasm-bindgen", [
  NodePath.join(crateDir, "target", target, "release/supaterm_iroh_guest.wasm"),
  "--target",
  "web",
  "--no-typescript",
  "--remove-name-section",
  "--remove-producers-section",
  "--out-dir",
  NodePath.join(outDir, "tunnel"),
]);
