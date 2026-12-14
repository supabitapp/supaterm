const fs = require("node:fs");

// The manifests in scripts/lib/tagged-source-version.ts.
const RELEASE_PACKAGE_FILES = [
  "apps/server/package.json",
  "apps/desktop/package.json",
  "apps/web/package.json",
  "packages/contracts/package.json",
];
const VERSION_LINE = /^( {2}"version": ")[^"]*(",?)$/gm;

// Replaces one string literal, so the result needs no formatter and no dependencies.
function setReleaseVersion(source, version, pattern = VERSION_LINE) {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid release version: '${version}'.`);
  }
  if (source.match(pattern)?.length !== 1) {
    throw new Error("Expected exactly one top-level version in the manifest");
  }
  return source.replace(pattern, `$1${version}$2`);
}

if (require.main === module) {
  const version = process.argv[2] ?? "";
  const targets = new Map(RELEASE_PACKAGE_FILES.map((file) => [file, VERSION_LINE]));
  if (/^\d+\.\d+\.\d+$/.test(version)) {
    targets.set("apps/mobile/app.config.ts", /^(  version: ")[^"]+(",)$/gm);
  }
  for (const [file, pattern] of targets) {
    const source = fs.readFileSync(file, "utf8");
    const next = setReleaseVersion(source, version, pattern);
    if (next !== source) fs.writeFileSync(file, next);
  }
}

module.exports = { RELEASE_PACKAGE_FILES, setReleaseVersion };
