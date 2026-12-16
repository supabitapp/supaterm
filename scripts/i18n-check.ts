#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;

for (const app of APPS) {
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd: NodePath.join(root, app), encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    console.error(`${app}: catalogs are out of date\n${gt.stdout}${gt.stderr}`);
  }
}

// gt only compares keys, so a locale value pasted in a different shape than English ships unnoticed.
const shape = (value: unknown) =>
  Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
for (const app of APPS) {
  const dir = NodePath.join(root, app, "src/i18n/translations");
  const read = (file: string): Record<string, unknown> =>
    JSON.parse(NodeFS.readFileSync(NodePath.join(dir, file), "utf8"));
  const english = read("en.json");
  for (const file of NodeFS.readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    const malformed = Object.entries(read(file))
      .filter(([key, value]) => key in english && shape(value) !== shape(english[key]))
      .map(([key]) => key);
    if (malformed.length > 0) {
      failed = true;
      console.error(`${app}/${file}: values shaped unlike en.json: ${malformed.join(", ")}`);
    }
  }
}

if (failed) {
  console.error(
    "\nRun `vp run i18n:generate` in the app, then translate any new keys in every locale catalog.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
