import { resolveWorktreeSupatermHome } from "@supaterm/shared/devHome";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeUtil from "node:util";

import * as NetService from "@supaterm/shared/Net";
import { isWildcardHost, normalizeHostname } from "@supaterm/shared/hostClassification";
import {
  OtlpHeadersFromString,
  OtlpProtocol,
  type SignalExport,
} from "@supaterm/shared/observability";
import * as OtelEnvironment from "@supaterm/shared/otelEnvironment";
import { parsePersistedServerObservabilitySettings } from "@supaterm/shared/serverSettings";
import { DesktopBackendBootstrap } from "@supaterm/contracts/desktopBootstrap";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as LogLevel from "effect/LogLevel";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as CliError from "effect/cli/CliError";

import { readBootstrapEnvelope } from "../bootstrap.ts";
import * as ServerConfig from "../config.ts";
import { expandHomePath, resolveBaseDir } from "../os-jank.ts";
import packageJson from "../../package.json" with { type: "json" };
import { isServerOwnershipHeld } from "../serverOwnership.ts";
import {
  isProcessAlive,
  type PersistedServerRuntimeState,
  readPersistedServerRuntimeState,
} from "../serverRuntimeState.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { resolveHostCliCommand } from "./invocation.ts";
import { baseDirFlag, devUrlFlag } from "./serverFlags.ts";
export { baseDirFlag, sharedServerCommandFlags } from "./serverFlags.ts";

export const traceFileConfig = Config.String("SUPATERM_TRACE_FILE").pipe(
  Config.option,
  Config.map(Option.getOrUndefined),
);
export const traceMaxFilesConfig = Config.Int("SUPATERM_TRACE_MAX_FILES").pipe(
  Config.withDefault(10),
);

// `--log-level` takes lowercase names and `warning`; the env vars accept the same spellings.
const logLevelsByName = new Map<string, LogLevel.LogLevel>([
  ...LogLevel.values.map((level) => [level.toLowerCase(), level] as const),
  ["warning", "Warn"],
]);
const LogLevelFromString = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Literals(LogLevel.values),
    SchemaTransformation.transformEffect({
      decode: (value) => {
        const level = logLevelsByName.get(value.trim().toLowerCase());
        return level === undefined
          ? Effect.fail(
              new SchemaIssue.InvalidValue({
                message: `Invalid log level. Use one of: ${[...logLevelsByName.keys()].join(", ")}.`,
              }),
            )
          : Effect.succeed(level);
      },
      encode: Effect.succeed,
    }),
  ),
);

