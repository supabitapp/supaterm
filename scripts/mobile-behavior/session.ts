// oxlint-disable effecttsgo/node-builtin-import -- owns Metro.

import * as NodePath from "node:path";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";

import { freePort } from "../metrics/core/run.ts";
import { boundPlatform, installClient, type DeviceTarget } from "./target.ts";
import { APP_ID, DeviceError, makeDevice, SCHEME, type ProbeState } from "./device.ts";
import {
  bindHost,
  spawnLogged,
  startEnvironment,
  uuid,
  type EnvironmentOptions,
} from "./environment.ts";
import { serveReleaseBytecode } from "./release-bytecode.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");

export type Build = "dev" | "release";

const startMetro = Effect.fn("session.startMetro")(function* (input: {
  readonly host: string;
  readonly out: string;
  readonly checkout?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly build?: Build;
}) {
  const checkout = input.checkout ?? REPO_ROOT;
  const release = input.build === "release";
  const port = yield* freePort;
  const metroPort = release ? yield* freePort : port;
  yield* spawnLogged(
    ChildProcess.make(
      process.execPath,
      [
        "node_modules/expo/bin/cli",
        "start",
        "--dev-client",
        "--scheme",
        SCHEME,
        bindHost(input.host) === "127.0.0.1" ? "--localhost" : "--lan",
        "--port",
        String(metroPort),
        ...(release ? ["--no-dev", "--minify"] : []),
      ],
      {
        cwd: NodePath.join(checkout, "apps/mobile"),
        stdin: "ignore",
        extendEnv: true,
        env: {
          APP_VARIANT: "development",
          CI: "1",
          EXPO_OFFLINE: "1",
          SUPATERM_IOS_PERSONAL_TEAM: "0",
          EXPO_NO_METRO_LAZY: "1",
          EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE: "1",
          REACT_NATIVE_PACKAGER_HOSTNAME: input.host,
          ...input.env,
        },
        forceKillAfter: "10 seconds",
      },
    ),
    NodePath.join(input.out, "metro.log"),
  ).pipe(Effect.mapError((cause) => new DeviceError({ message: "Starting Metro failed.", cause })));
  const metro = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt++) {
    const ready = yield* HttpClient.get(`http://127.0.0.1:${metroPort}/status`).pipe(
      Effect.flatMap((response) => response.text),
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ""),
    );
    if (ready.includes("running")) break;
    if (attempt >= 120)
      return yield* new DeviceError({
        message: `Metro never started; see ${input.out}/metro.log.`,
      });
    yield* Effect.sleep("1 second");
  }
  if (!release) return metro;
  yield* Console.error("Compiling the production bundle to Hermes bytecode (a few minutes)...");
  const bytes = yield* serveReleaseBytecode({
    port,
    metroPort,
    checkout,
    out: input.out,
    host: bindHost(input.host),
  });
  yield* Console.error(`Serving ${Math.round(bytes / 1024)} KB of release bytecode on ${metro}.`);
  return metro;
});

interface SessionOptions {
  readonly out: string;
  readonly host: string;
  readonly target: DeviceTarget;
  readonly platform: "ios" | "android";
  readonly abi: "x86_64" | "arm64-v8a";
  readonly longTurns: number;
  readonly homeThreads?: number;
  readonly checkout?: string;
  readonly metroEnv?: Readonly<Record<string, string>>;
  readonly build?: Build;
  readonly environment?: EnvironmentOptions;
}

