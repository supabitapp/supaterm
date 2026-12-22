#!/usr/bin/env node
// One side of a connect benchmark: the checkout's real server behind simulated links, and the
// checkout's real client runtime (supervisor, driver, RPC session, shell and thread sync) with
// in-memory storage. connect-metrics.ts copies this file into the checkout it measures.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/global-fetch-in-effect, effecttsgo/global-random, effecttsgo/crypto-random-uuid, effecttsgo/crypto-random-uuid-in-effect -- a harness timing real processes and sockets on the wall clock.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeTimersPromises from "node:timers/promises";

// The runtime's modules resolve copy as they load.
import "../../../packages/shared/src/testing/i18n.ts";
import {
  AuthStandardClientScopes,
  CommandId,
  type EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@supaterm/contracts";
import { getPairingTokenFromUrl } from "@supaterm/shared/remote";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

import {
  makeFakePlatform,
  makeInMemoryStorage,
} from "../../../packages/client-runtime/testkit/FakePlatform.ts";
import type { InMemoryStorage } from "../../../packages/client-runtime/testkit/FakePlatform.ts";
import { bootstrapRemoteBearerSession } from "../../../packages/client-runtime/src/authorization/remote.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  SshConnectionProfile,
} from "../../../packages/client-runtime/src/connection/catalog.ts";
import * as ConnectionLayer from "../../../packages/client-runtime/src/connection/layer.ts";
import {
  BearerConnectionTarget,
  type PersistedConnectionTarget,
  SshConnectionTarget,
} from "../../../packages/client-runtime/src/connection/model.ts";
import * as EnvironmentRegistry from "../../../packages/client-runtime/src/connection/registry.ts";
import * as RelayGateway from "../../../packages/client-runtime/src/relay/gateway.ts";
import { requestGuarded } from "../../../packages/client-runtime/src/rpc/client.ts";
import * as RpcHttp from "../../../packages/client-runtime/src/rpc/http.ts";
import * as BoundedThreadSnapshotHttp from "../../../packages/client-runtime/src/state/boundedThreadSnapshotHttp.ts";
import * as ClientState from "../../../packages/client-runtime/src/state/clientState.ts";
import * as EnvironmentShells from "../../../packages/client-runtime/src/state/environmentShells.ts";
import * as EnvironmentThreads from "../../../packages/client-runtime/src/state/environmentThreads.ts";
import * as PullRequestDiffLoader from "../../../packages/client-runtime/src/state/pullRequestDiffHttp.ts";
import * as ShellSnapshotLoader from "../../../packages/client-runtime/src/state/shellSnapshotHttp.ts";
import * as ThreadHistoryController from "../../../packages/client-runtime/src/state/threadHistoryController.ts";
import type { LinkCommand, LinkProfile, LinkReading } from "./link.ts";

const CHECKOUT = NodePath.resolve(import.meta.dirname, "../../..");
const SERVER_DIR = NodePath.join(CHECKOUT, "apps/server");
/** Matches the web client's session options, so the wire matches a desktop or browser client. */
const SESSION_OPTIONS: ConnectionLayer.ConnectionLayerOptions = {
  keybindingsOverridesOnly: true,
  sparseSettings: true,
  usageLimitSources: true,
  hostPressure: true,
  providerCatalogsOnDemand: true,
  providerCatalogDigests: true,
  providerStatusDeltas: true,
  modelCapabilityProfiles: true,
  pingInterval: "10 seconds",
};

export type Route = "tailnet" | "roaming" | "https" | "relay" | "ssh";
export type ConnectEvent =
  | "cold"
  | "warm"
  | "drop"
  | "wake"
  | "path"
  | "switch"
  | "healthy"
  | "host-back";

export interface ClientInput {
  readonly home: string;
  readonly routes: ReadonlyArray<Route>;
  readonly events: ReadonlyArray<ConnectEvent>;
  readonly rounds: number;
  readonly link: { readonly rttMs: number; readonly mbps: number; readonly loss: number };
  readonly timeline: boolean;
}

