import {
  DeviceBootError,
  DeviceHostUnavailableError,
  DeviceOperationError,
  DeviceSimlockIdentityError,
  SimlockGatewayUrl,
  type DeviceHostSummary,
  type DevicePlatform,
  type DevicePlatformAvailability,
  type DeviceSimlockIdentityInput,
  type SimlockDeviceHostConfig,
} from "@supaterm/contracts/device";
import type { ServerSettingsError } from "@supaterm/contracts/settings";
import type { SettingsSecretValue } from "@supaterm/contracts/settingsSecretValue";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { truncate } from "@supaterm/shared/String";
import type { NodeRuntimeUnavailableError } from "@supaterm/shared/nodeRuntime";

import * as SecretResolver from "@supaterm/secret-provider-core/server/SecretResolver";
import * as ServerConfig from "../config.ts";
import type * as ServerSettings from "../serverSettings.ts";
import * as ProcessRunner from "../processRunner.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import { writeAgentDeviceConfig } from "./AgentDeviceTarget.ts";
import * as DeviceHost from "./DeviceHost.ts";

const CATALOG_TTL_MS = 60_000;
const REQUEST_TIMEOUT = Duration.seconds(15);
const OPEN_TIMEOUT = Duration.minutes(7);
const COMMAND_TIMEOUT = Duration.minutes(2);
const RENEW_INTERVAL = Duration.minutes(2);
const STREAM_PATH = /^\/vendor\/serve-sim\/helper\/([^/]+)\/stream\.avcc$/;
const INPUT_PATH = "/vendor/serve-sim/helper/ws";

const Catalog = Schema.Struct({
  platforms: Schema.Array(
    Schema.Struct({
      platform: Schema.String,
      modelRuntimes: Schema.Record(Schema.String, Schema.Array(Schema.String)),
      modelClasses: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      modelWorkers: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
      virtualDevices: Schema.optional(Schema.Literal(false)),
    }),
  ),
});
const decodeCatalog = Schema.decodeUnknownEffect(Catalog);
const Status = Schema.Struct({
  devices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        spec: Schema.Struct({
          platform: Schema.String,
          model: Schema.String,
          osVersion: Schema.String,
        }),
        state: Schema.String,
        physical: Schema.Boolean,
        class: Schema.optional(Schema.String),
        workerId: Schema.optional(Schema.String),
      }),
    ),
  ),
  workers: Schema.optional(
    Schema.Array(
      Schema.Struct({ id: Schema.String, connection: Schema.String, drained: Schema.Boolean }),
    ),
  ),
});
const decodeStatus = Schema.decodeUnknownEffect(Status);
const LEASABLE_PHONE_STATES = new Set(["ready", "leased", "reclaiming"]);
const decodeSessionRecord = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ leaseId: Schema.String })),
);
const CliFailure = Schema.Struct({
  error: Schema.Struct({
    message: Schema.String,
    hint: Schema.optional(Schema.String),
    logPath: Schema.optional(Schema.String),
    details: Schema.optional(Schema.Unknown),
  }),
});
const responseLine = (details: unknown) =>
  typeof details === "object" &&
  details !== null &&
  "line" in details &&
  typeof details.line === "string"
    ? details.line
    : undefined;
