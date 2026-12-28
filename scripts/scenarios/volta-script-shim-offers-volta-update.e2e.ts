import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

// Windows Volta 2 writes `bin/<tool>` scripts that run `volta run`, not links to `volta-shim`.
// The fake `volta` only reports a version, so nothing installs or reaches a model. The latest
// version comes from npm's registry through the host's npm, which the server finds first on PATH.
const VOLTA_SCRIPT_SHIM = '#!/bin/bash\nvolta run "$(basename $0)" "$@"\n';
const FAKE_VOLTA = '#!/bin/sh\n[ "$1 $3" = "run --version" ] && echo 2.1.2 && exit 0\nexit 1\n';

const SettingsJson = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({ providerInstances: Schema.Record(Schema.String, Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);

const decodeSettings = Schema.decodeEffect(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

const installVoltaOpenCode = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const voltaHome = path.join(SCENARIO_HOME, "Volta");
  const shim = path.join(voltaHome, "bin", "opencode");
  const executable = (file: string, text: string) =>
    fs
      .makeDirectory(path.dirname(file), { recursive: true })
      .pipe(Effect.andThen(fs.writeFileString(file, text)), Effect.andThen(fs.chmod(file, 0o755)));
  yield* executable(shim, VOLTA_SCRIPT_SHIM);
  yield* fs.makeDirectory(path.join(voltaHome, "tools", "image", "packages", "@opencode", "cli"), {
    recursive: true,
  });
  // The scenario home's `bin` is on the server's PATH.
  yield* executable(path.join(SCENARIO_HOME, "bin", "volta"), FAKE_VOLTA);

  const settingsPath = path.join(SCENARIO_HOME, "userdata", "settings.json");
  const settings = yield* decodeSettings(yield* fs.readFileString(settingsPath));
  const opencode = { driver: "opencode", enabled: true, config: { binaryPath: shim } };
  yield* fs.writeFileString(
    settingsPath,
    yield* encodeSettings({
      ...settings,
      providerInstances: { ...settings.providerInstances, opencode },
    }),
  );
});

test(
  "OpenCode installed through a Volta script shim offers a Volta update",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await browser.emulateMedia({ colorScheme: "dark" });
    await supaterm.project("demo");
    await runPromise(installVoltaOpenCode);
    await supaterm.open("/settings/providers?instanceId=opencode");

    await expect(screen.getByRole("button", "Update now")).toBeVisible({ timeout: 60_000 });
    await app.screenshot("update-details");
    const command = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl ?? "");
        const { providers } = yield* client["server.getConfig"]({});
        return providers.find((provider) => provider.instanceId === "opencode")?.versionAdvisory
          ?.updateCommand;
      }).pipe(Effect.scoped),
    );
    expect(command).toBe("volta install @opencode/cli@latest");
  },
);