export interface Sample {
  readonly route: Route;
  readonly event: ConnectEvent;
  /** Until the sidebar rows and the open thread both show a change made while disconnected. */
  readonly currentMs: number;
  readonly shellMs: number;
  readonly threadMs: number;
  readonly requests: ReadonlyArray<string>;
  readonly connections: number;
  readonly bytesUp: number;
  readonly bytesDown: number;
  /** Whether the event replaced the session. A race can open a socket and still lose. */
  readonly replaced: boolean;
  /** The machine's 1-minute load average when the sample ended. */
  readonly load1: number;
}

/** How long the client was connected, or asleep, before each event. Past every 10 minute cache. */
const AWAY_MS = 30 * 60_000;
const RELAY_ADDRESS = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const DEAD_LAN = "http://192.168.77.10:3773";
const ORIGINS: Record<Route, string> = {
  tailnet: "http://100.101.102.103:3773",
  roaming: "http://100.101.102.103:3773",
  https: "https://box.example.com",
  relay: "http://127.0.0.1:49152",
  ssh: "http://127.0.0.1:49153",
};
// The relay doorway and the SSH forward listen on this machine, so opening a connection to them
// costs no round trip; TLS 1.3 costs one more than TCP.
const HANDSHAKES: Record<Route, number> = { tailnet: 1, roaming: 1, https: 2, relay: 0, ssh: 0 };

const now = () => performance.timeOrigin + performance.now();
const sleep = (ms: number) => NodeTimersPromises.setTimeout(ms);
const log = (text: string) => process.stderr.write(`${text}\n`);

interface Link {
  readonly port: number;
  readonly send: (command: LinkCommand) => Promise<unknown>;
  readonly stop: () => void;
}

async function startLink(profile: LinkProfile, upstreamPort: number): Promise<Link> {
  const child = NodeChildProcess.spawn(
    process.execPath,
    [NodePath.join(import.meta.dirname, "link.ts"), JSON.stringify({ profile, upstreamPort })],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const replies = NodeReadline.createInterface({ input: child.stdout });
  let stopped = false;
  child.on("exit", () => {
    if (!stopped) throw new Error("the link process ended");
  });
  const next = async () =>
    JSON.parse(String((await NodeEvents.EventEmitter.once(replies, "line"))[0]));
  const { port } = (await next()) as { port: number };
  return {
    port,
    send: (command) => {
      const reply = next();
      child.stdin.write(`${command}\n`);
      return reply;
    },
    stop: () => {
      stopped = true;
      child.stdin.end();
    },
  };
}

function serverEnv(home: string) {
  const { SUPATERM_HOME: _home, VITE_HTTP_URL: _http, VITE_WS_URL: _ws, ...env } = process.env;
  return {
    ...env,
    HOME: home,
    PATH: `${NodePath.join(home, "base/bin")}:${process.env.PATH ?? ""}`,
    SHELL: NodePath.join(home, "base/bin/login-shell"),
    OTEL_SDK_DISABLED: "true",
    SUPATERM_DEV_SEED: "0",
    SUPATERM_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

const runCli = (home: string, args: ReadonlyArray<string>) =>
  new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      process.execPath,
      ["src/bin.ts", ...args, "--base-dir", NodePath.join(home, "base")],
      { cwd: SERVER_DIR, env: serverEnv(home), maxBuffer: 1 << 26 },
      (error, stdout, stderr) =>
        // Pairing output carries a token, so a failure names only the command.
        error
          ? reject(new Error(`${args.slice(0, 2).join(" ")} failed: ${stderr.slice(-400)}`))
          : resolve(stdout),
    );
  });

async function freePort() {
  const { createServer } = await import("node:net");
  const server = createServer().listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  return port;
}