const decodeCliFailure = Schema.decodeUnknownOption(Schema.fromJsonString(CliFailure));
const describeCliFailure = ({ error }: typeof CliFailure.Type) => {
  const line = responseLine(error.details);
  return [
    error.message,
    error.hint,
    line ? `The daemon answered: ${truncate(line, 300)}` : undefined,
    error.logPath ? `Log: ${error.logPath}` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
};

interface Lease {
  readonly leaseId: string;
  readonly platform: DevicePlatform;
  readonly physical: boolean;
  readonly name: string;
  readonly version: string;
  readonly session: string;
  readonly dir: string;
  readonly configPath: string;
  readonly installDirectory: string;
  readonly token: string;
}

const catalogId = (platform: DevicePlatform, model: string, osVersion?: string) =>
  `simlock:${platform}${osVersion === undefined ? "" : `@${encodeURIComponent(osVersion)}`}:${model}`;
const parseCatalogId = (id: string) => {
  const match = /^simlock:(ios|android)(?:@([^:]*))?:(.+)$/.exec(id);
  return match
    ? {
        platform: match[1] as DevicePlatform,
        model: match[3]!,
        osVersion: match[2] === undefined ? undefined : decodeURIComponent(match[2]),
      }
    : null;
};
const platformVersion = (platform: DevicePlatform, runtime: string | undefined) =>
  `${platform === "ios" ? "iOS" : "Android"}${runtime ? ` ${runtime}` : ""}`;

const AGENT_DEVICE_PATH = "/v1/agent-device";
const decodeGateway = Schema.decodeUnknownOption(SimlockGatewayUrl);

const machineSimlockToken = (environment: NodeJS.ProcessEnv) => {
  const base = environment.AGENT_DEVICE_DAEMON_BASE_URL?.trim().replace(/\/+$/, "");
  const agentToken = environment.AGENT_DEVICE_DAEMON_AUTH_TOKEN?.trim();
  if (!base?.endsWith(AGENT_DEVICE_PATH) || !agentToken) return null;
  const gatewayUrl = Option.getOrNull(decodeGateway(base.slice(0, -AGENT_DEVICE_PATH.length)));
  return gatewayUrl ? { gatewayUrl, agentToken } : null;
};

export const resolveSimlockToken = Effect.fn("SimlockDeviceHost.resolveToken")(function* (
  secrets: SecretResolver.SecretResolver["Service"],
  gatewayUrl: string,
  saved: { readonly gatewayUrl: string; readonly agentToken: SettingsSecretValue } | undefined,
  environment: NodeJS.ProcessEnv,
) {
  if (saved?.agentToken && saved.gatewayUrl === gatewayUrl)
    return {
      agentToken: yield* requireSettingsSecret(secrets, saved.agentToken),
      source: "settings" as const,
    };
  const machine = machineSimlockToken(environment);
  return machine && machine.gatewayUrl === gatewayUrl
    ? { agentToken: machine.agentToken, source: "env" as const }
    : null;
});

const describeGatewayFailure = (cause: unknown, gatewayUrl: string, tokenOwner: string) => {
  if (Cause.isTimeoutError(cause)) return `Could not reach the Simlock gateway at ${gatewayUrl}.`;
  if (!HttpClientError.isHttpClientError(cause))
    return `The Simlock gateway at ${gatewayUrl} sent an answer Supaterm could not read.`;
  if (cause.reason._tag === "StatusCodeError") {
    const status = cause.reason.response.status;
    return status === 401 || status === 403
      ? `The Simlock gateway refused the agent token for ${tokenOwner}.`
      : `The Simlock gateway at ${gatewayUrl} answered HTTP ${status}.`;
  }
  return cause.reason._tag === "TransportError"
    ? `Could not reach the Simlock gateway at ${gatewayUrl}.`
    : `The Simlock gateway at ${gatewayUrl} sent an answer Supaterm could not read.`;
};

const decodeIdentity = Schema.decodeUnknownEffect(
  Schema.Struct({ name: Schema.String, role: Schema.String }),
);

const gatewayRequest = (
  http: HttpClient.HttpClient,
  gateway: string,
  agentToken: string,
  method: "GET" | "POST" | "DELETE",
  route: string,
) => {
  const request = HttpClientRequest.make(method)(`${gateway}${route}`).pipe(
    HttpClientRequest.bearerToken(agentToken),
  );
  return http
    .execute(method === "POST" ? HttpClientRequest.bodyJsonUnsafe(request, {}) : request)
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.scoped,
      Effect.timeout(REQUEST_TIMEOUT),
    );
};