const EnvServerConfig = Config.all({
  logLevel: Config.schema(LogLevelFromString, "SUPATERM_LOG_LEVEL").pipe(
    Config.withDefault("Info"),
  ),
  traceMinLevel: Config.schema(LogLevelFromString, "SUPATERM_TRACE_MIN_LEVEL").pipe(
    Config.withDefault("Info"),
  ),
  traceTimingEnabled: Config.Boolean("SUPATERM_TRACE_TIMING_ENABLED").pipe(
    Config.withDefault(true),
  ),
  traceFile: traceFileConfig,
  traceMaxBytes: Config.Int("SUPATERM_TRACE_MAX_BYTES").pipe(Config.withDefault(10 * 1024 * 1024)),
  traceMaxFiles: traceMaxFilesConfig,
  traceBatchWindowMs: Config.Int("SUPATERM_TRACE_BATCH_WINDOW_MS").pipe(Config.withDefault(1_000)),
  otlpTracesUrl: Config.String("SUPATERM_OTLP_TRACES_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpMetricsUrl: Config.String("SUPATERM_OTLP_METRICS_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpLogsUrl: Config.String("SUPATERM_OTLP_LOGS_URL").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpExportIntervalMs: Config.Int("SUPATERM_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "SUPATERM_OTLP_HEADERS").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  otlpProtocol: Config.schema(OtlpProtocol, "SUPATERM_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  mode: Config.schema(ServerConfig.RuntimeMode, "SUPATERM_MODE").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  port: Config.Port("SUPATERM_PORT").pipe(Config.option, Config.map(Option.getOrUndefined)),
  lan: Config.Boolean("SUPATERM_LAN").pipe(Config.option, Config.map(Option.getOrUndefined)),
  host: Config.String("SUPATERM_HOST").pipe(Config.option, Config.map(Option.getOrUndefined)),
  supatermHome: Config.String("SUPATERM_HOME").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  devUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option, Config.map(Option.getOrUndefined)),
  devAllowedOrigins: Config.String("SUPATERM_DEV_ALLOWED_ORIGINS").pipe(
    Config.withDefault(""),
    Config.map((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  ),
  noBrowser: Config.Boolean("SUPATERM_NO_BROWSER").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  bootstrapFd: Config.Int("SUPATERM_BOOTSTRAP_FD").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  autoBootstrapProjectFromCwd: Config.Boolean("SUPATERM_AUTO_BOOTSTRAP_PROJECT_FROM_CWD").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  logWebSocketEvents: Config.Boolean("SUPATERM_LOG_WS_EVENTS").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  tailscaleServeEnabled: Config.Boolean("SUPATERM_TAILSCALE_SERVE").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  tailscaleServePort: Config.Port("SUPATERM_TAILSCALE_SERVE_PORT").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
});

const DevAuthTokenConfig = Config.Redacted("SUPATERM_DEV_AUTH_TOKEN").pipe(
  Config.map((token) => Redacted.make(Redacted.value(token).trim())),
  Config.mapEffect((token) =>
    Redacted.value(token).length === 0 || Redacted.value(token).length >= 32
      ? Effect.succeed(token)
      : Effect.fail(
          new Config.ConfigError(
            new Schema.SchemaError(
              new SchemaIssue.InvalidValue({
                message: "SUPATERM_DEV_AUTH_TOKEN must contain at least 32 characters.",
              }),
            ),
          ),
        ),
  ),
  Config.option,
  Config.map(Option.filter((token) => Redacted.value(token).length > 0)),
  Config.map(Option.getOrUndefined),
);

export interface CliServerFlags {
  readonly mode: Option.Option<ServerConfig.RuntimeMode>;
  readonly port: Option.Option<number>;
  readonly lan?: Option.Option<boolean>;
  readonly host: Option.Option<string>;
  readonly baseDir: Option.Option<string>;
  readonly cwd: Option.Option<string>;
  readonly devUrl: Option.Option<URL>;
  readonly noBrowser: Option.Option<boolean>;
  readonly bootstrapFd: Option.Option<number>;
  readonly autoBootstrapProjectFromCwd: Option.Option<boolean>;
  readonly logWebSocketEvents: Option.Option<boolean>;
  readonly tailscaleServeEnabled: Option.Option<boolean>;
  readonly tailscaleServePort: Option.Option<number>;
}

export interface CliAuthLocationFlags {
  readonly baseDir: Option.Option<string>;
  readonly devUrl?: Option.Option<URL>;
}

export const authLocationFlags = {
  baseDir: baseDirFlag,
  devUrl: devUrlFlag,
} as const;

export const projectLocationFlags = {
  baseDir: baseDirFlag,
} as const;

const resolveOptionPrecedence = <Value>(
  ...values: ReadonlyArray<Option.Option<Value>>
): Option.Option<Value> => Option.firstSomeOf(values);

const loadPersistedObservabilitySettings = Effect.fn(function* (settingsPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(settingsPath).pipe(Effect.orElseSucceed(() => false));
  if (!exists) {
    return { otlpTracesUrl: undefined, otlpMetricsUrl: undefined, otlpLogsUrl: undefined };
  }

  const raw = yield* fs.readFileString(settingsPath).pipe(Effect.orElseSucceed(() => ""));
  return parsePersistedServerObservabilitySettings(raw);
});

export const normalizeServerCwdArgument = Effect.fn("config.normalizeServerCwdArgument")(function* (
  argument: string,
) {
  const cwd = argument.trimEnd();
  const trimmed = cwd.trimStart();
  if (cwd === trimmed || trimmed === "." || trimmed === "..") return trimmed;
  const path = yield* Path.Path;
  return path.parse(yield* expandHomePath(trimmed)).root === "" ? cwd : trimmed;
});

export const resolveServerConfig = Effect.fn("config.resolveServerConfig")(function* (
  flags: CliServerFlags,
  cliLogLevel: Option.Option<LogLevel.LogLevel>,
  options?: {
    readonly startupPresentation?: ServerConfig.StartupPresentation;
    readonly forceAutoBootstrapProjectFromCwd?: boolean;
    readonly rejectRunningServer?: boolean;
    readonly prepareDirectories?: boolean;
    readonly selectAutomaticPort?: (
      preferred: number,
      host: string | undefined,
    ) => Effect.Effect<number, NetService.NetError | CliError.UserError>;
  },
) {
  const { findAvailablePort } = yield* NetService.NetService;
  const selectAutomaticPort = options?.selectAutomaticPort ?? findAvailablePort;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const env = yield* EnvServerConfig;
  const normalizedFlags = {
    mode: flags.mode ?? Option.none(),
    port: flags.port ?? Option.none(),
    lan: flags.lan ?? Option.none(),
    host: flags.host ?? Option.none(),
    baseDir: flags.baseDir ?? Option.none(),
    cwd: flags.cwd ?? Option.none(),
    devUrl: flags.devUrl ?? Option.none(),
    noBrowser: flags.noBrowser ?? Option.none(),
    bootstrapFd: flags.bootstrapFd ?? Option.none(),
    autoBootstrapProjectFromCwd: flags.autoBootstrapProjectFromCwd ?? Option.none(),
    logWebSocketEvents: flags.logWebSocketEvents ?? Option.none(),
    tailscaleServeEnabled: flags.tailscaleServeEnabled ?? Option.none(),
    tailscaleServePort: flags.tailscaleServePort ?? Option.none(),
  } satisfies CliServerFlags;
  const bootstrapFd = Option.getOrUndefined(normalizedFlags.bootstrapFd) ?? env.bootstrapFd;
  const bootstrapEnvelope =
    bootstrapFd !== undefined
      ? yield* readBootstrapEnvelope(DesktopBackendBootstrap, bootstrapFd)
      : Option.none();
  const bootstrap = Option.getOrUndefined(bootstrapEnvelope);

  const mode: ServerConfig.RuntimeMode = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.mode,
      Option.fromUndefinedOr(env.mode),
      Option.fromUndefinedOr(bootstrap?.mode),
    ),
    () => "web",
  );

  const devUrl = Option.getOrElse(
    resolveOptionPrecedence(normalizedFlags.devUrl, Option.fromUndefinedOr(env.devUrl)),
    () => undefined,
  );
  const devAuthToken =
    mode === "web" && devUrl !== undefined ? yield* DevAuthTokenConfig : undefined;
  const explicitBaseDir = resolveOptionPrecedence(
    normalizedFlags.baseDir,
    Option.fromUndefinedOr(env.supatermHome),
  ).pipe(Option.filter((value) => value.trim().length > 0));
  const baseDir = yield* resolveBaseDir(
    Option.getOrUndefined(
      resolveOptionPrecedence(explicitBaseDir, Option.fromUndefinedOr(bootstrap?.supatermHome)),
    ),
  );
  const rawCwd = Option.isSome(normalizedFlags.cwd)
    ? yield* normalizeServerCwdArgument(normalizedFlags.cwd.value)
    : process.cwd();
  const cwd = path.resolve(yield* expandHomePath(rawCwd));
  const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, devUrl, {
    baseDirIsExplicit: Option.isSome(explicitBaseDir),
  });

  if (options?.rejectRunningServer && mode === "web") {
    const runtime = yield* readPersistedServerRuntimeState(derivedPaths.serverRuntimeStatePath);
    // A killed container can leave a record whose PID is now ours or an unrelated process's.
    // Lock-aware records are live only while their owner still holds the lock.
    if (
      Option.isSome(runtime) &&
      runtime.value.pid > 0 &&
      runtime.value.pid !== process.pid &&
      isProcessAlive(runtime.value.pid) &&
      (runtime.value.ownerId === undefined ||
        isServerOwnershipHeld(derivedPaths.serverRuntimeStatePath))
    ) {
      // Bare `supaterm pair` prefers a linked worktree's `.supaterm`, so always name this home.
      const { command: pairCommand } = yield* resolveHostCliCommand("pair", [
        "--base-dir",
        baseDir,
      ]);
      return yield* new CliError.UserError({
        cause: `A Supaterm server is already running for ${baseDir} (pid ${runtime.value.pid}, ${runtime.value.origin}). To open it, run \`${pairCommand}\` and open the pairing URL it prints. To start another server, stop this one first or use a different --base-dir.`,
      });
    }
  }
  const serverTracePath = env.traceFile ?? derivedPaths.serverTracePath;
  if (options?.prepareDirectories !== false) {
    yield* fs.makeDirectory(cwd, { recursive: true }).pipe(
      Effect.andThen(ServerConfig.ensureServerDirectories(derivedPaths)),
      Effect.andThen(fs.makeDirectory(path.dirname(serverTracePath), { recursive: true })),
      // The system error under a PlatformError has the folder and the reason.
      Effect.catchTags({
        PlatformError: (error) => {
          const { code, errno, path: folder } = (error.cause ?? {}) as NodeJS.ErrnoException;
          const reason = errno
            ? ` ${folder}: ${NodeUtil.getSystemErrorMessage(errno)} (${code})`
            : "";
          return new CliError.UserError({
            cause: error,
            userMessage: `Could not create the folder${reason}. Check the path and its permissions, or choose another folder.`,
          });
        },
      }),
    );
  }
  const persistedObservabilitySettings = yield* loadPersistedObservabilitySettings(
    derivedPaths.settingsPath,
  );
  const startupPresentation = options?.startupPresentation ?? "browser";
  const isHeadlessStartup = startupPresentation === "headless";
  const noBrowser = Option.getOrElse(
    resolveOptionPrecedence(
      isHeadlessStartup ? Option.some(true) : Option.none(),
      normalizedFlags.noBrowser,
      Option.fromUndefinedOr(env.noBrowser),
      Option.fromUndefinedOr(bootstrap?.noBrowser),
    ),
    () => mode === "desktop",
  );
  const desktopBootstrapToken = bootstrap?.desktopBootstrapToken;
  const desktopBootstrapSecret = bootstrap?.desktopBootstrapSecret;
  const desktopReadinessSecret = bootstrap?.desktopReadinessSecret;
  const shellEnvironmentPrepared = bootstrap?.shellEnvironmentPrepared;
  const desktopTelemetryFd = bootstrap?.desktopTelemetryFd;
  const desktopTelemetryControlFd = bootstrap?.desktopTelemetryControlFd;
  const desktopAppUpdate = bootstrap?.desktopAppUpdate;
  const desktopBrowserFd = bootstrap?.desktopBrowserFd;
  const desktopBrowserControlFd = bootstrap?.desktopBrowserControlFd;
  const resourceMonitorPath = bootstrap?.resourceMonitorPath;
  const autoBootstrapProjectFromCwd = Option.getOrElse(
    resolveOptionPrecedence(
      Option.fromUndefinedOr(options?.forceAutoBootstrapProjectFromCwd),
      isHeadlessStartup ? Option.some(false) : Option.none(),
      normalizedFlags.autoBootstrapProjectFromCwd,
      Option.fromUndefinedOr(env.autoBootstrapProjectFromCwd),
    ),
    () => mode === "web",
  );
  const logWebSocketEvents = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.logWebSocketEvents,
      Option.fromUndefinedOr(env.logWebSocketEvents),
    ),
    () => Boolean(devUrl),
  );
  const tailscaleServeEnabled = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.tailscaleServeEnabled,
      Option.fromUndefinedOr(env.tailscaleServeEnabled),
      Option.fromUndefinedOr(bootstrap?.tailscaleServeEnabled),
    ),
    () => false,
  );
  const tailscaleServePort = Option.getOrElse(
    resolveOptionPrecedence(
      normalizedFlags.tailscaleServePort,
      Option.fromUndefinedOr(env.tailscaleServePort),
      Option.fromUndefinedOr(bootstrap?.tailscaleServePort),
    ),
    () => 443,
  );
  const staticDir = devUrl ? undefined : yield* ServerConfig.resolveStaticDir();
  const explicitHost = resolveOptionPrecedence(
    normalizedFlags.host,
    Option.fromUndefinedOr(env.host),
    Option.fromUndefinedOr(bootstrap?.host),
  ).pipe(
    Option.map((rawHost) => {
      const host = NetService.unwrapBracketedIpv6Host(rawHost);
      if (isWildcardHost(host)) return normalizeHostname(host);
      // `localhost` resolves to either loopback family, and another OS account can hold this
      // port on the other one. Bind and announce one address so pairing URLs reach this server.
      return normalizeHostname(host) === "localhost" ? "127.0.0.1" : host;
    }),
  );
  const privateNetworkOnly =
    Option.isNone(explicitHost) &&
    mode === "web" &&
    Option.getOrElse(normalizedFlags.lan, () => env.lan ?? false);
  const host = Option.getOrElse(explicitHost, () =>
    privateNetworkOnly ? "0.0.0.0" : mode === "desktop" ? "127.0.0.1" : undefined,
  );
  const port = yield* Option.match(
    resolveOptionPrecedence(
      normalizedFlags.port,
      Option.fromUndefinedOr(env.port),
      Option.fromUndefinedOr(bootstrap?.port),
    ),
    {
      onSome: (value) => Effect.succeed(value),
      onNone: () => {
        if (mode === "desktop") {
          return Effect.succeed(NetService.DEFAULT_SERVER_PORT);
        }
        return selectAutomaticPort(NetService.DEFAULT_SERVER_PORT, host);
      },
    },
  );
  const logLevel = Option.getOrElse(cliLogLevel, () => env.logLevel);

  const otel = yield* OtelEnvironment.load;

  const signalExport: SignalExport = {
    protocol: env.otlpProtocol,
    headers: env.otlpHeaders,
    exportIntervalMs: env.otlpExportIntervalMs,
  };
  const traces = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "traces",
    { url: env.otlpTracesUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpTracesUrl,
      settingsUrl: persistedObservabilitySettings.otlpTracesUrl,
    },
  );
  const metrics = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "metrics",
    { url: env.otlpMetricsUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpMetricsUrl,
      settingsUrl: persistedObservabilitySettings.otlpMetricsUrl,
    },
  );
  const logs = OtelEnvironment.resolveSignalEndpoint(
    otel,
    "logs",
    { url: env.otlpLogsUrl, export: signalExport },
    {
      bootstrapUrl: bootstrap?.otlpLogsUrl,
      settingsUrl: persistedObservabilitySettings.otlpLogsUrl,
    },
  );

  const config: ServerConfig.ServerConfig["Service"] = {
    logLevel,
    traceMinLevel: env.traceMinLevel,
    traceTimingEnabled: env.traceTimingEnabled,
    traceBatchWindowMs: env.traceBatchWindowMs,
    traceMaxBytes: env.traceMaxBytes,
    traceMaxFiles: env.traceMaxFiles,
    otlpTracesUrl: traces?.url,
    otlpMetricsUrl: metrics?.url,
    otlpLogsUrl: logs?.url,
    otlpTracesExport: traces?.export ?? signalExport,
    otlpMetricsExport: metrics?.export ?? signalExport,
    otlpLogsExport: logs?.export ?? signalExport,
    ...(traces !== undefined ? { otlpTracesSource: traces.source } : {}),
    ...(traces?.variable !== undefined ? { otlpTracesVariable: traces.variable } : {}),
    ...(metrics !== undefined ? { otlpMetricsSource: metrics.source } : {}),
    ...(metrics?.variable !== undefined ? { otlpMetricsVariable: metrics.variable } : {}),
    ...(logs !== undefined ? { otlpLogsSource: logs.source } : {}),
    ...(logs?.variable !== undefined ? { otlpLogsVariable: logs.variable } : {}),
    otelEnvironment: otel,
    mode,
    port,
    cwd,
    baseDir,
    ...derivedPaths,
    serverTracePath,
    host,
    ...(privateNetworkOnly ? { privateNetworkOnly } : {}),
    staticDir,
    devUrl,
    ...(devAuthToken === undefined ? {} : { devAuthToken }),
    devAllowedOrigins: env.devAllowedOrigins,
    noBrowser,
    startupPresentation,
    desktopBootstrapToken,
    ...(desktopBootstrapSecret === undefined ? {} : { desktopBootstrapSecret }),
    ...(desktopReadinessSecret === undefined ? {} : { desktopReadinessSecret }),
    ...(bootstrap?.desktopClientSettingsPath === undefined
      ? {}
      : { desktopClientSettingsPath: bootstrap.desktopClientSettingsPath }),
    ...(shellEnvironmentPrepared === undefined ? {} : { shellEnvironmentPrepared }),
    desktopTelemetryFd,
    desktopTelemetryControlFd,
    ...(desktopAppUpdate === undefined ? {} : { desktopAppUpdate }),
    desktopBrowserFd,
    desktopBrowserControlFd,
    resourceMonitorPath,
    autoBootstrapProjectFromCwd,
    logWebSocketEvents,
    tailscaleServeEnabled,
    tailscaleServePort,
    ...(Option.contains(normalizedFlags.tailscaleServeEnabled, true)
      ? { tailscaleServeRequested: true }
      : {}),
  };

  return config;
});

