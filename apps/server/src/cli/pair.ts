/**
 * `supaterm pair` mints a pairing token for a running server found through its persisted
 * `server-runtime.json` and confirmed by fetching its environment descriptor. Inside a linked
 * worktree only its own `.supaterm` is checked, matching dev-runner precedence.
 */
import {
  type AuthEnvironmentScope,
  AuthStandardClientScopes,
  AuthAccessWriteScope,
} from "@supaterm/contracts/auth";
import { PortSchema } from "@supaterm/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts/environment";
import { canFallBackToPairingLink, EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import {
  buildPairingUrl,
  buildPairingAppLink,
  resolveRemotePairingTarget,
} from "@supaterm/shared/remote";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { formatHostForUrl, isWildcardHost } from "@supaterm/shared/hostClassification";
import { DEFAULT_SIGNAL_EXPORT } from "@supaterm/shared/observability";
import * as OtelEnvironment from "@supaterm/shared/otelEnvironment";
import {
  buildTailscaleHttpsBaseUrl,
  DEFAULT_TAILSCALE_SERVE_PORT,
  ensureTailscaleServe,
  readTailscaleServeRootHolder,
  readTailscaleServePortIsShareable,
  readTailscaleStatus,
} from "@supaterm/tailscale";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { discoverBoundEndpoints } from "../environment/DirectEndpoints.ts";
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
  TtlFromString,
  requireMatchingServerVersion,
  resolveCliWorktreeHome,
} from "./config.ts";
import { hostShellWord, resolveHostCliHint } from "./invocation.ts";
import { failServerNotRunning } from "./serverNotRunning.ts";

const WELL_KNOWN_ENVIRONMENT_PATH = "/.well-known/supaterm/environment";
const PAIR_PROBE_TIMEOUT = Duration.millis(2_500);
// Tailscale provisions an HTTPS certificate on the first request to a fresh
// serve mapping, which can take a few seconds.
const TAILSCALE_PROBE_ATTEMPTS = 5;
const TAILSCALE_PROBE_RETRY_DELAY = Duration.seconds(1);

export type PairStateVariant = "userdata" | "dev";

// deriveServerPaths only checks devUrl for undefined-ness when picking the
// dev-vs-userdata state directory; the value itself is not used.
const DEV_VARIANT_PLACEHOLDER_URL = new URL("http://localhost");