async function startServer(home: string) {
  const port = await freePort();
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      "src/bin.ts",
      "serve",
      "--base-dir",
      NodePath.join(home, "base"),
      "--port",
      `${port}`,
      "--host",
      "127.0.0.1",
    ],
    { cwd: SERVER_DIR, env: serverEnv(home), stdio: ["ignore", "ignore", "ignore"] },
  );
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([
      NodeEvents.EventEmitter.once(child, "exit"),
      sleep(10_000).then(() => child.kill("SIGKILL")),
    ]);
  };
  const origin = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const ready = await fetch(`${origin}/.well-known/supaterm/environment`).then(
      (response) => (response.ok ? response.json() : undefined),
      () => undefined,
    );
    const recorded = await NodeFSP.stat(
      NodePath.join(home, "base/userdata/server-runtime.json"),
    ).catch(() => undefined);
    if (ready !== undefined && recorded !== undefined) {
      const { environmentId } = ready as { environmentId: EnvironmentId };
      return { port, origin, environmentId, stop };
    }
    await sleep(100);
  }
  await stop();
  throw new Error("the server never answered");
}

/**
 * Node's fetch sends no CORS preflight. A desktop or browser client is a different origin from
 * every remote environment, so this sends the preflights Chromium does, with its cache.
 */
function crossOriginFetch(portOf: (origin: string) => number) {
  // Time the scenario says has passed, on top of the real clock.
  let awayMs = 0;
  const clock = () => now() + awayMs;
  const allowedUntil = new Map<string, number>();
  const localUrl = (url: URL) =>
    `http://127.0.0.1:${portOf(url.origin)}${url.pathname}${url.search}`;
  const simple = new Set(["accept", "accept-language", "content-language"]);
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const custom = [...request.headers.keys()].filter((name) => !simple.has(name)).toSorted();
    const key = `${request.method} ${url.href}`;
    if (
      (custom.length > 0 || !["GET", "HEAD", "POST"].includes(request.method)) &&
      (allowedUntil.get(key) ?? 0) < clock()
    ) {
      const preflight = await fetch(localUrl(url), {
        method: "OPTIONS",
        signal: request.signal,
        headers: {
          origin: "supaterm://app",
          "access-control-request-method": request.method,
          "access-control-request-headers": custom.join(","),
        },
      });
      await preflight.arrayBuffer();
      // Node returns the connection to its pool a turn later; Chromium reuses it at once.
      await NodeTimersPromises.setImmediate();
      if (!preflight.ok) throw new TypeError(`preflight for ${key} answered ${preflight.status}`);
      allowedUntil.set(
        key,
        clock() + Number(preflight.headers.get("access-control-max-age") ?? 5) * 1_000,
      );
    }
    const body = request.body === null ? undefined : await request.arrayBuffer();
    return fetch(localUrl(url), {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      ...(body === undefined ? {} : { body }),
    });
  };
  return { fetchFn: fetchFn as typeof globalThis.fetch, passTime: (ms: number) => (awayMs += ms) };
}

type Runtime = Awaited<ReturnType<typeof bootRuntime>>;