/**
 * Same precedence as dev-runner: without --base-dir, a CLI run from a linked worktree's source
 * uses only that worktree's `.supaterm`, since its migrations could otherwise apply unreleased
 * schema to the live install. An installed CLI keeps the normal home.
 */
export const resolveCliWorktreeHome = Effect.fn("config.resolveCliWorktreeHome")(function* (
  explicitBaseDir: Option.Option<string>,
) {
  if (Option.exists(explicitBaseDir, (value) => value.trim().length > 0)) return undefined;
  if (yield* HostProcess.IsExecutable) return undefined;
  const worktreeHome = yield* resolveWorktreeSupatermHome(yield* HostProcess.WorkingDirectory);
  const entry = (yield* HostProcess.Arguments)[1];
  if (worktreeHome === undefined || entry === undefined) return undefined;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  // A launcher symlink keeps its own path in argv, so both sides compare as real paths.
  const realPath = (value: string) =>
    fileSystem.realPath(value).pipe(Effect.orElseSucceed(() => value));
  const runsFromWorktree = isWithinRoot(
    path,
    yield* realPath(path.resolve(entry)),
    yield* realPath(path.dirname(worktreeHome)),
  );
  return runsFromWorktree ? worktreeHome : undefined;
});

export class CliServerVersionMismatchError extends Schema.TaggedError<CliServerVersionMismatchError>()(
  "CliServerVersionMismatchError",
  { cliVersion: Schema.String, serverVersion: Schema.NullOr(Schema.String) },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    const server = this.serverVersion ?? "an unknown version";
    return `This supaterm CLI is ${this.cliVersion}, but the running server is ${server}. Use the CLI from the same Supaterm release as the server.`;
  }
}

