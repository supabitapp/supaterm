import { SERVER_EXIT_CODE_INCOMPATIBLE_DATABASE } from "@supaterm/contracts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import { Command, GlobalFlag } from "effect/cli";
import * as CliError from "effect/cli/CliError";

import { awaitServiceLauncherStop } from "../service/serviceLauncherClient.ts";
import * as ServerConfig from "../config.ts";
import { stopOnLauncherLoss } from "../launcherWatch.ts";
import { limitMallocRetention } from "../process/mallocLimits.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as AutomaticPort from "./automaticPort.ts";
import {
  type CliServerFlags,
  normalizeServerCwdArgument,
  resolveServerConfig,
  sharedServerCommandFlags,
} from "./config.ts";
import { markServerRunning } from "./serverStop.ts";

class IncompatibleDatabaseError extends Schema.TaggedError<IncompatibleDatabaseError>()(
  "IncompatibleDatabaseError",
  { cause: Schema.Defect() },
) {
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_INCOMPATIBLE_DATABASE;
  override get message() {
    return "This build cannot use the database's migration history.";
  }
}

// Untraced: a span that lasts the whole process would parent everything the server does.
const runServerCommand = Effect.fnUntraced(function* (
  flags: CliServerFlags,
  options?: {
    readonly startupPresentation?: ServerConfig.StartupPresentation;
    readonly forceAutoBootstrapProjectFromCwd?: boolean;
    readonly rejectRunningServer?: boolean;
  },
) {
  // Before the server's modules load, so the threads that compile them share arenas.
  yield* limitMallocRetention;
  // Before config resolution, which claims a port and creates directories.
  const [{ runServer }, DatabaseMaintenance] = yield* Effect.promise(() =>
    Promise.all([import("../server.ts"), import("../persistence/DatabaseMaintenance.ts")]),
  );
  const logLevel = yield* GlobalFlag.LogLevel;
  const selectAutomaticPort = yield* AutomaticPort.make.pipe(Effect.provide(ProcessRunner.layer));
  const config = yield* resolveServerConfig(flags, logLevel, { ...options, selectAutomaticPort });
  if (config.autoBootstrapProjectFromCwd && config.cwd !== config.cwd.trimEnd()) {
    return yield* new CliError.UserError({
      cause:
        "Project paths cannot end in whitespace. Rename the folder or start Supaterm from another directory.",
    });
  }
  yield* markServerRunning;
  const run = Effect.raceFirst(
    DatabaseMaintenance.withReclaimOnExit(
      config,
      runServer.pipe(Effect.provideService(ServerConfig.ServerConfig, config)),
    ),
    awaitServiceLauncherStop().pipe(Effect.andThen(Effect.interrupt)),
  );
  if (config.mode !== "desktop" || config.desktopBootstrapToken === undefined) return yield* run;
  return yield* stopOnLauncherLoss(run).pipe(
    Effect.catchTags({
      MigrationError: (cause) =>
        Effect.fail(cause.kind === "BadState" ? new IncompatibleDatabaseError({ cause }) : cause),
    }),
  );
});

const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(Schema.String));

export const runDefaultServerCommand = Effect.fnUntraced(function* (flags: CliServerFlags) {
  if (Option.isSome(flags.cwd)) {
    const cwd = yield* normalizeServerCwdArgument(flags.cwd.value);
    const fs = yield* FileSystem.FileSystem;
    const platform = yield* HostProcess.Platform;
    const explicitPath =
      cwd === "." ||
      cwd === ".." ||
      cwd === "~" ||
      /[/\\]/.test(cwd) ||
      (platform === "win32" && /^[a-z]:/i.test(cwd));
    if (!explicitPath && (!(yield* fs.exists(cwd)) || (yield* fs.stat(cwd)).type !== "Directory")) {
      return yield* new CliError.UserError({
        cause: cwd,
        userMessage: `Unknown command ${yield* encodeCommand(cwd)}. Use "supaterm --help" for commands or an explicit path such as "supaterm ./my-project" for a new directory.`,
      });
    }
  }
  return yield* runServerCommand(flags, { rejectRunningServer: true });
});

export const startCommand = Command.make("start", { ...sharedServerCommandFlags }).pipe(
  Command.withDescription("Run the Supaterm server."),
  Command.withHandler((flags) => runServerCommand(flags, { rejectRunningServer: true })),
);

// Serve never bootstraps a project, so it does not offer the flag that asks for one.
const { autoBootstrapProjectFromCwd: _, ...serveCommandFlags } = sharedServerCommandFlags;

export const serveCommand = Command.make("serve", serveCommandFlags).pipe(
  Command.withDescription(
    "Run Supaterm in this terminal without opening a browser, and print pairing details. The background service runs this too, without printing them: pair with `supaterm pair`.",
  ),
  Command.withHandler((flags) =>
    runServerCommand(
      { ...flags, autoBootstrapProjectFromCwd: Option.none() },
      {
        startupPresentation: "headless",
        forceAutoBootstrapProjectFromCwd: false,
      },
    ),
  ),
);
