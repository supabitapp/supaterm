/**
 * `supaterm pair` mints a pairing token for a running server found through its persisted
 * `server-runtime.json` and confirmed by fetching its environment descriptor. Inside a linked
 * worktree only its own `.supaterm` is checked, matching dev-runner precedence.
 */
import {
  type AuthEnvironmentScope,
  AuthStandardClientScopes,
  AuthAccessReadScope,
  AuthAccessWriteScope,
  EnvironmentHttpApi,
  ExecutionEnvironmentDescriptor,
} from "@supaterm/contracts";
import { buildPairingUrl } from "@supaterm/shared/remote";
import { relayName } from "@supaterm/shared/relay/name";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NodeOS from "node:os";
import { DEFAULT_SIGNAL_EXPORT } from "@supaterm/shared/observability";
import { buildPairingAppLink } from "@supaterm/shared/remote";
import * as OtelEnvironment from "@supaterm/shared/otelEnvironment";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import { Command, Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { resolveBoundEndpoints } from "../environment/DirectEndpoints.ts";
import { resolveBaseDir } from "../os-jank.ts";
import {
  type PersistedServerRuntimeState,
  isProcessAlive,
  readPersistedServerRuntimeState,
} from "../serverRuntimeState.ts";
import {
  isLoopbackHost,
  renderTerminalQrCode,
  resolveHeadlessConnectionString,
} from "../startupAccess.ts";
import { authScopesFlag } from "./authScopes.ts";
import {
  baseDirFlag,
  DurationFromString,
  requireMatchingServerVersion,
  resolveCliWorktreeHome,
} from "./config.ts";
import { resolveHostCliCommand } from "./invocation.ts";

const WELL_KNOWN_ENVIRONMENT_PATH = "/.well-known/supaterm/environment";
const PAIR_PROBE_TIMEOUT = Duration.millis(2_500);

export type PairStateVariant = "userdata" | "dev";

// deriveServerPaths only checks devUrl for undefined-ness when picking the
// dev-vs-userdata state directory; the value itself is not used.
const DEV_VARIANT_PLACEHOLDER_URL = new URL("http://localhost");

export class NoRunningServerError extends Schema.TaggedError<NoRunningServerError>()(
  "NoRunningServerError",
  {
    checkedStatePaths: Schema.Array(Schema.String),
    inLinkedWorktree: Schema.Boolean,
    serveCommand: Schema.String,
  },
) {
  override get message(): string {
    return [
      "No running Supaterm server found.",
      ...this.checkedStatePaths.map((statePath) => `  checked ${statePath}`),
      ...(this.inLinkedWorktree
        ? ["In a linked worktree, pass --base-dir to pair with a server outside it."]
        : []),
      `Start one with \`${this.serveCommand}\`.`,
    ].join("\n");
  }
}

const resolveDirectPairingBaseUrl = (state: PersistedServerRuntimeState): string =>
  state.devUrl ?? resolveHeadlessConnectionString(state.host, state.port);

export class BuiltInTailscaleNotReadyError extends Schema.TaggedError<BuiltInTailscaleNotReadyError>()(
  "BuiltInTailscaleNotReadyError",
  { devServer: Schema.Boolean },
) {
  override get message(): string {
    return this.devServer
      ? "A dev server cannot pair over built-in Tailscale, which serves the backend rather than the web origin. Pair without --tailscale instead."
      : "Built-in Tailscale has no HTTPS address yet. Run `supaterm tailscale status` to see why; `supaterm tailscale on` and `supaterm tailscale login` set it up.";
  }
}

export class PublicRelayOffError extends Schema.TaggedError<PublicRelayOffError>()(
  "PublicRelayOffError",
  { settingsPath: Schema.String },
) {
  override get message(): string {
    return `Encrypted Relay is off for this server. Turn it on in Settings → Sharing & access, or set "publicRelayEnabled": true in ${this.settingsPath}, then run this again.`;
  }
}

const formatPairOutput = (input: {
  readonly serverLabel: string;
  readonly origin: string;
  readonly pairingUrl: string;
  readonly token: string;
  readonly expiresAt: DateTime.Utc;
  readonly notes: ReadonlyArray<string>;
}): string =>
  [
    `Pairing with ${input.serverLabel} (${input.origin}).`,
    "",
    renderTerminalQrCode(input.pairingUrl),
    "",
    `Pairing URL: ${input.pairingUrl}`,
    `App link: ${buildPairingAppLink(input.pairingUrl)}`,
    `Token: ${input.token}`,
    `Expires: ${DateTime.formatIso(input.expiresAt)}`,
    ...input.notes.flatMap((note) => ["", `Note: ${note}`]),
    "",
  ].join("\n");

type EnvironmentProbeResult =
  | { readonly _tag: "descriptor"; readonly descriptor: ExecutionEnvironmentDescriptor }
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "not-a-supaterm-server" };