export const checkIdentity = Effect.fn("SimlockDeviceHost.checkIdentity")(
  function* (
    settings: ServerSettings.ServerSettingsService["Service"],
    input: DeviceSimlockIdentityInput,
  ) {
    const secrets = yield* SecretResolver.SecretResolver;
    const current = yield* settings.getSettings;
    if (!current.simlockDeviceHostsEnabled)
      return yield* new DeviceSimlockIdentityError({
        reason: "Simlock device hosts are disabled.",
      });
    const environment = yield* HostProcess.Environment;
    const gatewayUrl = input.gatewayUrl || machineSimlockToken(environment)?.gatewayUrl;
    if (!gatewayUrl)
      return yield* new DeviceSimlockIdentityError({
        reason: "This machine's agent-device does not point at a Simlock gateway.",
      });
    const savedHost =
      input.hostId === undefined
        ? undefined
        : current.simlockDeviceHosts.find((host) => host.id === input.hostId);
    const token = input.agentToken
      ? {
          agentToken: yield* requireSettingsSecret(secrets, input.agentToken),
          source: "entered" as const,
        }
      : yield* resolveSimlockToken(secrets, gatewayUrl, savedHost, environment);
    if (!token)
      return yield* new DeviceSimlockIdentityError({
        reason: savedHost?.agentToken
          ? "The saved token is for another gateway. Enter one for this gateway."
          : "No agent token for this gateway on this machine.",
      });
    const identity = yield* gatewayRequest(
      yield* HttpClient.HttpClient,
      gatewayUrl,
      token.agentToken,
      "GET",
      "/v1/identity",
    ).pipe(
      Effect.flatMap(decodeIdentity),
      Effect.mapError(
        (cause) =>
          new DeviceSimlockIdentityError({
            reason: describeGatewayFailure(
              cause,
              gatewayUrl,
              token.source === "env" ? "this machine" : "this environment",
            ),
          }),
      ),
    );
    if (identity.role !== "agent")
      return yield* new DeviceSimlockIdentityError({
        reason: `That is a ${identity.role} token. Create one with --role agent.`,
      });
    return { gatewayUrl, signedInAs: identity.name, tokenSource: token.source };
  },
  Effect.catchTags({
    ServerSettingsError: () =>
      Effect.fail(new DeviceSimlockIdentityError({ reason: "Could not read the saved token." })),
    SettingsSecretUnresolvedError: (error) =>
      Effect.fail(new DeviceSimlockIdentityError({ reason: error.message })),
  }),
);

type AgentDeviceCli = Effect.Effect<
  { readonly nodePath: string; readonly entryPath: string },
  DeviceHost.DeviceHostError | NodeRuntimeUnavailableError
>;