async function bootRuntime(input: {
  readonly storage: InMemoryStorage;
  readonly portOf: (origin: string) => number;
  readonly ssh?: { readonly environmentId: EnvironmentId; readonly token: string };
}) {
  const { fetchFn, passTime } = crossOriginFetch(input.portOf);
  const scope = Scope.makeUnsafe();
  const platform = await Effect.runPromise(makeFakePlatform({ storage: input.storage }));
  const origin = ORIGINS.ssh;
  // The two checks desktop's SSH preparation makes before it hands the forward over.
  platform.ssh.setPrepareHandler(() =>
    Effect.promise(async () => {
      const token = input.ssh!.token;
      const port = input.portOf(origin);
      await (await fetch(`http://127.0.0.1:${port}/.well-known/supaterm/environment`)).json();
      await (
        await fetch(`http://127.0.0.1:${port}/api/auth/session`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json();
      return {
        bootstrap: {
          target: SSH_TARGET,
          httpBaseUrl: `${origin}/`,
          wsBaseUrl: `${origin.replace("http", "ws")}/`,
          pairingToken: null,
        } as never,
        bearerToken: token,
      };
    }),
  );
  const layerPlatform = Layer.mergeAll(
    platform.makeLayer(),
    RelayGateway.layer({
      fetch: fetchFn,
      open: async () => ({ prepare: async () => ORIGINS.relay, close: async () => {} }),
    }),
    RpcHttp.layerRemoteHttpClient(fetchFn),
    Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
      const target = new URL(url);
      const origin = target.origin.replace(/^ws/, "http");
      // Another name for the same address keeps Node from upgrading a pooled HTTP connection,
      // which browsers never do.
      return new WebSocket(
        `ws://localhost:${input.portOf(origin)}${target.pathname}${target.search}`,
        options as never,
      ) as never;
    }),
  );
  const layer = ClientState.layer().pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ShellSnapshotLoader.layer,
        BoundedThreadSnapshotHttp.layer,
        ThreadHistoryController.layer,
        PullRequestDiffLoader.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
    Layer.provideMerge(
      ConnectionLayer.layerWithOptions(SESSION_OPTIONS).pipe(Layer.provideMerge(layerPlatform)),
    ),
  );
  const context = await Effect.runPromise(Layer.buildWithScope(layer, scope));
  const run = <A, E>(
    effect: Effect.Effect<A, E, Layer.Success<typeof layer> | Scope.Scope>,
    signal?: AbortSignal,
  ) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(context), Scope.provide(scope)),
      signal === undefined ? undefined : { signal },
    );
  return {
    run,
    platform,
    passTime,
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

const SSH_TARGET = { alias: "box", hostname: "box.example.com", username: null, port: null };

function savedStorage(route: Route, environmentId: EnvironmentId, token: string): InMemoryStorage {
  const storage = makeInMemoryStorage();
  const targets: Array<PersistedConnectionTarget> = [];
  const add = (connectionId: string, httpBaseUrl: string) => {
    targets.push(new BearerConnectionTarget({ environmentId, connectionId, label: "Box" }));
    storage.profiles.set(
      connectionId,
      new BearerConnectionProfile({
        connectionId,
        environmentId,
        label: "Box",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    );
    storage.credentials.set(connectionId, new BearerConnectionCredential({ token }));
  };
  if (route === "ssh") {
    targets.push(new SshConnectionTarget({ environmentId, connectionId: "ssh", label: "Box" }));
    storage.profiles.set(
      "ssh",
      new SshConnectionProfile({
        connectionId: "ssh",
        environmentId,
        label: "Box",
        target: SSH_TARGET,
      }),
    );
    storage.credentials.set("ssh", new BearerConnectionCredential({ token }));
  } else if (route === "relay") add("box", RELAY_ADDRESS);
  else {
    // Pairing learns every address the host reports, so a roaming client also tries its home LAN.
    if (route === "roaming") add("lan", `${DEAD_LAN}/`);
    add("box", `${ORIGINS[route]}/`);
  }
  storage.targetsByEnv.set(environmentId, targets);
  return storage;
}

/** Resolves with when each surface shows `title` from a live subscription. */
function watchCurrent(runtime: Runtime, environmentId: EnvironmentId, threadId: ThreadId) {
  let title = "";
  let shellAt: number | undefined;
  let threadAt: number | undefined;
  let done = Promise.withResolvers<{ shellAt: number; threadAt: number }>();
  let latestShell: EnvironmentShells.EnvironmentShellState | undefined;
  let latestThread: { status: string; title: string | undefined } | undefined;
  const check = () => {
    if (
      shellAt === undefined &&
      latestShell?.status === "live" &&
      Option.getOrUndefined(latestShell.snapshot)?.threads.find((row) => row.id === threadId)
        ?.title === title
    )
      shellAt = now();
    if (threadAt === undefined && latestThread?.status === "live" && latestThread.title === title)
      threadAt = now();
    if (shellAt !== undefined && threadAt !== undefined) done.resolve({ shellAt, threadAt });
  };
  const watching = new AbortController();
  void runtime
    .run(
      Effect.gen(function* () {
        const shells = yield* EnvironmentShells.EnvironmentShells;
        const threads = yield* EnvironmentThreads.EnvironmentThreads;
        yield* Effect.all(
          [
            shells.changes(environmentId).pipe(
              Stream.runForEach((state) =>
                Effect.sync(() => {
                  latestShell = state;
                  check();
                }),
              ),
            ),
            threads.changes({ environmentId, threadId }).pipe(
              Stream.runForEach((state) =>
                Effect.sync(() => {
                  latestThread = {
                    status: state.status,
                    title: Option.getOrUndefined(state.data)?.thread.title,
                  };
                  check();
                }),
              ),
            ),
          ],
          { concurrency: "unbounded", discard: true },
        );
      }),
      watching.signal,
    )
    .catch(() => undefined);
  return {
    expect: (next: string) => {
      title = next;
      shellAt = undefined;
      threadAt = undefined;
      done = Promise.withResolvers();
    },
    current: async (what: string) => {
      check();
      const result = await Promise.race([done.promise, sleep(120_000)]);
      if (result === undefined)
        throw new Error(
          `${what} never showed current data (shell ${latestShell?.status}, thread ${latestThread?.status})`,
        );
      return result;
    },
    stop: () => watching.abort(),
  };
}

async function pairToken(home: string, origin: string) {
  const link = /https?:\/\/\S+\/pair#\S+/.exec(
    await runCli(home, ["pair", "--label", "connect-metrics", "--no-relay"]),
  );
  const credential = link === null ? null : getPairingTokenFromUrl(new URL(link[0]));
  if (credential === null) throw new Error("pair printed no link");
  const session = await Effect.runPromise(
    bootstrapRemoteBearerSession({
      httpBaseUrl: origin,
      credential,
      scopes: AuthStandardClientScopes,
    }).pipe(Effect.provide(RpcHttp.layerRemoteHttpClient(fetch))),
  );
  return session.access_token;
}

type Command = Parameters<
  typeof requestGuarded<typeof ORCHESTRATION_V2_WS_METHODS.dispatchCommand>
>[1];

const dispatch = (runtime: Runtime, environmentId: EnvironmentId, command: object) =>
  runtime.run(
    Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      return yield* registry.run(
        environmentId,
        requestGuarded(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
          commandId: CommandId.make(`command:${crypto.randomUUID()}`),
          ...command,
        } as Command),
      );
    }).pipe(Effect.timeout(Duration.seconds(20)), Effect.orDie),
  );