/**
 * Commands that open a running server's database run this build's migrations
 * against it, and an older server may not enforce what this CLI relies on.
 */
export const requireMatchingServerVersion = (state: PersistedServerRuntimeState) =>
  state.serverVersion === packageJson.version
    ? Effect.void
    : Effect.fail(
        new CliServerVersionMismatchError({
          cliVersion: packageJson.version,
          serverVersion: state.serverVersion ?? null,
        }),
      );

export const resolveCliAuthConfig = (
  flags: CliAuthLocationFlags,
  cliLogLevel: Option.Option<LogLevel.LogLevel>,
  options?: { readonly quietLogs?: boolean; readonly prepareDirectories?: boolean },
) => {
  const resolved = resolveServerConfig(
    {
      mode: Option.none(),
      port: Option.none(),
      host: Option.none(),
      baseDir: flags.baseDir,
      cwd: Option.none(),
      devUrl: flags.devUrl ?? Option.none(),
      noBrowser: Option.none(),
      bootstrapFd: Option.none(),
      autoBootstrapProjectFromCwd: Option.none(),
      logWebSocketEvents: Option.none(),
      tailscaleServeEnabled: Option.none(),
      tailscaleServePort: Option.none(),
    },
    cliLogLevel,
    options,
  );
  // Keeps --json and --token-only quiet when resolving logs, for example when it sweeps
  // abandoned attachment uploads.
  return options?.quietLogs === true
    ? resolved.pipe(Effect.provideService(References.MinimumLogLevel, "Error"))
    : resolved;
};