const probeEnvironmentDescriptor: (
  baseUrl: string,
) => Effect.Effect<EnvironmentProbeResult, never, HttpClient.HttpClient> = Effect.fn(
  "pair.probeEnvironmentDescriptor",
)(
  function* (baseUrl: string) {
    const client = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.get(new URL(WELL_KNOWN_ENVIRONMENT_PATH, baseUrl).toString());
    const response = yield* client.execute(request).pipe(
      Effect.timeout(PAIR_PROBE_TIMEOUT),
      Effect.mapError(() => ({ _tag: "unreachable" }) as const),
    );
    // Bad-gateway family means a proxy (Tailscale Serve) answered for a
    // backend that is gone — a stale mapping, not a live occupant. Treating
    // it as unreachable lets `supaterm pair --tailscale` repair its own mapping
    // after the server's port changed.
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      return { _tag: "unreachable" } as const;
    }
    const descriptor = yield* HttpClientResponse.filterStatusOk(response).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
      Effect.mapError(() => ({ _tag: "not-a-supaterm-server" }) as const),
    );
    return { _tag: "descriptor", descriptor } as const;
  },
  Effect.catch((outcome) => Effect.succeed(outcome)),
);

interface DiscoveredPairTarget {
  readonly baseDir: string;
  readonly variant: PairStateVariant;
  readonly state: PersistedServerRuntimeState;
  readonly descriptor: ExecutionEnvironmentDescriptor;
}

const discoverPairTarget = Effect.fn("pair.discoverPairTarget")(function* (
  explicitBaseDir: string | undefined,
) {
  const bases: Array<string> = [];
  const hasExplicitBaseDir = explicitBaseDir !== undefined && explicitBaseDir.trim().length > 0;
  const worktreeHome = yield* resolveCliWorktreeHome(Option.fromUndefinedOr(explicitBaseDir));
  if (worktreeHome !== undefined) {
    bases.push(worktreeHome);
  } else if (hasExplicitBaseDir) {
    bases.push(yield* resolveBaseDir(explicitBaseDir));
  } else {
    const envHome = yield* Config.String("SUPATERM_HOME").pipe(Config.option);
    bases.push(yield* resolveBaseDir(Option.getOrUndefined(envHome)));
  }

  const checkedStatePaths: Array<string> = [];
  for (const baseDir of new Set(bases)) {
    for (const variant of ["userdata", "dev"] as const) {
      const derivedPaths = yield* ServerConfig.deriveServerPaths(
        baseDir,
        variant === "dev" ? DEV_VARIANT_PLACEHOLDER_URL : undefined,
        {},
      );
      const statePath = derivedPaths.serverRuntimeStatePath;
      checkedStatePaths.push(statePath);
      const state = yield* readPersistedServerRuntimeState(statePath);
      if (Option.isNone(state)) {
        continue;
      }
      // The pid check guards against a dead server's state file whose port
      // was since reused by a different server: pairing would then mint a
      // token in the old database while the QR code points at the new server.
      if (!isProcessAlive(state.value.pid)) {
        continue;
      }
      const probed = yield* probeEnvironmentDescriptor(state.value.origin);
      if (probed._tag !== "descriptor") {
        continue;
      }
      return {
        baseDir,
        variant,
        state: state.value,
        descriptor: probed.descriptor,
      } satisfies DiscoveredPairTarget;
    }
  }
  const baseDirArgs = hasExplicitBaseDir ? ["--base-dir", explicitBaseDir] : [];
  return yield* new NoRunningServerError({
    checkedStatePaths,
    inLinkedWorktree: worktreeHome !== undefined,
    serveCommand: (yield* resolveHostCliCommand("serve", baseDirArgs)).command,
  });
});

/**
 * Built by hand rather than through `resolveServerConfig` to keep the dev-vs-userdata choice
 * pinned to where the runtime state was actually found, independent of ambient environment
 * variables.
 */
