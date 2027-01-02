import { SERVER_EXIT_CODE_INCOMPATIBLE_DATABASE } from "@supaterm/contracts/desktopBootstrap";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as CliError from "effect/cli/CliError";

import { awaitServiceLauncherStop } from "../service/serviceLauncherClient.ts";
import * as ServerConfig from "../config.ts";
import { stopOnLauncherLoss } from "../launcherWatch.ts";
import * as ProcessRunner from "../processRunner.ts";
import { runServer } from "../serverStartup.ts";
import * as AutomaticPort from "./automaticPort.ts";
import {
  type CliServerFlags,
  normalizeServerCwdArgument,
  resolveServerConfig,
  sharedServerCommandFlags,
} from "./config.ts";
import { closestCommand } from "./closestCommand.ts";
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
const runServerCommand = Effect.fnUntraced(
  function* (
    flags: CliServerFlags,
    options?: {
      readonly startupPresentation?: ServerConfig.StartupPresentation;
      readonly forceAutoBootstrapProjectFromCwd?: boolean;
      readonly rejectRunningServer?: boolean;
    },
  ) {
    // First: a supervisor can also stop the server while it is still starting.
    yield* markServerRunning;
    const platform = yield* HostProcess.Platform;
    // Before config resolution, which claims a port and creates directories. serverStartup.ts loads
    // the application later, while the login shell runs. Windows has no login shell to wait for, and
    // loading modules beside its registry PATH read can use up that read's timeout.
    const [DatabaseMaintenance] = yield* Effect.promise(() =>
      Promise.all([
        import("../persistence/DatabaseMaintenance.ts"),
        platform === "win32" ? import("../server.ts") : undefined,
      ]),
    );
    const logLevel = yield* GlobalFlag.LogLevel;
    const selectAutomaticPort = yield* AutomaticPort.make.pipe(Effect.provide(ProcessRunner.layer));
    const config = yield* resolveServerConfig(flags, logLevel, { ...options, selectAutomaticPort });
    // Stored project roots are trimmed, so bootstrapping here could open a sibling instead.
    if (config.autoBootstrapProjectFromCwd && config.cwd !== config.cwd.trimEnd()) {
      return yield* new CliError.UserError({
        cause:
          "Project paths cannot end in whitespace. Rename the folder or start Supaterm from another directory.",
      });
    }
    const run = Effect.raceFirst(
      DatabaseMaintenance.withReclaimOnExit(
        config,
        runServer.pipe(Effect.provideService(ServerConfig.ServerConfig, config)),
      ),
      awaitServiceLauncherStop().pipe(Effect.andThen(Effect.interrupt)),
    );
    if (config.mode !== "desktop" || config.desktopBootstrapToken === undefined) return yield* run;
    if (platform === "win32") {
      // Only the desktop parent owns the write end of this otherwise unused pipe.
      const shutdown = () => {
        process.emit("SIGTERM");
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          process.stdin.once("data", shutdown);
        }),
        () =>
          Effect.sync(() => {
            process.stdin.off("data", shutdown);
            process.stdin.pause();
          }),
      );
    }
    return yield* stopOnLauncherLoss(run).pipe(
      Effect.catchTags({
        MigrationError: (cause) =>
          Effect.fail(cause.kind === "BadState" ? new IncompatibleDatabaseError({ cause }) : cause),
      }),
    );
  },
  Effect.provideService(References.LogToStderr, false),
);

const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(Schema.String));

export const runDefaultServerCommand = Effect.fnUntraced(function* (
  flags: CliServerFlags,
  commandNames: ReadonlyArray<string>,
) {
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
      const closest = closestCommand(cwd, commandNames);
      return yield* new CliError.UserError({
        cause: cwd,
        userMessage: [
          `Unknown command ${yield* encodeCommand(cwd)}.`,
          ...(closest === undefined ? [] : [`Did you mean \`supaterm ${closest}\`?`]),
          "Run `supaterm --help` to see all commands. To open a new folder, write its path as `supaterm ./my-project`.",
        ].join("\n  "),
      });
    }
  }
  return yield* runServerCommand(flags, { rejectRunningServer: true });
});

export const startCommand = Command.make("start", { ...sharedServerCommandFlags }).pipe(
  Command.withDescription("Start Supaterm here and open the web app. Same as plain `supaterm`."),
  Command.withHandler((flags) => runServerCommand(flags, { rejectRunningServer: true })),
);

// Serve never bootstraps a project, so it does not offer the flag that asks for one.
const { autoBootstrapProjectFromCwd: _, ...serveCommandFlags } = sharedServerCommandFlags;

export const serveCommand = Command.make("serve", serveCommandFlags).pipe(
  Command.withDescription(
    "Start Supaterm in this terminal and print how to connect. Doesn't open a browser.",
  ),
  Command.withExamples([
    { command: "supaterm serve" },
    { command: "supaterm serve --lan", description: "Let devices on your network connect" },
  ]),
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