const generationOf = (runtime: Runtime, environmentId: EnvironmentId) =>
  runtime.run(
    Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (registry) =>
      registry.state(environmentId),
    ).pipe(Effect.map((state) => state.generation)),
  );

async function measureClient(input: ClientInput): Promise<ReadonlyArray<Sample>> {
  const threadId = ThreadId.make(
    (await NodeFSP.readFile(NodePath.join(input.home, "thread-id"), "utf8")).trim(),
  );
  const server = await startServer(input.home);
  const links = new Map<string, Link>();
  const samples: Array<Sample> = [];
  const closers: Array<() => Promise<unknown>> = [];
  try {
    const { environmentId } = server;
    const token = await pairToken(input.home, server.origin);
    // Changes data over its own direct connection while the measured client is cut off.
    const control = await bootRuntime({
      storage: savedStorage("tailnet", environmentId, token),
      portOf: () => server.port,
    });
    closers.push(control.close);
    const controlWatch = watchCurrent(control, environmentId, threadId);
    let revision = 0;
    const rename = async () => {
      const title = `Current ${Date.now()} ${(revision += 1)}`;
      controlWatch.expect(title);
      await dispatch(control, environmentId, { type: "thread.metadata.update", threadId, title });
      await controlWatch.current("the control client");
      return title;
    };
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename();
        break;
      } catch (cause) {
        if (attempt === 20) throw cause;
        await sleep(250);
      }
    }

    for (const route of input.routes) {
      const link = await startLink(
        { ...input.link, handshakeRtts: HANDSHAKES[route] },
        server.port,
      );
      const deadLan = await startLink({ ...input.link, handshakeRtts: 1 }, server.port);
      links.set(route, link);
      links.set(`${route}-lan`, deadLan);
      await deadLan.send("hang");
      const portOf = (origin: string) => (origin === DEAD_LAN ? deadLan.port : link.port);
      const ssh = { environmentId, token };
      const boot = (storage: InMemoryStorage) => bootRuntime({ storage, portOf, ssh });
      const record = async (
        event: ConnectEvent,
        startedAt: number,
        reached: Promise<{ shellAt: number; threadAt: number }>,
        replaced: () => Promise<boolean>,
      ) => {
        const { shellAt, threadAt } = await reached;
        const reading = (await link.send("read")) as LinkReading;
        const sample: Sample = {
          route,
          event,
          currentMs: Math.max(shellAt, threadAt) - startedAt,
          shellMs: shellAt - startedAt,
          threadMs: threadAt - startedAt,
          requests: reading.events
            .filter(({ what }) => /^[A-Z]/.test(what))
            .map(({ what }) => what),
          connections: reading.connections,
          bytesUp: reading.bytesUp,
          bytesDown: reading.bytesDown,
          replaced: await replaced(),
          load1: NodeOS.loadavg()[0]!,
        };
        samples.push(sample);
        log(
          `${route} ${event}: ${sample.currentMs.toFixed(0)} ms (shell ${sample.shellMs.toFixed(0)}, thread ${sample.threadMs.toFixed(0)}), ${sample.requests.length} requests, ${sample.bytesDown} B down${sample.replaced ? "" : ", session kept"}`,
        );
        if (input.timeline) {
          for (const { at, connection, what } of reading.events)
            log(`    +${(at - startedAt).toFixed(0).padStart(6)} ms  #${connection} ${what}`);
        }
      };

      for (const event of input.events.filter((event) => event === "cold" || event === "warm")) {
        const storage = savedStorage(route, environmentId, token);
        for (let round = event === "cold" ? 1 : 0; round <= input.rounds; round += 1) {
          const title = await rename();
          // An app start has no open connections to reuse.
          await link.send("drop");
          await sleep(200);
          await link.send("reset");
          const startedAt = now();
          const runtime = await boot(
            event === "cold" ? savedStorage(route, environmentId, token) : storage,
          );
          const watch = watchCurrent(runtime, environmentId, threadId);
          watch.expect(title);
          const reached = watch.current(`${route} ${event}`);
          // Round 0 of a warm start only fills the caches.
          if (round === 0) await reached;
          else await record(event, startedAt, reached, async () => true);
          await sleep(1_500);
          watch.stop();
          await runtime.close();
        }
      }

      const live = input.events.filter((event) => event !== "cold" && event !== "warm");
      if (live.length === 0) continue;
      const runtime = await boot(savedStorage(route, environmentId, token));
      closers.push(runtime.close);
      const watch = watchCurrent(runtime, environmentId, threadId);
      watch.expect(await rename());
      await watch.current(`${route} first connect`);
      for (const event of live) {
        for (let round = 0; round < input.rounds; round += 1) {
          // A session under 30 s old counts as unstable and backs off after a drop.
          await sleep(event === "drop" ? 31_000 : 6_000);
          runtime.passTime(AWAY_MS);
          const generation = await generationOf(runtime, environmentId);
          // A healthy wake keeps its socket, so its requests show what a needless race costs.
          if (event !== "healthy") await link.send(event === "host-back" ? "hang" : "freeze");
          if (event === "switch")
            await Effect.runPromise(runtime.platform.setNetworkStatus("offline"));
          let title = await rename();
          watch.expect(title);
          if (event === "switch") await sleep(1_000);
          if (event === "host-back") await sleep(20_000 + Math.random() * 40_000);
          await link.send("reset");
          const startedAt = now();
          if (event === "drop") await link.send("drop");
          if (event === "wake" || event === "healthy")
            await Effect.runPromise(runtime.platform.emitWakeup("system-resumed"));
          if (event === "path")
            await Effect.runPromise(runtime.platform.emitWakeup("network-changed"));
          if (event === "switch")
            await Effect.runPromise(runtime.platform.setNetworkStatus("online"));
          if (event === "host-back") await link.send("up");
          if (event === "healthy") {
            // Long enough for a race to finish, then show the session still delivers.
            await sleep(4_000);
            title = await rename();
            watch.expect(title);
          }
          await record(
            event,
            startedAt,
            watch.current(`${route} ${event}`),
            async () => (await generationOf(runtime, environmentId)) !== generation,
          );
          await link.send("up");
        }
      }
      watch.stop();
    }
    return samples;
  } finally {
    for (const close of closers) await Promise.race([close().catch(() => undefined), sleep(3_000)]);
    for (const link of links.values()) link.stop();
    await server.stop();
  }
}