export class IncompatibleServerProtocolError extends Schema.TaggedError<IncompatibleServerProtocolError>()(
  "IncompatibleServerProtocolError",
  {
    serverVersion: Schema.String,
    serverProtocolVersion: Schema.Number,
    pairCommand: Schema.String,
  },
) {
  override get message(): string {
    return [
      `The running Supaterm server (${this.serverVersion}) speaks orchestration protocol ${String(this.serverProtocolVersion)}, but this CLI speaks protocol ${String(ORCHESTRATION_PROTOCOL_VERSION)}.`,
      `Pair with the matching CLI instead: \`${this.pairCommand}\`.`,
    ].join("\n");
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class TailscaleUnavailableError extends Schema.TaggedError<TailscaleUnavailableError>()(
  "TailscaleUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not talk to Tailscale. Is tailscaled running? Try `tailscale status`.";
  }
}

export class TailscaleStoppedError extends Schema.TaggedError<TailscaleStoppedError>()(
  "TailscaleStoppedError",
  {},
) {
  override get message(): string {
    return "Tailscale is stopped. Run `tailscale up`, then run this command again.";
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class MagicDnsNameMissingError extends Schema.TaggedError<MagicDnsNameMissingError>()(
  "MagicDnsNameMissingError",
  {},
) {
  override get message(): string {
    return "This machine has no MagicDNS name. Run `tailscale up` and enable MagicDNS.";
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class TailscaleServeNotEnabledError extends Schema.TaggedError<TailscaleServeNotEnabledError>()(
  "TailscaleServeNotEnabledError",
  {},
) {
  override get message(): string {
    return "Tailscale Serve is not enabled on your tailnet. Enable HTTPS certificates at https://login.tailscale.com/admin/dns, then run this command again.";
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class ServesOtherEnvironmentError extends Schema.TaggedError<ServesOtherEnvironmentError>()(
  "ServesOtherEnvironmentError",
  { servePort: Schema.Number },
) {
  override get message(): string {
    return `Tailscale Serve on HTTPS port ${String(this.servePort)} already fronts a different Supaterm server. Pass --tailscale-serve-port to publish this one on another port.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class TailscaleServeFailedError extends Schema.TaggedError<TailscaleServeFailedError>()(
  "TailscaleServeFailedError",
  { servePort: Schema.Number, cause: Schema.Defect() },
) {
  override get message(): string {
    return `tailscale serve failed for HTTPS port ${String(this.servePort)}. Run \`tailscale serve --https=${String(this.servePort)} --bg <local-url>\` by hand to see why.`;
  }
}

export class TailscaleOperatorRequiredError extends Schema.TaggedError<TailscaleOperatorRequiredError>()(
  "TailscaleOperatorRequiredError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Tailscale refused the Serve config because this user is not its operator. Run `sudo tailscale set --operator=$USER` once, then run this command again.";
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class TailscaleServeTargetRefusedError extends Schema.TaggedError<TailscaleServeTargetRefusedError>()(
  "TailscaleServeTargetRefusedError",
  { localHost: Schema.String },
) {
  override get message(): string {
    return `This Tailscale install can only proxy to localhost, and the server listens on ${this.localHost}. Restart it with \`--host 127.0.0.1\` or \`--host 0.0.0.0\`, then run this command again.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class ServePortOccupiedError extends Schema.TaggedError<ServePortOccupiedError>()(
  "ServePortOccupiedError",
  { servePort: Schema.Number },
) {
  override get message(): string {
    return `HTTPS port ${String(this.servePort)} on the tailnet already serves something that is not a Supaterm server. Pass --tailscale-serve-port to publish this one on another port.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class DevServerNotProxiableError extends Schema.TaggedError<DevServerNotProxiableError>()(
  "DevServerNotProxiableError",
  { devUrl: Schema.String },
) {
  override get message(): string {
    return `Tailscale Serve can only proxy plain-HTTP local targets, and this dev server runs at ${this.devUrl}. Pair without --tailscale instead.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

const isDevServerNotProxiableError = Schema.is(DevServerNotProxiableError);

export class PairWordsFlagError extends Schema.TaggedError<PairWordsFlagError>()(
  "PairWordsFlagError",
  { flag: Schema.Literals(["--tailscale", "--no-relay", "--ttl"]) },
) {
  override get message(): string {
    return this.flag === "--ttl"
      ? "Pairing words always last five minutes, so --ttl does not apply to --words."
      : `Pairing words go through Encrypted Relay, so --words cannot be combined with ${this.flag}.`;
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

/**
 * Dev servers are single-origin, so the web dev server's port is the one to publish; the
 * backend rides along behind Vite's proxy. Serve targets are always plain HTTP, so an HTTPS dev
 * URL cannot be proxied and is rejected.
 */
const resolveTailscaleLocalTarget = (
  state: PersistedServerRuntimeState,
): { readonly localPort: number; readonly localHost?: string } | DevServerNotProxiableError => {
  if (state.devUrl !== undefined) {
    const devUrl = new URL(state.devUrl);
    if (devUrl.protocol !== "http:") {
      return new DevServerNotProxiableError({ devUrl: state.devUrl });
    }
    const localPort = devUrl.port.length > 0 ? Number.parseInt(devUrl.port, 10) : 80;
    return isLoopbackHost(devUrl.hostname)
      ? { localPort }
      : { localPort, localHost: devUrl.hostname };
  }
  if (state.host !== undefined && !isWildcardHost(state.host)) {
    return { localPort: state.port, localHost: formatHostForUrl(state.host) };
  }
  return { localPort: state.port };
};

export const pairingWordsLine = (words: string) => `Pairing words: ${displayPairingWords(words)}`;

const formatPairOutput = (input: {
  readonly serverLabel: string;
  readonly origin: string;
  readonly pairingUrl: string;
  readonly token: string;
  readonly words?: string;
  readonly expiresAt: DateTime.Utc;
  readonly notes: ReadonlyArray<string>;
}): string =>
  [
    `Pairing with ${input.serverLabel} (${input.origin}).`,
    "",
    renderTerminalQrCode(input.pairingUrl),
    "",
    ...(input.words ? [pairingWordsLine(input.words)] : []),
    `Pairing URL: ${input.pairingUrl}`,
    `App link: ${buildPairingAppLink(input.pairingUrl)}`,
    `Token: ${input.token}`,
    `Expires: ${DateTime.formatIso(input.expiresAt)}`,
    ...input.notes.flatMap((note) => ["", `Note: ${note}`]),
    "",
  ].join("\n");

const formatPairWordsOutput = (input: {
  readonly serverLabel: string;
  readonly origin: string;
  readonly words: string;
  readonly expiresAt: DateTime.Utc;
}): string =>
  [
    `Pairing with ${input.serverLabel} (${input.origin}).`,
    "",
    pairingWordsLine(input.words),
    `Expires: ${DateTime.formatIso(input.expiresAt)}`,
    "",
    "Type these words in Connect an environment on the other device.",
    "",
  ].join("\n");

type EnvironmentProbeResult =
  | { readonly _tag: "descriptor"; readonly descriptor: ExecutionEnvironmentDescriptor }
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "path-not-mounted" }
  | { readonly _tag: "not-a-supaterm-server" };

// Tailscale Serve's reply for a path without a handler. It is Go's stock one, so other servers send it too.
const GO_NOT_FOUND_BODY = "404 page not found\n";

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
    if (response.status === 404) {
      const body = yield* response.text.pipe(
        Effect.timeout(PAIR_PROBE_TIMEOUT),
        Effect.orElseSucceed(() => ""),
      );
      return {
        _tag: body === GO_NOT_FOUND_BODY ? "path-not-mounted" : "not-a-supaterm-server",
      } as const;
    }
    const descriptor = yield* HttpClientResponse.filterStatusOk(response).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
      Effect.mapError(() => ({ _tag: "not-a-supaterm-server" }) as const),
    );
    return { _tag: "descriptor", descriptor } as const;
  },
  Effect.catch((outcome) => Effect.succeed(outcome)),
);

export interface DiscoveredPairTarget {
  readonly baseDir: string;
  readonly variant: PairStateVariant;
  readonly state: PersistedServerRuntimeState;
  readonly descriptor: ExecutionEnvironmentDescriptor;
}

export const discoverPairTarget = Effect.fn("pair.discoverPairTarget")(function* (
  explicitBaseDir: string | undefined,
) {
  const hasExplicitBaseDir = explicitBaseDir !== undefined && explicitBaseDir.trim().length > 0;
  const worktreeHome = yield* resolveCliWorktreeHome(Option.fromUndefinedOr(explicitBaseDir));
  const envHome = yield* Config.String("SUPATERM_HOME").pipe(Config.option);
  const baseDir =
    worktreeHome ??
    (yield* resolveBaseDir(hasExplicitBaseDir ? explicitBaseDir : Option.getOrUndefined(envHome)));

  for (const variant of ["userdata", "dev"] as const) {
    const derivedPaths = yield* ServerConfig.deriveServerPaths(
      baseDir,
      variant === "dev" ? DEV_VARIANT_PLACEHOLDER_URL : undefined,
      {},
    );
    const state = yield* readPersistedServerRuntimeState(derivedPaths.serverRuntimeStatePath);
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
  return yield* failServerNotRunning({
    baseDir,
    explicitBaseDir: Option.fromUndefinedOr(explicitBaseDir),
    inLinkedWorktree: worktreeHome !== undefined,
  });
});

/**
 * Built by hand rather than through `resolveServerConfig` to keep the dev-vs-userdata choice
 * pinned to where the runtime state was actually found, independent of ambient environment
 * variables.
 */
export const makePairServerConfig = Effect.fn(function* (input: {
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
    autoBootstrapProjectFromCwd: false,
    logWebSocketEvents: false,
    tailscaleServeEnabled: false,
    tailscaleServePort: DEFAULT_TAILSCALE_SERVE_PORT,
  });
});

/** Where the server answers without the relay: one address for the link, and its other routes. */
export const resolveDirectPairingRoutes = Effect.fn("pair.resolveDirectPairingRoutes")(function* ({
  state,
}: DiscoveredPairTarget) {
  const interfaces = (yield* HostProcess.NetworkInterfaces)();
  const endpoints = yield* discoverBoundEndpoints({
    platform: yield* HostProcess.Platform,
    host: state.host,
    port: state.port,
    privateNetworkOnly: state.privateNetworkOnly,
    interfaces,
  });
  return {
    baseUrl:
      state.devUrl ??
      resolveHeadlessConnectionString(state.host, state.port, {
        interfaces,
        privateEndpoints: state.privateNetworkOnly ? endpoints : undefined,
      }),
    routes: endpoints.map((endpoint) => endpoint.httpBaseUrl),
  };
});

const awaitEnvironmentDescriptor = Effect.fn(function* (baseUrl: string) {
  let last: EnvironmentProbeResult = { _tag: "unreachable" };
  for (let attempt = 0; attempt < TAILSCALE_PROBE_ATTEMPTS; attempt += 1) {
    last = yield* probeEnvironmentDescriptor(baseUrl);
    if (last._tag === "descriptor") {
      return last;
    }
    yield* Effect.sleep(TAILSCALE_PROBE_RETRY_DELAY);
  }
  return last;
});

const resolveTailscalePairingBase = Effect.fn("pair.resolveTailscalePairingBase")(
  function* (input: { readonly target: DiscoveredPairTarget; readonly servePort: number }) {
    const notes: Array<string> = [];
    const status = yield* readTailscaleStatus.pipe(
      Effect.mapError((cause) => new TailscaleUnavailableError({ cause })),
    );
    if (status.stopped) {
      return yield* new TailscaleStoppedError();
    }
    if (status.magicDnsName === null) {
      return yield* new MagicDnsNameMissingError();
    }
    // Without the capability `tailscale serve` blocks on an enablement URL
    // until it times out, which names neither the setting nor where to change it.
    if (status.httpsServeEnabled === false) {
      return yield* new TailscaleServeNotEnabledError();
    }
    const baseUrl = buildTailscaleHttpsBaseUrl({
      magicDnsName: status.magicDnsName,
      servePort: input.servePort,
    });

    // Only an unreachable port, free Serve roots or a mapping already fronting this exact
    // environment, is safe to (re)configure. Any other responder — Supaterm or not
    // — must not have its mapping silently replaced.
    const existing = yield* probeEnvironmentDescriptor(baseUrl);
    if (existing._tag === "descriptor") {
      if (existing.descriptor.environmentId !== input.target.descriptor.environmentId) {
        return yield* new ServesOtherEnvironmentError({ servePort: input.servePort });
      }
      // A matching environment id doesn't prove the port: for a dev server the mapping may
      // front the backend, whose /.well-known also answers, while /pair renders only through
      // the web origin. Dev servers fall through to repoint our mapping at the web port.
      if (input.target.state.devUrl === undefined) {
        return { baseUrl, notes };
      }
    }
    if (existing._tag === "not-a-supaterm-server") {
      return yield* new ServePortOccupiedError({ servePort: input.servePort });
    }
    // A listener the Serve config does not show may have sent the 404, and publishing would hide it.
    // Publishing would also end another app's Funnel on this port.
    if (existing._tag === "path-not-mounted") {
      const shareable = yield* readTailscaleServePortIsShareable(input.servePort).pipe(
        Effect.mapError((cause) => new TailscaleUnavailableError({ cause })),
      );
      if (!shareable) {
        return yield* new ServePortOccupiedError({ servePort: input.servePort });
      }
    }

    const localTarget = resolveTailscaleLocalTarget(input.target.state);
    if (isDevServerNotProxiableError(localTarget)) {
      return yield* localTarget;
    }
    // The probe above fails whenever this host cannot reach its own MagicDNS name, so the Serve
    // config, not the probe, decides whether the port is free.
    const platform = yield* HostProcess.Platform;
    const holder = yield* readTailscaleServeRootHolder(input.servePort, {
      host: (localTarget.localHost ?? "127.0.0.1").replace(/^\[|\]$/gu, ""),
      port: localTarget.localPort,
    }).pipe(Effect.mapError((cause) => new TailscaleUnavailableError({ cause })));
    if (holder === "other") {
      return yield* new ServePortOccupiedError({ servePort: input.servePort });
    }
    yield* ensureTailscaleServe({
      localPort: localTarget.localPort,
      servePort: input.servePort,
      ...(localTarget.localHost !== undefined ? { localHost: localTarget.localHost } : {}),
    }).pipe(
      Effect.mapError((cause) => {
        const diagnostic =
          cause._tag === "TailscaleCommandExitError" ? cause.stderrDiagnostic : undefined;
        if (diagnostic === "unsupported-target" && localTarget.localHost !== undefined) {
          return new TailscaleServeTargetRefusedError({ localHost: localTarget.localHost });
        }
        // Only Linux tailscaled has an operator; elsewhere a denial needs another fix.
        if (diagnostic === "permission-denied" && platform === "linux") {
          return new TailscaleOperatorRequiredError({ cause });
        }
        return new TailscaleServeFailedError({ servePort: input.servePort, cause });
      }),
    );
    notes.push(
      `Tailscale Serve now maps ${baseUrl} to this server and persists across restarts. Remove it with \`tailscale serve --https=${String(input.servePort)} --set-path=/ off\`.`,
    );

    const probed = yield* awaitEnvironmentDescriptor(baseUrl);
    if (probed._tag === "descriptor") {
      if (probed.descriptor.environmentId !== input.target.descriptor.environmentId) {
        return yield* new ServesOtherEnvironmentError({ servePort: input.servePort });
      }
    } else {
      notes.push(
        "The HTTPS endpoint has not answered yet. First use can take a moment while Tailscale provisions certificates.",
      );
    }
    return { baseUrl, notes };
  },
);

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

const prepareRelayInvitation = Effect.fn("pair.askServer")(function* (
  target: DiscoveredPairTarget,
  config: ServerConfig.ServerConfig["Service"],
  mode: "words" | "shared" | "link",
  payload: { readonly scopes: ReadonlyArray<AuthEnvironmentScope>; readonly label: string },
) {
  const delegated = mode === "link" ? [] : payload.scopes;
  return yield* Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: target.state.origin });
    const { token } = yield* Effect.acquireRelease(
      auth.issueSession({
        scopes: [...new Set([AuthAccessWriteScope, ...delegated])],
        ttl: Duration.seconds(60),
        label: "supaterm pair relay preparation",
      }),
      ({ sessionId }) => auth.revokeSession(sessionId).pipe(Effect.ignore),
    );
    const headers = { authorization: `Bearer ${token}` };
    if (mode !== "link") {
      yield* Console.error("Preparing the pairing invitation over Encrypted Relay…").pipe(
        Effect.delay("2 seconds"),
        Effect.forkScoped,
      );
      const offer = yield* client.relay
        .pairingWords({ headers, payload, query: { customLookup: "1" } })
        .pipe(
          Effect.catchIf(
            (error) => mode === "shared" && canFallBackToPairingLink(error),
            () => Effect.succeed(null),
          ),
        );
      if (offer) {
        if (mode === "words") return { words: offer.words, expiresAt: offer.expiresAt };
        if (offer.pairingUrl) return { ...offer, pairingUrl: offer.pairingUrl };
        yield* client.auth.revokePairingLink({ headers, payload: { id: offer.id } });
      }
    }
    return yield* client.relay.prepare({ headers });
  }).pipe(
    Effect.scoped,
    Effect.provide(EnvironmentAuth.layerRuntime.pipe(Layer.provide(ServerConfig.layer(config)))),
    Effect.catchTags({
      RelayPreparationError: (error) =>
        error.reason === "off"
          ? Effect.fail(new PublicRelayOffError({ settingsPath: config.settingsPath }))
          : Effect.fail(error),
    }),
    Effect.tapError((error) => {
      if (mode !== "words") return Console.error("Pass --no-relay to pair directly instead.");
      return canFallBackToPairingLink(error)
        ? Console.error("Omit --words to try a pairing link instead.")
        : Effect.void;
    }),
  );
});

const ttlFlag = Flag.String("ttl").pipe(
  Flag.withSchema(TtlFromString),
  Flag.withDescription(
    "How long the code works, such as `15m` or `1h`. Defaults to 5 minutes. Setting it leaves out the four words.",
  ),
  Flag.optional,
);

const labelFlag = Flag.String("label").pipe(
  Flag.withDescription("Name to show in the server's list of connections."),
  Flag.optional,
);

const tailscaleFlag = Flag.Boolean("tailscale").pipe(
  Flag.withDescription("Connect over your tailnet. Turns on Tailscale Serve."),
  Flag.withDefault(false),
);

const noRelayFlag = Flag.Boolean("no-relay").pipe(
  Flag.withDescription(
    "Connect directly instead of through Encrypted Relay. --tailscale wins if you pass both.",
  ),
  Flag.withDefault(false),
);

const wordsFlag = Flag.Boolean("words").pipe(
  Flag.withDescription(
    "Show only the four words, to type on the other device. They last 5 minutes and need Encrypted Relay.",
  ),
  Flag.withDefault(false),
);

const tailscaleServePortFlag = Flag.Int("tailscale-serve-port").pipe(
  Flag.withSchema(PortSchema),
  Flag.withDescription("HTTPS port for --tailscale."),
  Flag.withDefault(DEFAULT_TAILSCALE_SERVE_PORT),
);

export const pairCommand = Command.make("pair", {
  baseDir: baseDirFlag,
  scopes: authScopesFlag(AuthStandardClientScopes),
  ttl: ttlFlag,
  label: labelFlag,
  tailscale: tailscaleFlag,
  tailscaleServePort: tailscaleServePortFlag,
  noRelay: noRelayFlag,
  words: wordsFlag,
}).pipe(
  Command.withDescription("Connect another device with a QR code, a link, or four words."),
  Command.withExamples([
    { command: "supaterm pair" },
    { command: "supaterm pair --tailscale", description: "Connect over your tailnet" },
    { command: "supaterm pair --words", description: "Show four words to type instead" },
  ]),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const cliLogLevel = yield* GlobalFlag.LogLevel;
      const logLevel = Option.getOrElse(cliLogLevel, () => "Warn" as const);

      const useRelay = !flags.noRelay && !flags.tailscale;
      const explicitBaseDir = Option.getOrUndefined(flags.baseDir);
      const target = yield* discoverPairTarget(explicitBaseDir);
      yield* requireMatchingServerVersion(target.state);
      const serverProtocolVersion = target.descriptor.orchestrationProtocolVersion ?? 1;
      if (serverProtocolVersion !== ORCHESTRATION_PROTOCOL_VERSION) {
        const platform = yield* HostProcess.Platform;
        const baseDirArgs =
          explicitBaseDir !== undefined && explicitBaseDir.trim().length > 0
            ? ` --base-dir ${hostShellWord(platform, explicitBaseDir)}`
            : "";
        return yield* new IncompatibleServerProtocolError({
          serverVersion: target.descriptor.serverVersion,
          serverProtocolVersion,
          pairCommand: `npx ${hostShellWord(platform, `supaterm@${target.descriptor.serverVersion}`)} pair${baseDirArgs}`,
        });
      }

      const config = yield* makePairServerConfig({ target, logLevel });

      if (flags.words && (!useRelay || Option.isSome(flags.ttl))) {
        return yield* new PairWordsFlagError({
          flag: flags.tailscale ? "--tailscale" : flags.noRelay ? "--no-relay" : "--ttl",
        });
      }
      const header = { serverLabel: target.descriptor.label, origin: target.state.origin };
      const notes: Array<string> = [];
      let irohRelayUrls: IrohRelayUrls | undefined;
      let pairingBaseUrl: string | undefined;
      if (useRelay) {
        const mode = flags.words ? "words" : Option.isSome(flags.ttl) ? "link" : "shared";
        const prepared = yield* prepareRelayInvitation(target, config, mode, {
          scopes: flags.scopes,
          label: Option.getOrElse(flags.label, () => "supaterm pair"),
        });
        if ("words" in prepared) {
          if (!("pairingUrl" in prepared))
            return yield* Console.log(formatPairWordsOutput({ ...header, ...prepared }));
          const { credential } = resolveRemotePairingTarget({
            pairingUrl: prepared.pairingUrl,
          });
          return yield* Console.log(
            formatPairOutput({
              ...header,
              ...prepared,
              token: credential,
              notes,
            }),
          );
        }
        const { relayEndpoint } = prepared;
        irohRelayUrls = prepared.irohRelayUrls;
        pairingBaseUrl = relayEndpoint;
      } else if (flags.tailscale) {
        // Serve stays on after this command exits, so refuse before turning it on.
        const policy = yield* ManagedPolicy.ManagedPolicy.pipe(Effect.provide(ManagedPolicy.layer));
        if (!ManagedLimits.allowsRemoteClients(policy)) {
          return yield* ManagedLimits.refuseRemoteClients(
            policy,
            "so Tailscale Serve cannot be turned on",
          );
        }
        const resolved = yield* resolveTailscalePairingBase({
          target,
          servePort: flags.tailscaleServePort,
        });
        pairingBaseUrl = resolved.baseUrl;
        notes.push(...resolved.notes);
      }
      const direct = yield* resolveDirectPairingRoutes(target);
      if (pairingBaseUrl === undefined) {
        pairingBaseUrl = direct.baseUrl;
        if (isLoopbackHost(new URL(pairingBaseUrl).hostname)) {
          notes.push(
            `This URL is only reachable from this machine. Re-run with --tailscale, or use \`${yield* resolveHostCliHint("up", Option.some(target.baseDir), ["--lan"])}\` to set up a background service on a trusted network.`,
          );
        } else if (target.state.privateNetworkOnly && !target.state.devUrl) {
          notes.push("This link uses plain HTTP. Use it only on a trusted private network.");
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
        irohRelayUrls,
        routes: direct.routes,
      });

      yield* Console.log(
        formatPairOutput({
          ...header,
          pairingUrl,
          token: issued.credential,
          expiresAt: issued.expiresAt,
          notes,
        }),
      );
    }),
  ),
);
