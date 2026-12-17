const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { resolveAppleTeamId } = require("./apple-team.cjs");

const [ipa, bundleId, report] = process.argv.slice(2);
const iosTeamId = resolveAppleTeamId(process.env.IOS_SIGNING_TEAM_ID);
const run = (command, args, input) => execFileSync(command, args, { encoding: "utf8", input });
const plist = (path, key, input) =>
  run("plutil", ["-extract", key, "raw", "-o", "-", "--", path], input).trim();

const dir = mkdtempSync(join(tmpdir(), "verify-ipa-"));
try {
  run("ditto", ["-x", "-k", ipa, dir]);
  const apps = readdirSync(join(dir, "Payload")).filter((name) => name.endsWith(".app"));
  if (apps.length !== 1) throw new Error("Expected one application in the IPA.");
  const app = join(dir, "Payload", apps[0]);
  const extensions = readdirSync(join(app, "PlugIns")).filter((name) => name.endsWith(".appex"));
  const targets = [app, ...extensions.map((name) => join(app, "PlugIns", name))];
  const expected = new Set(
    ["", ".widgets", ".sharing", ".live-activity", ".notification-service"].map(
      (suffix) => bundleId + suffix,
    ),
  );
  const signingTargets = {};
  for (const target of targets) {
    const identifier = plist(join(target, "Info.plist"), "CFBundleIdentifier");
    if ((target === app && identifier !== bundleId) || !expected.delete(identifier)) {
      throw new Error(`Unexpected iOS signing target: ${identifier}`);
    }
    run("codesign", [
      "--verify",
      "--strict",
      "-R",
      `=anchor apple generic and certificate leaf[subject.OU] = "${iosTeamId}"`,
      target,
    ]);
    const entitlements = run("codesign", ["-d", "--entitlements", "-", "--xml", target]);
    const profile = run("security", ["cms", "-D", "-i", join(target, "embedded.mobileprovision")]);
    const signedAppId = plist("-", "application-identifier", entitlements);
    if (
      plist("-", "com\\.apple\\.developer\\.team-identifier", entitlements) !== iosTeamId ||
      plist("-", "TeamIdentifier.0", profile) !== iosTeamId ||
      !signedAppId.endsWith(`.${identifier}`) ||
      plist("-", "Entitlements.application-identifier", profile) !== signedAppId
    ) {
      throw new Error(
        `Signing entitlements or provisioning profile do not match ${iosTeamId} for ${identifier}.`,
      );
    }
    signingTargets[identifier] = {
      profileId: plist("-", "UUID", profile),
      applicationIdentifier: signedAppId,
      entitlementsSha256: createHash("sha256").update(entitlements).digest("hex"),
    };
  }
  if (expected.size > 0)
    throw new Error(`Missing iOS signing targets: ${[...expected].join(", ")}`);

  const runtimeSetting = plist(join(app, "Expo.plist"), "EXUpdatesRuntimeVersion");
  const runtimeVersion =
    runtimeSetting === "file:fingerprint"
      ? readFileSync(join(app, "EXUpdates.bundle", "fingerprint"), "utf8").trim()
      : runtimeSetting;
  if (!runtimeVersion) throw new Error("Empty iOS runtime version.");
  const identity = { iosTeamId, runtimeVersion, signingTargets };
  writeFileSync(report, JSON.stringify(identity));
} finally {
  rmSync(dir, { force: true, recursive: true });
}