/** Fills a fresh home: one project, `rows` idle threads for the sidebar, and one long open thread. */
async function seedHome(home: string, rows: number) {
  const project = NodePath.join(home, "project");
  await NodeFSP.mkdir(project, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(project, "README.md"), "# bench\n");
  const git = (...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.email=bench@example.invalid", "-c", "user.name=bench", ...args],
      {
        cwd: project,
        env: serverEnv(home),
      },
    );
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "init");
  const server = await startServer(home);
  try {
    const added = await runCli(home, ["project", "add", project]);
    log(added.trim().split("\n").at(-1) ?? "");
    let started = "";
    for (let attempt = 0; started === ""; attempt += 1) {
      try {
        started = await runCli(home, [
          "thread",
          "start",
          project,
          "Start",
          "--title",
          "Bench open thread",
          "--provider",
          "devReplay",
          "--model",
          "bench-heavy",
          "--wait",
          "--json",
        ]);
      } catch (cause) {
        if (attempt === 60) throw cause;
        await sleep(2_000);
      }
    }
    const { threadId } = JSON.parse(started) as { threadId: string };
    for (let turn = 2; turn <= 3; turn += 1) {
      await runCli(home, ["thread", "send", threadId, `Turn ${turn}`, "--wait", "--json"]);
    }
    await NodeFSP.writeFile(NodePath.join(home, "thread-id"), threadId);
    const token = await pairToken(home, server.origin);
    const { environmentId } = server;
    const runtime = await bootRuntime({
      storage: savedStorage("tailnet", environmentId, token),
      portOf: () => server.port,
    });
    const shell = await runtime.run(
      Effect.flatMap(EnvironmentShells.EnvironmentShells, (shells) =>
        shells.changes(environmentId).pipe(
          Stream.filter((state) => state.status === "live"),
          Stream.runHead,
          Effect.map((state) => Option.getOrThrow(Option.getOrThrow(state).snapshot)),
        ),
      ),
    );
    const projectId = ProjectId.make(shell.threads.find((row) => row.id === threadId)!.projectId);
    for (let row = 0; row < rows; row += 1) {
      await dispatch(runtime, environmentId, {
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        threadId: ThreadId.make(crypto.randomUUID()),
        projectId,
        title: `Row ${row}: ${["fix the flaky relay test", "review the sidebar polish", "port upstream commits"][row % 3]}`,
        modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model: "bench-heavy" },
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
    }
    await runtime.close();
  } finally {
    await server.stop();
  }
}

process.on("uncaughtException", (error) => {
  log(
    [error.message, String((error as { issue?: unknown }).issue ?? ""), error.stack ?? ""]
      .join("\n")
      .slice(0, 3_000),
  );
  process.exit(1);
});

if (import.meta.main) {
  const [command, argument] = process.argv.slice(2);
  if (command === "seed") {
    const { home, rows } = JSON.parse(argument!) as { home: string; rows: number };
    await seedHome(home, rows);
  } else {
    const samples = await measureClient(JSON.parse(argument!) as ClientInput);
    process.stdout.write(`${JSON.stringify({ samples })}\n`);
  }
  process.exit(0);
}
