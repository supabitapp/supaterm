// oxlint-disable effecttsgo/node-builtin-import -- e2e reads its target configuration before the runtime starts.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { run } from "../scenarios/shell.ts";
import { DeviceError } from "./device.ts";
import { defaultHost } from "./target.ts";

const decodeProfile = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({ daemonBaseUrl: Schema.NonEmptyString, daemonAuthToken: Schema.NonEmptyString }),
  ),
);

function poolConnection() {
  const daemonBaseUrl = NodeProcess.env.SIMLOCK_AGENT_DEVICE_URL;
  const daemonAuthToken = NodeProcess.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN;
  if (daemonBaseUrl) return daemonAuthToken ? { daemonBaseUrl, daemonAuthToken } : undefined;
  const profile = NodePath.join(NodeOS.homedir(), ".simlock", "agent-device-profile.json");
  if (!NodeFS.existsSync(profile)) return undefined;
  const parsed = decodeProfile(NodeFS.readFileSync(profile, "utf8"));
  return parsed._tag === "Some" ? parsed.value : undefined;
}

export const poolHost = (platform: "ios" | "android") =>
  NodeProcess.env.SUPATERM_SIMLOCK_HOST || defaultHost(platform);

export const availablePool = Effect.gen(function* () {
  const connection = yield* Effect.try({
    try: poolConnection,
    catch: () => new DeviceError({ message: "Cannot read the local Simlock profile." }),
  }).pipe(Effect.orElseSucceed(() => undefined));
  if (!connection) return undefined;
  const healthy = yield* HttpClient.execute(
    HttpClientRequest.get(`${connection.daemonBaseUrl.replace(/\/$/, "")}/health`).pipe(
      HttpClientRequest.bearerToken(connection.daemonAuthToken),
    ),
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.timeout("5 seconds"),
    Effect.isSuccess,
  );
  return healthy ? connection : undefined;
}).pipe(Effect.cached, Effect.runSync);

export const requirePool = availablePool.pipe(
  Effect.filterOrFail(
    (connection) => connection !== undefined,
    () =>
      new DeviceError({
        message:
          "Start a local Simlock worker, configure a reachable remote pool or pass --device-target <file>.",
      }),
  ),
);

export function renewLease(
  connection: NonNullable<ReturnType<typeof poolConnection>>,
  leaseId: string,
) {
  const gateway = connection.daemonBaseUrl.replace(/\/v1\/agent-device\/?$/, "");
  return HttpClient.execute(
    HttpClientRequest.post(`${gateway}/v1/leases/${encodeURIComponent(leaseId)}/renew`).pipe(
      HttpClientRequest.bearerToken(connection.daemonAuthToken),
    ),
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.timeout("15 seconds"),
    Effect.catch((error) => Effect.logWarning(`Simlock lease renewal failed (${error._tag}).`)),
    Effect.delay("90 seconds"),
    Effect.forever,
  );
}

const encodeConfig = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const isDeviceError = Schema.is(DeviceError);
const decodeLease = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      leaseId: Schema.NonEmptyString,
      leaseDeviceSpec: Schema.Struct({
        device: Schema.Struct({ model: Schema.NonEmptyString, physical: Schema.Boolean }),
      }),
    }),
  ),
);

export const leaseDevice = Effect.fn("simlock.leaseDevice")(
  function* (platform: "ios" | "android", model: string) {
    const connection = yield* requirePool;
    const fs = yield* FileSystem.FileSystem;
    const state = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-pool-" });
    const session = NodePath.basename(state).toLowerCase();
    const config = NodePath.join(state, "config.json");
    yield* fs.writeFileString(
      config,
      encodeConfig({
        ...connection,
        clientId: session,
        daemonTransport: "http",
        leaseProvider: "proxy",
        runId: session,
        sessionIsolation: "tenant",
        tenant: "supaterm",
      }),
      { mode: 0o600 },
    );
    const command = NodePath.resolve(
      import.meta.dirname,
      "../node_modules/agent-device/bin/agent-device.mjs",
    );
    const args = ["--session", session, "--state-dir", state];
    const invoke = (action: string, options: string[]) =>
      run(command, [action, ...options]).pipe(
        Effect.timeoutOrElse({
          duration: action === "open" ? "420 seconds" : "120 seconds",
          orElse: () => Effect.fail(new DeviceError({ message: `Simlock ${action} timed out.` })),
        }),
      );
    yield* Effect.acquireRelease(invoke("connect", ["--remote-config", config, ...args]), () =>
      invoke("close", args).pipe(Effect.catch((error) => Effect.logWarning(error.message))),
    );
    const targetArgs = [...args, "--platform", platform];
    yield* invoke("open", [
      "--device",
      model,
      ...targetArgs,
      ...(platform === "android" ? ["--no-test-ime"] : []),
    ]);
    const record = NodePath.join(state, "remote-connections", `${session}.json`);
    const lease = decodeLease(yield* fs.readFileString(record));
    if (lease._tag === "None")
      return yield* new DeviceError({ message: "Simlock returned an invalid lease." });
    if (lease.value.leaseDeviceSpec.device.physical)
      return yield* new DeviceError({ message: "Expected a Simlock simulator or emulator lease." });
    const { leaseId, leaseDeviceSpec } = lease.value;
    yield* renewLease(connection, leaseId).pipe(Effect.forkScoped);
    return { command, targetArgs, model: leaseDeviceSpec.device.model };
  },
  Effect.mapError((error) =>
    isDeviceError(error) ? error : new DeviceError({ message: error.message }),
  ),
);
