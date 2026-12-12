import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Flag } from "effect/cli";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { run } from "../scenarios/shell.ts";
import { DeviceError } from "./device.ts";

export const deviceTargetFlag = Flag.String("device-target").pipe(
  Flag.withDescription(
    "Path to a JSON file containing command and targetArgs from device_open. Use a dedicated test device.",
  ),
);

export const DeviceTarget = Schema.fromJsonString(
  Schema.Struct({
    command: Schema.NonEmptyString,
    targetArgs: Schema.Array(Schema.String),
  }),
);
export type DeviceTarget = typeof DeviceTarget.Type;
const decodeTarget = Schema.decodeEffect(DeviceTarget);

export const readTarget = Effect.fn("mobileBehavior.readTarget")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(file).pipe(
    Effect.flatMap(decodeTarget),
    Effect.mapError(
      (cause) =>
        new DeviceError({
          cause,
          message:
            "Expected --device-target to name a readable JSON file with command (string) and targetArgs (string array).",
        }),
    ),
  );
});

export const abiFlag = Flag.Literals("abi", ["x86_64", "arm64-v8a"]).pipe(
  Flag.withDescription("Android emulator ABI."),
  Flag.withDefault("x86_64" as const),
);

export const hostFlag = Flag.String("host").pipe(
  Flag.withDescription(
    "Host or IP the device uses to reach the server and Metro. Defaults to 127.0.0.1 for iOS or 10.0.2.2 for Android. Set this for remote devices.",
  ),
  Flag.optional,
);

export const defaultHost = (platform: "ios" | "android") =>
  platform === "android" ? "10.0.2.2" : "127.0.0.1";

export function boundPlatform(target: DeviceTarget) {
  const index = target.targetArgs.indexOf("--platform");
  return index === -1 ? undefined : target.targetArgs[index + 1];
}

export const shellArg = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export const installClient = Effect.fn("mobileBehavior.installClient")(function* (
  checkout: string,
  platform: "ios" | "android",
  abi: "x86_64" | "arm64-v8a",
  target: DeviceTarget,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped();
  const launcher = path.join(dir, "agent-device");
  yield* fs.writeFileString(
    launcher,
    `#!/bin/sh\nexec ${shellArg(target.command)} "$@" ${target.targetArgs.map(shellArg).join(" ")}\n`,
    { mode: 0o700 },
  );
  yield* run(
    yield* HostProcess.ExecutablePath,
    [
      path.join(checkout, "scripts/mobile-native-client.ts"),
      "ensure",
      platform,
      "--agent-device",
      launcher,
      "--abi",
      abi,
    ],
    { echo: true },
  );
}, Effect.scoped);
