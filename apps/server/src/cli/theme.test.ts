// oxlint-disable effecttsgo/node-builtin-import -- CLI integration exercises the filesystem boundary.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { check } from "proper-lockfile";

import { layerCliRuntime, runCliWith } from "../binCli.ts";
import { resolveHostCliCommand } from "./invocation.ts";
import { editSettingsObject } from "./settingsFile.ts";
import * as HostProcess from "@supaterm/shared/HostProcess";

// Windows chmod cannot force these directory or file permission failures.
const windowsHost = HostProcess.Platform.defaultValue() === "win32";

const runCli = (args: ReadonlyArray<string>) =>
  runCliWith(args, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.merge(layerCliRuntime, TestConsole.layer)),
  );

const makeBaseDir = FileSystem.FileSystem.pipe(
  Effect.flatMap((fs) => fs.makeTempDirectoryScoped({ prefix: "supaterm-theme-cli-" })),
  Effect.provide(NodeServices.layer),
);

const settingsPathFor = (baseDir: string) => NodePath.join(baseDir, "userdata", "settings.json");

const NIGHTFALL_THEME_JSON = `${JSON.stringify({
  name: "Nightfall",
  appearance: "dark",
  canvas: "#1a1b26",
  accent: "#7aa2f7",
})}\n`;
const JUNK_THEME_JSON = `${JSON.stringify({ name: "Junk" })}\n`;