const DurationShorthandPattern = /^(?<value>\d+)(?<unit>ms|s|m|h|d|w)$/i;

const parseDurationInput = (value: string): Duration.Duration | null => {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  const shorthand = DurationShorthandPattern.exec(trimmed);
  const normalizedInput = shorthand?.groups
    ? (() => {
        const amountText = shorthand.groups.value;
        const unitText = shorthand.groups.unit;
        if (typeof amountText !== "string" || typeof unitText !== "string") {
          return null;
        }

        const amount = Number.parseInt(amountText, 10);
        if (!Number.isFinite(amount)) return null;

        switch (unitText.toLowerCase()) {
          case "ms":
            return `${amount} millis`;
          case "s":
            return `${amount} seconds`;
          case "m":
            return `${amount} minutes`;
          case "h":
            return `${amount} hours`;
          case "d":
            return `${amount} days`;
          case "w":
            return `${amount} weeks`;
          default:
            return null;
        }
      })()
    : (trimmed as Duration.Input);

  if (normalizedInput === null) return null;

  const decoded = Duration.fromInput(normalizedInput as Duration.Input);
  return Option.isSome(decoded) ? decoded.value : null;
};

const invalidDuration = Effect.fail(
  new SchemaIssue.InvalidValue({
    message: "Invalid duration. Use values like 5m, 1h, 30d, or 15 minutes.",
  }),
);

export const DurationFromString = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Duration,
    SchemaTransformation.transformEffect({
      decode: (value) => {
        const duration = parseDurationInput(value);
        if (duration !== null) {
          return Effect.succeed(duration);
        }
        return invalidDuration;
      },
      encode: (duration) => Effect.succeed(Duration.format(duration)),
    }),
  ),
);

/** A token lifetime: `Infinity` or `100000000000d` would put the expiry outside the dates a token can carry. */
export const TtlFromString = DurationFromString.pipe(
  Schema.decodeTo(
    Schema.Duration,
    SchemaTransformation.transformEffect({
      decode: (ttl) =>
        DateTime.now.pipe(
          Effect.flatMap((now) =>
            Number.isNaN(
              DateTime.add(now, { milliseconds: Duration.toMillis(ttl) }).epochMilliseconds,
            )
              ? invalidDuration
              : Effect.succeed(ttl),
          ),
        ),
      encode: Effect.succeed,
    }),
  ),
);