export const startSession = Effect.fn("session.start")(function* (options: SessionOptions) {
  const platform = boundPlatform(options.target);
  if (platform && platform !== options.platform)
    return yield* new DeviceError({
      message: `Device platform mismatch. Expected ${options.platform}, received ${platform}.`,
    });
  yield* installClient(
    options.checkout ?? REPO_ROOT,
    options.platform,
    options.abi,
    options.target,
  );
  const env = yield* startEnvironment({
    baseDir: options.out,
    deviceHost: options.host,
    ...options.environment,
  });
  for (let index = 0; index < (options.homeThreads ?? 0); index++) {
    yield* env.createEmptyThread(`Bench inbox thread ${index + 1}`);
  }
  const tag = (yield* uuid).slice(0, 4);
  yield* Console.error(`Seeding a ${options.longTurns}-turn thread on ${env.origin}...`);
  const longTitle = `Long settled thread ${tag}`;
  const longThread: ThreadId = yield* env.longThread(longTitle, options.longTurns);

  const metro = yield* startMetro({
    host: options.host,
    out: options.out,
    ...(options.checkout ? { checkout: options.checkout } : {}),
    ...(options.metroEnv ? { env: options.metroEnv } : {}),
    ...(options.build ? { build: options.build } : {}),
  });
  const metroUrl = new URL(metro);
  metroUrl.hostname = options.host;
  const device = makeDevice({
    target: options.target,
    metro,
    deviceMetro: metroUrl,
    platform: options.platform,
  });
  yield* Console.error(`Opening the dev client against ${metroUrl.origin}...`);
  const launchUrl = `${SCHEME}://expo-development-client/?url=${encodeURIComponent(metroUrl.origin)}&disableOnboarding=1&disableFab=1&disableAutoLaunch=1`;
  const launch = Effect.fn("session.launch")(function* () {
    yield* device.run(
      [
        "open",
        APP_ID,
        "--relaunch",
        "--metro-host",
        metroUrl.hostname,
        "--metro-port",
        metroUrl.port,
        "--launch-url",
        launchUrl,
      ],
      240_000,
    );
    for (let attempt = 0; ; attempt++) {
      const loaded = yield* device
        .evaluate("typeof __supatermBehavior")
        .pipe(Effect.orElseSucceed(() => ""));
      if (loaded === "object") break;
      if (options.platform !== "android" && attempt % 5 === 0) {
        yield* device.acceptOpenPrompt.pipe(Effect.ignore);
      }
      if (attempt > 120)
        return yield* new DeviceError({
          message:
            "The probe never loaded. Is this a dev client built from this checkout's native fingerprint?",
        });
      yield* Effect.sleep("2 seconds");
    }
  });
  yield* launch();
  const initial = yield* device.waitFor(
    "the saved environment catalog",
    (state) => state.catalogReady && state.route !== null,
    60_000,
  );
  if (initial.environments.length)
    return yield* new DeviceError({
      message:
        "The test catalog already contains a connection. Use a dedicated device with an empty test catalog.",
    });
  yield* Effect.addFinalizer(() =>
    device.removeEnvironment(env.environmentId).pipe(
      Effect.andThen(
        device.waitFor(
          "scratch environment removal",
          (state) => state.catalogReady && !state.environments.includes(env.environmentId),
        ),
      ),
      Effect.catch(() =>
        Console.error(`Could not verify removal of scratch environment ${env.environmentId}.`),
      ),
    ),
  );
  const pairing = yield* env.pairingUrl();
  if (options.build === "release") {
    if ((yield* device.pair(pairing)) === false)
      return yield* new DeviceError({ message: "Could not pair the release bundle." });
  } else {
    yield* device.openUrl(
      `${SCHEME}://connections/new?pairingUrl=${encodeURIComponent(pairing)}&autoConnect=1`,
    );
  }
  const seeded = (state: ProbeState) =>
    state.homeList !== null &&
    longThread in state.threads &&
    state.environments.includes(env.environmentId);
  yield* device.waitFor("the paired environment's threads on Home", seeded, 60_000);
  const atHome = (state: ProbeState) =>
    seeded(state) && (state.route?.name === "Home" || state.route?.columns === true);
  const reset =
    options.build === "release"
      ? launch().pipe(
          Effect.andThen(device.waitFor("Home or the split layout after launch", atHome, 60_000)),
        )
      : device.reload(atHome);
  return { env, device, metro, longThread, longTitle, reset };
});

export type Session = Effect.Success<ReturnType<typeof startSession>>;