const readSettings = (baseDir: string): Record<string, unknown> => {
  const raw = NodeFS.readFileSync(settingsPathFor(baseDir), "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
};

const writeSettings = (baseDir: string, settings: Record<string, unknown>) => {
  NodeFS.mkdirSync(NodePath.dirname(settingsPathFor(baseDir)), { recursive: true });
  NodeFS.writeFileSync(settingsPathFor(baseDir), `${JSON.stringify(settings, null, 2)}\n`);
};

describe("supaterm theme", () => {
  it.effect("writes a default theme when no settings file exists yet", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      yield* runCli(["theme", "set", "nord", "--base-dir", baseDir]);
      assert.equal(readSettings(baseDir).defaultTheme, "nord");
    }),
  );

  it.effect("preserves settings it does not recognise", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      writeSettings(baseDir, {
        enableProviderUpdateChecks: false,
        somethingFromANewerBuild: { nested: true },
      });

      yield* runCli(["theme", "set", "nord", "--base-dir", baseDir]);

      const settings = readSettings(baseDir);
      assert.equal(settings.defaultTheme, "nord");
      assert.equal(settings.enableProviderUpdateChecks, false);
      assert.deepEqual(settings.somethingFromANewerBuild, { nested: true });
    }),
  );

  it.effect("publishes a .json theme file under its filename and sets it", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const themeFile = NodePath.join(baseDir, "nightfall.json");
      NodeFS.writeFileSync(themeFile, NIGHTFALL_THEME_JSON);

      yield* runCli(["theme", "set", themeFile, "--base-dir", baseDir]);

      const published = NodePath.join(baseDir, "userdata", "themes", "nightfall.json");
      assert.equal(NodeFS.readFileSync(published, "utf8"), NIGHTFALL_THEME_JSON);
      assert.equal(readSettings(baseDir).defaultTheme, "nightfall");
      const residue = NodeFS.readdirSync(NodePath.dirname(published)).filter(
        (entry) => !entry.endsWith(".json"),
      );
      assert.deepEqual(residue, []);
    }),
  );

  it.effect("names the clear command for the same home when no theme is given", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;

      const failure = yield* runCli(["theme", "set", "  ", "--base-dir", baseDir]).pipe(
        Effect.flip,
      );

      const { command } = yield* resolveHostCliCommand("theme clear", ["--base-dir", baseDir]);
      assert.include(String(failure), `run \`${command}\` to remove the theme`);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("rejects a file that is not a theme and sets nothing", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const themeFile = NodePath.join(baseDir, "junk.json");
      NodeFS.writeFileSync(themeFile, JUNK_THEME_JSON);

      const failure = yield* runCli(["theme", "set", themeFile, "--base-dir", baseDir]).pipe(
        Effect.flip,
      );

      assert.include(String(failure), "not a valid theme file");
      assert.equal(NodeFS.existsSync(NodePath.join(baseDir, "userdata", "themes")), false);
      assert.equal(NodeFS.existsSync(settingsPathFor(baseDir)), false);
    }),
  );

  it.effect("rejects a theme whose CSS loads remote files and sets nothing", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const themeFile = NodePath.join(baseDir, "remote-css.json");
      NodeFS.writeFileSync(
        themeFile,
        `${JSON.stringify({
          name: "Remote CSS",
          appearance: "dark",
          canvas: "#1a1b26",
          accent: "#7aa2f7",
          css: '@import url("https://example.com/theme.css");',
        })}\n`,
      );

      const failure = yield* runCli(["theme", "set", themeFile, "--base-dir", baseDir]).pipe(
        Effect.flip,
      );

      assert.include(
        String(failure),
        'Theme "remote-css" has CSS that loads files. Remove @import, image-set(), and url() that is not data: or #id.',
      );
      assert.equal(NodeFS.existsSync(NodePath.join(baseDir, "userdata", "themes")), false);
      assert.equal(NodeFS.existsSync(settingsPathFor(baseDir)), false);
    }),
  );

  it.effect("keeps an update that lands while the new settings are being written", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* makeBaseDir;
      writeSettings(baseDir, { existing: true });
      let interrupted = false;
      const racingFs = FileSystem.FileSystem.of({
        ...fs,
        makeTempDirectory: (options) =>
          Effect.suspend(() => {
            if (!interrupted) {
              interrupted = true;
              writeSettings(baseDir, { existing: true, environmentName: "Alpha" });
            }
            return fs.makeTempDirectory(options);
          }),
      });

      yield* editSettingsObject(settingsPathFor(baseDir), (settings) => ({
        ...settings,
        defaultTheme: "ocean",
      })).pipe(Effect.provideService(FileSystem.FileSystem, racingFs));

      assert.deepEqual(readSettings(baseDir), {
        existing: true,
        environmentName: "Alpha",
        defaultTheme: "ocean",
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("holds one lock through the rename for every path to the same settings file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* makeBaseDir;
      writeSettings(baseDir, { existing: true });
      const settingsPath = settingsPathFor(baseDir);
      const lockfilePath = NodePath.join(baseDir, "userdata", ".settings.json.lock");
      const linkedDir = NodePath.join(baseDir, "linked");
      NodeFS.symlinkSync(
        NodePath.dirname(settingsPath),
        linkedDir,
        windowsHost ? "junction" : "dir",
      );
      const heldAtRename: boolean[] = [];
      const observedFs = FileSystem.FileSystem.of({
        ...fs,
        rename: (from, to) =>
          Effect.promise(() => check(settingsPath, { realpath: false, lockfilePath })).pipe(
            Effect.tap((held) => Effect.sync(() => heldAtRename.push(held))),
            Effect.andThen(fs.rename(from, to)),
          ),
      });

      for (const path of [settingsPath, NodePath.join(linkedDir, "settings.json")]) {
        yield* editSettingsObject(path, (settings) => settings).pipe(
          Effect.provideService(FileSystem.FileSystem, observedFs),
        );
        assert.isFalse(NodeFS.existsSync(lockfilePath));
      }
      assert.deepEqual(heldAtRename, [true, true]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.skipIf(windowsHost)("restores the previous theme when a re-publish fails to set", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      writeSettings(baseDir, {});
      const userdataDir = NodePath.dirname(settingsPathFor(baseDir));
      const themesDir = NodePath.join(userdataDir, "themes");
      NodeFS.mkdirSync(themesDir, { recursive: true });
      const publishedPath = NodePath.join(themesDir, "nightfall.json");
      const previous =
        '{ "name": "Old Nightfall", "appearance": "dark", "canvas": "#000000", "accent": "#ffffff" }\n';
      NodeFS.writeFileSync(publishedPath, previous);
      const themeFile = NodePath.join(baseDir, "nightfall.json");
      NodeFS.writeFileSync(themeFile, NIGHTFALL_THEME_JSON);

      NodeFS.chmodSync(userdataDir, 0o555);
      try {
        yield* runCli(["theme", "set", themeFile, "--base-dir", baseDir]).pipe(Effect.flip);
        assert.equal(NodeFS.readFileSync(publishedPath, "utf8"), previous);
      } finally {
        NodeFS.chmodSync(userdataDir, 0o755);
      }
    }),
  );
  it.effect("leaves a theme the policy locks and refuses another one", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      writeSettings(baseDir, { defaultTheme: "nord" });
      const policyPath = NodePath.join(baseDir, "policy.json");
      NodeFS.writeFileSync(
        policyPath,
        JSON.stringify({
          schemaVersion: 1,
          organization: "Example Corp",
          settings: { defaultTheme: { value: "dracula", locked: true } },
        }),
      );
      const underPolicy = Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnv({ env: { SUPATERM_DEV_MANAGED_POLICY_PATH: policyPath } }),
        ),
      );

      yield* runCli(["theme", "set", "dracula", "--base-dir", baseDir]).pipe(underPolicy);
      assert.equal(readSettings(baseDir).defaultTheme, "nord");

      const refused = yield* Effect.flip(
        runCli(["theme", "clear", "--base-dir", baseDir]).pipe(underPolicy),
      );
      assert.include(String(refused), "defaultTheme is managed by Example Corp");
      assert.equal(readSettings(baseDir).defaultTheme, "nord");
    }),
  );

  it.effect("records a set generation and clears it with the theme", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      yield* runCli(["theme", "set", "nord", "--base-dir", baseDir]);
      const setAt = readSettings(baseDir).defaultThemeSetAt;
      assert.equal(typeof setAt, "string");

      yield* runCli(["theme", "clear", "--base-dir", baseDir]);
      const cleared = readSettings(baseDir);
      assert.equal(Object.hasOwn(cleared, "defaultTheme"), false);
      assert.equal(Object.hasOwn(cleared, "defaultThemeSetAt"), false);
    }),
  );

  it.effect("honors SUPATERM_HOME like the rest of the CLI", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      yield* runCli(["theme", "set", "nord"]).pipe(
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { SUPATERM_HOME: baseDir } })),
        ),
      );
      assert.equal(readSettings(baseDir).defaultTheme, "nord");
    }),
  );

  // Deciding on existence alone would publish ./nord instead of selecting the
  // built-in, purely because of what happens to be in the working directory.
  it.effect("treats a bare id as an id even when a file shares its name", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const cwdFile = NodePath.join(baseDir, "nord");
      NodeFS.writeFileSync(cwdFile, NIGHTFALL_THEME_JSON);

      const previous = process.cwd();
      process.chdir(baseDir);
      try {
        yield* runCli(["theme", "set", "nord", "--base-dir", baseDir]);
      } finally {
        process.chdir(previous);
      }

      assert.equal(readSettings(baseDir).defaultTheme, "nord");
      assert.equal(
        NodeFS.existsSync(NodePath.join(baseDir, "userdata", "themes", "nord.json")),
        false,
      );
    }),
  );

  it.effect("refuses a settings file that is not a JSON object", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      NodeFS.mkdirSync(NodePath.dirname(settingsPathFor(baseDir)), { recursive: true });
      NodeFS.writeFileSync(settingsPathFor(baseDir), "[1, 2, 3]\n");

      const failure = yield* runCli(["theme", "set", "nord", "--base-dir", baseDir]).pipe(
        Effect.flip,
      );

      assert.include(String(failure), "not a JSON object");
    }),
  );
});