export const make = Effect.fn("SimlockDeviceHost.make")(function* (
  config: SimlockDeviceHostConfig,
  agentDeviceCli: AgentDeviceCli,
  onLeaseEnded: Effect.Effect<void>,
  /** This host as settings save it now, which may be newer than `config`. */
  savedConfig: Effect.Effect<SimlockDeviceHostConfig | undefined, ServerSettingsError>,
) {
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const server = yield* ServerConfig.ServerConfig;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const environment = yield* HostProcess.Environment;
  const secrets = yield* SecretResolver.SecretResolver;
  const hostId = config.id;
  const gateway = config.gatewayUrl;
  const agentDeviceUrl = `${gateway}/v1/agent-device`;
  const hostDir = path.join(server.stateDir, "device", "simlock", hostId);
  const leases = new Map<string, Lease>();
  let starting = 0;
  let stops = 0;
  const keepAlive = yield* FiberMap.make<string>();
  let catalog: {
    readonly at: number;
    readonly devices: ReadonlyArray<DeviceHost.HostDevice>;
  } | null = null;
  let platforms: ReadonlyArray<DevicePlatformAvailability> = [];
  let ready: DeviceHost.DeviceHostReady | null = null;
  let cli: { readonly nodePath: string; readonly entryPath: string } | null = null;

  const unavailable = (reason: string, cause?: unknown) =>
    new DeviceHostUnavailableError({
      hostId,
      hostLabel: config.label,
      reason,
      ...(cause === undefined ? {} : { cause }),
    });

  // The saved token may already belong to a gateway that replaced this host's.
  const currentToken = savedConfig.pipe(
    Effect.flatMap((saved) => resolveSimlockToken(secrets, gateway, saved, environment)),
    Effect.mapError((error) => unavailable(error.message, error)),
    Effect.flatMap((token) =>
      token
        ? Effect.succeed(token.agentToken)
        : Effect.fail(unavailable(`Add an agent token for ${config.label} in Settings.`)),
    ),
  );

  const request = (agentToken: string, method: "GET" | "POST" | "DELETE", route: string) =>
    gatewayRequest(http, gateway, agentToken, method, route);

  const agentEnvironment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries({
      ...environment,
      ELECTRON_RUN_AS_NODE: "1",
      AGENT_DEVICE_NO_UPDATE_NOTIFIER: "1",
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    }).filter(
      ([name]) =>
        !/^AGENT_DEVICE_(DAEMON_BASE_URL|DAEMON_AUTH_TOKEN|CONFIG|STATE_DIR|SESSION)$/.test(name),
    ),
  );

  const agentDevice = Effect.fn("SimlockDeviceHost.agentDevice")(function* (
    lease: Pick<Lease, "session" | "configPath">,
    args: ReadonlyArray<string>,
    options: { readonly cwd?: string; readonly timeout?: Duration.Input } = {},
  ) {
    if (!cli) return yield* unavailable(`${config.label} is not ready.`);
    const result = yield* runner
      .run({
        command: cli.nodePath,
        args: [
          cli.entryPath,
          ...args,
          "--session",
          lease.session,
          "--config",
          lease.configPath,
          "--json",
        ],
        env: agentEnvironment,
        ...(options.cwd ? { cwd: options.cwd } : {}),
        timeout: options.timeout ?? COMMAND_TIMEOUT,
      })
      .pipe(Effect.mapError((cause) => unavailable("agent-device could not run.", cause)));
    if (result.code !== 0) {
      const failure = decodeCliFailure(result.stdout);
      return yield* unavailable(
        Option.match(failure, {
          onNone: () => `agent-device ${args[0]} failed (exit code ${result.code ?? "none"}).`,
          onSome: describeCliFailure,
        }),
      );
    }
  });

  const fetchPhones = Effect.fn("SimlockDeviceHost.fetchPhones")(function* (agentToken: string) {
    const status = yield* request(agentToken, "GET", "/v1/status").pipe(
      Effect.flatMap(decodeStatus),
    );
    const usableWorkers = new Set(
      (status.workers ?? [])
        .filter((worker) => worker.connection === "connected" && !worker.drained)
        .map((worker) => worker.id),
    );
    const phones = new Map<string, DeviceHost.HostDevice>();
    for (const device of status.devices ?? []) {
      const { platform, model, osVersion } = device.spec;
      if (!device.physical || (platform !== "ios" && platform !== "android")) continue;
      if (device.class !== undefined && device.class !== "phone" && device.class !== "tablet")
        continue;
      if (!LEASABLE_PHONE_STATES.has(device.state)) continue;
      if (device.workerId !== undefined && !usableWorkers.has(device.workerId)) continue;
      const id = catalogId(platform, model, osVersion);
      phones.set(id, {
        id,
        platform,
        name: model,
        version: platformVersion(platform, osVersion),
        booted: false,
        physical: true,
      });
    }
    return [...phones.values()];
  });

  const fetchCatalog = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (catalog && now - catalog.at < CATALOG_TTL_MS) return catalog.devices;
    const agentToken = yield* currentToken;
    const decoded = yield* request(agentToken, "GET", "/v1/catalog").pipe(
      Effect.flatMap(decodeCatalog),
      Effect.mapError((cause) =>
        unavailable(describeGatewayFailure(cause, gateway, config.label), cause),
      ),
    );
    const byPlatform = decoded.platforms.map((entry) => {
      if (
        (entry.platform !== "ios" && entry.platform !== "android") ||
        entry.virtualDevices === false
      )
        return null;
      const platform: DevicePlatform = entry.platform;
      return Object.entries(entry.modelRuntimes).flatMap(([model, runtimes]) => {
        const kind = entry.modelClasses?.[model];
        const workers = entry.modelWorkers?.[model];
        if (runtimes.length === 0 || (workers !== undefined && workers.length === 0)) return [];
        if (kind !== undefined && kind !== "phone" && kind !== "tablet") return [];
        return [
          {
            id: catalogId(platform, model),
            platform,
            name: model,
            version: platformVersion(platform, runtimes.at(-1)),
            booted: false,
            physical: false,
          } satisfies DeviceHost.HostDevice,
        ];
      });
    });
    const virtual = byPlatform.flatMap((entry) => entry ?? []);
    const phones = yield* fetchPhones(agentToken).pipe(
      Effect.tapError((cause) => Effect.logWarning("Could not list Simlock phones", { cause })),
      Effect.option,
    );
    const devices = [...virtual, ...Option.getOrElse(phones, () => [])];
    catalog =
      Option.isSome(phones) &&
      devices.length > 0 &&
      byPlatform.every((entry) => entry === null || entry.length > 0)
        ? { at: now, devices }
        : null;
    return devices;
  });

  const loadCatalog = Effect.gen(function* () {
    const result = yield* fetchCatalog.pipe(Effect.result);
    const available = result._tag === "Success" ? result.success : [];
    const detail = result._tag === "Failure" ? result.failure.reason : undefined;
    platforms = (["ios", "android"] as const).map((platform) =>
      available.some((device) => device.platform === platform) ||
      [...leases.values()].some((lease) => lease.platform === platform)
        ? { platform, available: true }
        : {
            platform,
            available: false,
            reason: detail ?? `The pool has no ${platform === "ios" ? "iOS" : "Android"} devices.`,
          },
    );
    if (result._tag === "Failure" && leases.size === 0) return yield* result.failure;
    return { available, detail };
  });

  const forget = (lease: Lease) =>
    Effect.suspend(() => {
      leases.delete(lease.leaseId);
      return fs.remove(lease.dir, { recursive: true, force: true }).pipe(Effect.ignore);
    });

  const release = Effect.fn("SimlockDeviceHost.release")(function* (lease: Lease) {
    if (leases.get(lease.leaseId) !== lease) return;
    yield* agentDevice(lease, ["close"]).pipe(
      Effect.catch(() =>
        request(lease.token, "DELETE", `/v1/leases/${encodeURIComponent(lease.leaseId)}`),
      ),
      Effect.tapError((cause) =>
        Effect.logWarning("Could not release Simlock lease", { leaseId: lease.leaseId, cause }),
      ),
      Effect.ignore,
    );
    yield* forget(lease);
  });

  const renewLoop = Effect.fn("SimlockDeviceHost.renewLoop")(function* (lease: Lease) {
    const deadline =
      (yield* Clock.currentTimeMillis) +
      Duration.toMillis(Duration.minutes(config.maxLeaseMinutes));
    while (true) {
      const left = deadline - (yield* Clock.currentTimeMillis);
      yield* Effect.sleep(Duration.millis(Math.min(left, Duration.toMillis(RENEW_INTERVAL))));
      if ((yield* Clock.currentTimeMillis) >= deadline) break;
      const renewed = yield* request(
        lease.token,
        "POST",
        `/v1/leases/${encodeURIComponent(lease.leaseId)}/renew`,
      ).pipe(Effect.result);
      if (renewed._tag === "Success") continue;
      const error = renewed.failure;
      if (
        error._tag === "HttpClientError" &&
        error.reason._tag === "StatusCodeError" &&
        error.reason.response.status === 404
      ) {
        yield* forget(lease);
        return yield* onLeaseEnded;
      }
      yield* Effect.logWarning("Could not renew Simlock lease", { leaseId: lease.leaseId, error });
    }
    yield* Effect.logInfo("Releasing Simlock lease at its maximum age", {
      leaseId: lease.leaseId,
    });
    yield* Effect.uninterruptible(release(lease));
    yield* onLeaseEnded;
  });

  const reserveSlot = Effect.suspend(() => {
    if (leases.size + starting >= config.maxLeases) {
      return Effect.fail(
        unavailable(
          `${config.label} is limited to ${config.maxLeases} ${config.maxLeases === 1 ? "device" : "devices"} at once. Close one in the Device panel first.`,
        ),
      );
    }
    starting++;
    return Effect.void;
  });

  const openLease = Effect.fn("SimlockDeviceHost.openLease")(function* (
    device: DeviceHost.HostDevice,
    context: DeviceHost.DeviceOpenContext | undefined,
  ) {
    const stopsAtOpen = stops;
    const target = parseCatalogId(device.id);
    if (!target) {
      const reason = "This Simlock device is no longer leased. Open it again from the list.";
      return yield* new DeviceBootError({
        hostId,
        deviceId: device.id,
        reason: "launch_failed",
        diagnostics: reason,
        cause: new Error(reason),
      });
    }
    const suffix = (yield* Random.nextIntBetween(0, 0xffffff)).toString(16).padStart(6, "0");
    const session = `supaterm-${suffix}`;
    const dir = path.join(hostDir, suffix);
    const configPath = path.join(dir, "agent-device.json");
    const agentToken = yield* currentToken;
    yield* writeAgentDeviceConfig(server.stateDir, configPath, {
      baseUrl: agentDeviceUrl,
      token: agentToken,
      stateDir: dir,
    }).pipe(
      Effect.provide(services),
      Effect.mapError((cause) => unavailable("Could not write the agent-device config.", cause)),
    );
    const installDirectory = context?.workspaceRoot
      ? yield* fs.realPath(context.workspaceRoot).pipe(Effect.orElseSucceed(() => dir))
      : dir;
    const pending = { session, configPath };
    return yield* Effect.gen(function* () {
      yield* agentDevice(pending, ["connect", "proxy", "--daemon-base-url", agentDeviceUrl]);
      yield* agentDevice(
        pending,
        [
          "open",
          "--platform",
          target.platform,
          "--device",
          target.model,
          ...(target.osVersion === undefined ? [] : ["--physical", "--os", target.osVersion]),
        ],
        { cwd: installDirectory, timeout: OPEN_TIMEOUT },
      );
      const record = yield* fs
        .readFileString(path.join(dir, "remote-connections", `${session}.json`))
        .pipe(
          Effect.flatMap(decodeSessionRecord),
          Effect.mapError((cause) => unavailable("agent-device recorded no Simlock lease.", cause)),
        );
      const opened: Lease = {
        leaseId: record.leaseId,
        platform: target.platform,
        physical: device.physical,
        name: target.model,
        version: device.version,
        session,
        dir,
        configPath,
        installDirectory,
        token: agentToken,
      };
      if (stops !== stopsAtOpen)
        return yield* unavailable("Device support stopped while the device was opening.");
      leases.set(opened.leaseId, opened);
      yield* FiberMap.run(keepAlive, opened.leaseId, renewLoop(opened));
      return opened.leaseId;
    }).pipe(
      Effect.onError(() =>
        agentDevice(pending, ["close"]).pipe(
          Effect.ignore,
          Effect.andThen(fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore)),
        ),
      ),
      Effect.mapError((error) =>
        error._tag === "DeviceHostUnavailableError"
          ? new DeviceBootError({
              hostId,
              deviceId: device.id,
              reason: "launch_failed",
              diagnostics: truncate(error.reason, 1_997),
              cause: new Error(error.reason),
            })
          : error,
      ),
    );
  });

  const leaseFor = (deviceId: string) => Option.fromNullishOr(leases.get(deviceId));
  const operationError = (operation: string) => (cause: unknown) =>
    new DeviceOperationError({ operation, reason: "request_failed", cause });

  const screenshotLease = Effect.fn("SimlockDeviceHost.screenshot")(
    function* (lease: Lease) {
      const file = path.join(
        lease.dir,
        `screenshot-${(yield* Random.nextIntBetween(0, 0xffffff)).toString(16)}.png`,
      );
      yield* agentDevice(lease, ["screenshot", file]);
      return yield* fs
        .readFile(file)
        .pipe(Effect.ensuring(fs.remove(file, { force: true }).pipe(Effect.ignore)));
    },
    Effect.mapError(operationError("screenshot")),
  );

  const devices: DeviceHost.DeviceOperations = {
    list: loadCatalog.pipe(
      Effect.mapError(operationError("list")),
      Effect.map(({ available, detail }) => ({
        devices: [
          ...available,
          ...[...leases.values()].map((lease): DeviceHost.HostDevice => ({
            id: lease.leaseId,
            platform: lease.platform,
            name: lease.name,
            version: lease.version,
            booted: true,
            physical: lease.physical,
          })),
        ],
        detail,
      })),
    ),
    boot: (device, context) =>
      leases.has(device.id)
        ? Effect.succeed(device.id)
        : Effect.acquireUseRelease(
            reserveSlot,
            () => openLease(device, context),
            () => Effect.sync(() => void starting--),
          ),
    attach: () => Effect.void,
    shutdown: (device) =>
      Option.match(leaseFor(device.id), {
        onNone: () => Effect.void,
        onSome: (lease) =>
          FiberMap.remove(keepAlive, lease.leaseId).pipe(
            Effect.andThen(release(lease)),
            Effect.uninterruptible,
          ),
      }),
    screenshot: (device) =>
      Option.match(leaseFor(device.id), {
        onNone: () =>
          Effect.fail(operationError("screenshot")(new Error("The Simlock lease has ended"))),
        onSome: screenshotLease,
      }),
    agentEndpoint: (deviceId) =>
      Option.match(leaseFor(deviceId), {
        onNone: () => Effect.fail(unavailable("This Simlock lease has ended.")),
        onSome: (lease) =>
          Effect.succeed({
            kind: "lease" as const,
            session: lease.session,
            configPath: lease.configPath,
            installDirectory: lease.installDirectory,
          }),
      }),
    endsDevices: true,
  };

  const upstream: NonNullable<DeviceHost.DeviceHostReady["upstream"]> = (hubPath, search) =>
    Effect.sync(() => {
      const stream = STREAM_PATH.exec(hubPath);
      let deviceId: string | null;
      try {
        deviceId = stream
          ? decodeURIComponent(stream[1]!)
          : hubPath === INPUT_PATH
            ? search.get("device")
            : null;
      } catch {
        return null;
      }
      const lease = deviceId === null ? undefined : leases.get(deviceId);
      if (!lease) return null;
      return {
        url: `${gateway}/v1/leases/${encodeURIComponent(lease.leaseId)}/${stream ? "stream" : "input"}`,
        headers: { authorization: `Bearer ${lease.token}` },
        protocols: [],
      };
    });

  const ensureReady: DeviceHost.DeviceHost["Service"]["ensureReady"] = Effect.fn(
    "SimlockDeviceHost.ensureReady",
  )(function* (onPhase) {
    if (ready) return ready;
    yield* onPhase("installing");
    cli = yield* agentDeviceCli;
    const { nodePath } = cli;
    ready = {
      nodePath,
      hub: { origin: gateway },
      devices,
      upstream,
      run: () =>
        Effect.succeed({
          stdout: "",
          stderr: "Simlock devices cannot run host commands.",
          code: 127,
        }),
      helpers: { serveSimAxSettings: null, serveSimCli: null },
    };
    return ready;
  });

  const stopAll = Effect.gen(function* () {
    stops++;
    yield* FiberMap.clear(keepAlive);
    yield* Effect.forEach([...leases.values()], release, { discard: true, concurrency: 4 });
  }).pipe(Effect.ignore);
  yield* Effect.addFinalizer(() => stopAll);

  const platformAvailability = (platform: DevicePlatform) =>
    loadCatalog.pipe(
      Effect.ignore,
      Effect.map(
        (): DevicePlatformAvailability =>
          platforms.find((candidate) => candidate.platform === platform) ?? {
            platform,
            available: false,
          },
      ),
    );

  const summary: Effect.Effect<DeviceHostSummary> = Effect.sync(() => ({
    id: hostId,
    label: config.label,
    kind: "simlock" as const,
    platforms,
    hubInstalled: true,
    agentDeviceInstalled: true,
  }));

  return DeviceHost.DeviceHost.of({
    id: hostId,
    label: config.label,
    summary,
    platformAvailability,
    ensureReady,
    ensureAgentReady: Effect.fn("SimlockDeviceHost.ensureAgentReady")(function* (onPhase) {
      return { ...(yield* ensureReady(onPhase)), agentDevice: null };
    }),
    current: Effect.sync(() => ready),
    stopAgent: Effect.void,
    stop: stopAll,
  });
});
