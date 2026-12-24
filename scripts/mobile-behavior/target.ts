import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Flag from "effect/cli/Flag";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { run } from "../scenarios/shell.ts";
import { APP_ID, DeviceError } from "./device.ts";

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

const decodeAndroidAbi = Schema.decodeUnknownEffect(Schema.Literals(["x86_64", "arm64-v8a"]));

/** This machine's ABI, unless `SUPATERM_ANDROID_ABI` names the one of a device hosted elsewhere. */
export const androidAbi = Effect.gen(function* () {
  const requested = (yield* HostProcess.Environment).SUPATERM_ANDROID_ABI;
  if (requested) return yield* decodeAndroidAbi(requested);
  return (yield* HostProcess.Architecture) === "arm64" ? "arm64-v8a" : "x86_64";
});

export function deviceEnvAllowed(name: string) {
  if (name.startsWith("E2E_AGENT_DEVICE_POOL_")) return false;
  return ![
    "AGENT_DEVICE_DAEMON_AUTH_TOKEN",
    "SIMLOCK_AGENT_DEVICE_URL",
    "E2E_AGENT_DEVICE_POOL_",
  ].some((key) => (name.endsWith("*") ? key.startsWith(name.slice(0, -1)) : key === name));
}

const preparedClients = new Map<string, string>();
const clientKey = (checkout: string, platform: "ios" | "android", abi: string) =>
  `${checkout}/${platform === "ios" ? platform : `android-${abi}`}`;

const decodePrepared = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ fingerprint: Schema.String })),
);

/** Builds the dev client for the checkout's native code on a cache miss and returns its path. */
export const prepareDevClient = Effect.fn("mobileBehavior.prepareDevClient")(function* (
  platform: "ios" | "android",
  checkout?: string,
  requestedAbi?: string,
) {
  const path = yield* Path.Path;
  const abi = requestedAbi ?? (yield* androidAbi);
  const cwd = path.resolve(
    checkout ?? (yield* path.fromFileUrl(new URL("../../", import.meta.url))),
  );
  const environment = yield* HostProcess.Environment;
  const prepared = yield* run(
    yield* HostProcess.ExecutablePath,
    [
      "scripts/mobile-native-client.ts",
      "ensure",
      platform,
      "--prepare",
      ...(platform === "android" ? ["--abi", abi] : []),
    ],
    {
      cwd,
      echo: true,
      env: Object.fromEntries(
        Object.entries(environment).filter(([name]) => deviceEnvAllowed(name)),
      ),
    },
  );
  const { fingerprint } = yield* decodePrepared(prepared.stdout.trim().split("\n").at(-1) ?? "");
  const artifacts = path.join(
    yield* HostProcess.HomeDirectory,
    ".cache/supaterm/native-clients/artifacts",
  );
  const client =
    platform === "ios"
      ? path.join(artifacts, "ios/development", fingerprint, "SupatermDev.app")
      : path.join(artifacts, `android/development-${abi}`, fingerprint, "app-debug.apk");
  preparedClients.set(clientKey(cwd, platform, abi), client);
  return client;
});

export const installClient = Effect.fn("mobileBehavior.installClient")(function* (
  checkout: string,
  platform: "ios" | "android",
  abi: "x86_64" | "arm64-v8a",
  target: DeviceTarget,
) {
  const client = preparedClients.get(clientKey(checkout, platform, abi));
  if (client) {
    yield* run(target.command, ["install", APP_ID, client, ...target.targetArgs]).pipe(
      Effect.mapError(
        (cause) =>
          new DeviceError({ message: `Failed to install the prepared ${platform} client.`, cause }),
      ),
    );
    return;
  }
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