const makePairServerConfig = Effect.fn(function* (input: {
  readonly target: DiscoveredPairTarget;
  readonly logLevel: ServerConfig.ServerConfig["Service"]["logLevel"];
}) {
  const { baseDir, variant, state } = input.target;
  // The state-dir variant does not imply dev-ness: a worktree dev server uses
  // an explicit home and therefore lands in `userdata`. The recorded devUrl is
  // what actually marks a dev server.
  const devUrl = state.devUrl !== undefined ? new URL(state.devUrl) : undefined;
  const derivedPaths = yield* ServerConfig.deriveServerPaths(
    baseDir,
    variant === "dev" ? DEV_VARIANT_PLACEHOLDER_URL : undefined,
    {},
  );
  return ServerConfig.make({
    logLevel: input.logLevel,
    traceMinLevel: "Info",
    traceTimingEnabled: false,
    traceBatchWindowMs: 1_000,
    traceMaxBytes: 10 * 1024 * 1024,
    traceMaxFiles: 10,
    otlpTracesUrl: undefined,
    otlpMetricsUrl: undefined,
    otlpLogsUrl: undefined,
    otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
    otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
    otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
    otelEnvironment: OtelEnvironment.none,
    mode: "web",
    port: state.port,
    host: state.host,
    cwd: process.cwd(),
    baseDir,
    ...derivedPaths,
    staticDir: undefined,
    devUrl,
    devAllowedOrigins: [],
    noBrowser: true,
    startupPresentation: "headless",
    desktopBootstrapToken: undefined,
    desktopTelemetryFd: undefined,
    desktopBrowserFd: undefined,
    desktopBrowserControlFd: undefined,
    desktopTelemetryControlFd: undefined,
    resourceMonitorPath: undefined,
    tailnetPath: undefined,
    autoBootstrapProjectFromCwd: false,
    logWebSocketEvents: false,
  });
});

const mintPairingLink = Effect.fn("pair.mintPairingLink")(function* (input: {
  readonly config: ServerConfig.ServerConfig["Service"];
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly ttl: Option.Option<Duration.Duration>;
  readonly label: Option.Option<string>;
}) {
  return yield* Effect.gen(function* () {
    const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
    return yield* environmentAuth.createPairingLink({
      scopes: input.scopes,
      subject: "one-time-token",
      label: Option.getOrElse(input.label, () => "supaterm pair"),
      ...(Option.isSome(input.ttl) ? { ttl: input.ttl.value } : {}),
    });
  }).pipe(
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(input.config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, input.config.logLevel)),
      ),
    ),
  );
});

const prepareRelay = Effect.fn("pair.prepareRelay")(function* (
  target: DiscoveredPairTarget,
  config: ServerConfig.ServerConfig["Service"],
) {
  return yield* Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: target.state.origin });
    return yield* Effect.acquireUseRelease(
      auth.issueSession({
        scopes: [AuthAccessWriteScope],
        ttl: Duration.seconds(30),
        label: "supaterm pair relay preparation",
      }),
      (session) => client.relay.prepare({ headers: { authorization: `Bearer ${session.token}` } }),
      (session) => auth.revokeSession(session.sessionId).pipe(Effect.ignore),
    );
  }).pipe(
    Effect.provide(EnvironmentAuth.layerRuntime.pipe(Layer.provide(ServerConfig.layer(config)))),
  );
});

const builtInTailnetBaseUrl = Effect.fn("pair.builtInTailnetBaseUrl")(function* (
  target: DiscoveredPairTarget,
  config: ServerConfig.ServerConfig["Service"],
) {
  if (target.state.devUrl !== undefined) return Option.none<string>();
  return yield* Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: target.state.origin });
    const status = yield* Effect.acquireUseRelease(
      auth.issueSession({
        scopes: [AuthAccessReadScope],
        ttl: Duration.seconds(30),
        label: "supaterm pair tailnet lookup",
      }),
      (session) => client.tailnet.status({ headers: { authorization: `Bearer ${session.token}` } }),
      (session) => auth.revokeSession(session.sessionId).pipe(Effect.ignore),
    );
    return status.state === "running" && status.https === "ready"
      ? Option.some(`https://${status.dnsName}/`)
      : Option.none<string>();
  }).pipe(
    Effect.provide(EnvironmentAuth.layerRuntime.pipe(Layer.provide(ServerConfig.layer(config)))),
    Effect.orElseSucceed(() => Option.none<string>()),
  );
});

