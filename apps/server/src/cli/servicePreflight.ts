import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import {
  installedLauncherVersion,
  preflightServiceUpgrade,
  runningLauncherVersion,
} from "../service/servicePreflight.ts";
import {
  decodeServiceLauncherContext,
  SERVICE_LAUNCHER_CONTEXT_ENV,
} from "../service/serviceProtocol.ts";
import { databaseLiveBytes } from "../persistence/databaseMigrationHead.ts";
import { migrationPrefetchBytes } from "../persistence/Migrations.ts";
import { AGENT_THREAD_ENV } from "../preview/PortScanner.ts";
import * as ProcessRunner from "../processRunner.ts";
import { hostShellWord } from "./invocation.ts";

const encodePreflight = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

// A server can inherit a thread id too, so finding its launcher comes first.
const preflightInput = Effect.fn("cli.service_preflight.input")(function* (
  providedPath: string | undefined,
  launcherProtocol: number,
) {
  const environment = yield* HostProcess.Environment;
  const launcher = decodeServiceLauncherContext(environment[SERVICE_LAUNCHER_CONTEXT_ENV] ?? "");
  if (launcher === undefined) return { databasePath: providedPath, launcherProtocol };
  const running = launcher.waitsForMigrations ? undefined : yield* runningLauncherVersion;
  if (running === undefined && environment[AGENT_THREAD_ENV]) {
    return { databasePath: providedPath, launcherProtocol };
  }
  const configuredHome = environment.SUPATERM_HOME?.trim();
  const databasePath =
    providedPath ??
    (configuredHome
      ? (yield* ServerConfig.deriveServerPaths(configuredHome, undefined)).dbPath
      : undefined);
  if (databasePath === undefined || launcher.waitsForMigrations) {
    return { databasePath, launcherProtocol };
  }
  const available = yield* HostProcess.AvailableMemoryBytes;
  const platform = yield* HostProcess.Platform;
  const path = yield* Path.Path;
  const baseDir = path.dirname(path.dirname(databasePath));
  const home = `--base-dir ${hostShellWord(platform, baseDir)}`;
  return {
    databasePath,
    launcherProtocol,
    trial: {
      // Always pass --base-dir so an outside shell's SUPATERM_HOME cannot redirect the update away
      // from this service.
      updateCommand: `supaterm update ${packageJson.version} --yes ${home}`,
      restartCommand: `supaterm service restart ${home}`,
      runningLauncherVersion: running,
      // A server whose launcher cannot be told may not run under the service at all.
      nextLauncherVersion: running
        ? yield* installedLauncherVersion(baseDir).pipe(Effect.provide(ProcessRunner.layer))
        : undefined,
      launcherVersion:
        launcherProtocol === 3
          ? yield* installedLauncherVersion().pipe(Effect.provide(ProcessRunner.layer))
          : undefined,
      lastUpdate: launcher.update,
      liveBytes: databaseLiveBytes(databasePath),
      cacheBytes: migrationPrefetchBytes(available()),
    },
  };
});

export const servicePreflightCommand = Command.make("__service-preflight", {
  databasePath: Flag.String("database-path").pipe(Flag.optional),
  launcherProtocol: Flag.Int("launcher-protocol"),
}).pipe(
  Command.unlisted,
  Command.withHandler(({ databasePath, launcherProtocol }) =>
    Effect.gen(function* () {
      const input = yield* preflightInput(Option.getOrUndefined(databasePath), launcherProtocol);
      const result = yield* preflightServiceUpgrade(input).pipe(
        Effect.provide(ProcessRunner.layer),
      );
      yield* Console.log(yield* encodePreflight(result));
    }),
  ),
);

export function runServicePreflightCli(args: ReadonlyArray<string>) {
  Command.runWith(servicePreflightCommand, { version: packageJson.version })(args).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain({ disableErrorReporting: true }),
  );
}