const ttlFlag = Flag.String("ttl").pipe(
  Flag.withSchema(DurationFromString),
  Flag.withDescription(
    "Token TTL, for example `5m`, `1h`, or `15 minutes`. Defaults to 5 minutes.",
  ),
  Flag.optional,
);

const labelFlag = Flag.String("label").pipe(
  Flag.withDescription("Optional label shown in the server's connections list."),
  Flag.optional,
);

const tailscaleFlag = Flag.Boolean("tailscale").pipe(
  Flag.withDescription(
    "Pair through built-in Tailscale's HTTPS address. Set it up with `supaterm tailscale on`.",
  ),
  Flag.withDefault(false),
);

const noRelayFlag = Flag.Boolean("no-relay").pipe(
  Flag.withDescription(
    "Pair directly instead of through Encrypted Relay; --tailscale takes precedence. Without either flag, pairing activates Encrypted Relay, which must be enabled in server settings.",
  ),
  Flag.withDefault(false),
);

export const pairCommand = Command.make("pair", {
  baseDir: baseDirFlag,
  scopes: authScopesFlag(AuthStandardClientScopes),
  ttl: ttlFlag,
  label: labelFlag,
  tailscale: tailscaleFlag,
  noRelay: noRelayFlag,
}).pipe(
  Command.withDescription(
    "Mint a pairing token for a running Supaterm server and print it as a QR code.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const cliLogLevel = yield* GlobalFlag.LogLevel;
      const logLevel = Option.getOrElse(cliLogLevel, () => "Warn" as const);

      const useRelay = !flags.noRelay && !flags.tailscale;
      const target = yield* discoverPairTarget(Option.getOrUndefined(flags.baseDir));
      yield* requireMatchingServerVersion(target.state);
      const config = yield* makePairServerConfig({ target, logLevel });

      const notes: Array<string> = [];
      let relayUrl = target.descriptor.relayUrl;
      let pairingBaseUrl: string;
      if (useRelay) {
        const prepared = yield* prepareRelay(target, config).pipe(
          Effect.catchTags({
            RelayPreparationError: (error) =>
              error.reason === "off"
                ? Effect.fail(new PublicRelayOffError({ settingsPath: config.settingsPath }))
                : Effect.fail(error),
          }),
          Effect.tapError(() => Console.error("Pass --no-relay to pair directly instead.")),
        );
        const { relayEndpoint } = prepared;
        relayUrl = prepared.relayUrl;
        pairingBaseUrl = relayEndpoint;
        notes.push(`Paired clients show this host as Relay · ${relayName(relayEndpoint)}.`);
      } else if (flags.tailscale) {
        const policy = yield* ManagedPolicy.ManagedPolicy.pipe(Effect.provide(ManagedPolicy.layer));
        if (!ManagedLimits.allowsRemoteClients(policy)) {
          return yield* ManagedLimits.refuseRemoteClients(
            policy,
            "so this server cannot pair over Tailscale",
          );
        }
        const builtIn = yield* builtInTailnetBaseUrl(target, config);
        if (Option.isNone(builtIn)) {
          return yield* new BuiltInTailscaleNotReadyError({
            devServer: target.state.devUrl !== undefined,
          });
        }
        pairingBaseUrl = builtIn.value;
      } else {
        pairingBaseUrl = resolveDirectPairingBaseUrl(target.state);
        if (isLoopbackHost(new URL(pairingBaseUrl).hostname)) {
          notes.push(
            "This URL is only reachable from this machine. Re-run with --tailscale, or restart the server with a reachable --host.",
          );
        }
        if (target.variant === "dev" && target.state.devUrl === undefined) {
          notes.push(
            "This dev server did not record its web URL; restart it so pairing can go through the web origin.",
          );
        }
      }

      const issued = yield* mintPairingLink({
        config,
        scopes: flags.scopes,
        ttl: flags.ttl,
        label: flags.label,
      });
      const pairingUrl = buildPairingUrl(pairingBaseUrl, issued.credential, {
        environmentId: target.descriptor.environmentId,
        relayUrl,
        routes: resolveBoundEndpoints({
          platform: yield* HostProcess.Platform,
          host: target.state.host,
          port: target.state.port,
          interfaces: NodeOS.networkInterfaces(),
        }).map((endpoint) => endpoint.httpBaseUrl),
      });

      yield* Console.log(
        formatPairOutput({
          serverLabel: target.descriptor.label,
          origin: target.state.origin,
          pairingUrl,
          token: issued.credential,
          expiresAt: issued.expiresAt,
          notes,
        }),
      );
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  ),
);
