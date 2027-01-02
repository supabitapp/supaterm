import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import {
  ServerConfig,
  ServerConfigStreamEvent,
  compactProviderModelCapabilities,
  type ServerConfig as ServerConfigType,
  type ServerConfigStreamEvent as ServerConfigStreamEventType,
} from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS, encodeSparseServerSettings } from "@supaterm/contracts/settings";
import { splitSocketFrame } from "@supaterm/shared/socketFrameParts";
import { expect } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  type ConnectionAttemptError,
  type PreparedConnection,
} from "../../src/connection/model.ts";
import * as EnvironmentSupervisor from "../../src/connection/supervisor.ts";
import * as RpcSession from "../../src/rpc/session.ts";
import { makeEnvironmentServerConfigState } from "../../src/state/environmentServers.ts";
import {
  awaitSocketRequest,
  FakeWebSocket,
  type FakeHostOptions,
  type FakeRpcRequestFrame,
} from "../FakeHost.ts";
import { Host, doStep, expectStep } from "./Actors.ts";
import {
  awaitRef,
  createStoryStore,
  recordRpcStream,
  type ClientStoryState,
  type HostRef,
  type RpcStreamRecorder,
  type StoryStep,
} from "./Runner.ts";

const encodeServerConfig = Schema.encodeSync(ServerConfig);
const encodeServerConfigStreamEvent = Schema.encodeSync(ServerConfigStreamEvent);
const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const encodeDefect = Schema.encodeSync(Schema.Defect());

const snapshot = (config: ServerConfigType) => ({
  version: 1 as const,
  type: "snapshot" as const,
  config: encodeServerConfig(config),
});

const compactSnapshot = (
  baseConfig: ServerConfigType,
  options: {
    readonly providers: ServerConfigType["providers"];
    readonly settings?: ServerConfigType["settings"];
  },
) => {
  const { settings: _omitted, ...base } = baseConfig;
  const compacted = compactProviderModelCapabilities(options.providers);
  return encodeServerConfigStreamEvent({
    version: 1,
    type: "compactSnapshot",
    config: {
      ...base,
      keybindingsOverridesOnly: true,
      providers: compacted.providers,
      ...(compacted.modelCapabilityProfiles === undefined
        ? {}
        : { modelCapabilityProfiles: compacted.modelCapabilityProfiles }),
      sparseSettings: encodeSparseServerSettings(options.settings ?? DEFAULT_SERVER_SETTINGS),
    },
  });
};

const authErrorExit = (message: string) => [
  {
    _tag: "Fail" as const,
    error: {
      _tag: "EnvironmentAuthorizationError" as const,
      message,
      requiredScope: "orchestration:read" as const,
    },
  },
];

type SubscribeServerConfigOptions = Parameters<RpcSession.RpcSession["subscribeServerConfig"]>[0];
type ServerConfigStreamError = Stream.Error<
  ReturnType<RpcSession.RpcSession["subscribeServerConfig"]>
>;
type DurableConfigRef = Effect.Success<ReturnType<typeof makeEnvironmentServerConfigState>>;
type ProbeError = Effect.Error<RpcSession.RpcSession["probe"]>;

type RawStreamRequest =
  | {
      readonly method: typeof WS_METHODS.subscribeServerConfig;
      readonly input?: Parameters<
        RpcSession.RpcSession["client"][typeof WS_METHODS.subscribeServerConfig]
      >[0];
    }
  | {
      readonly method: typeof WS_METHODS.terminalAttach;
      readonly input: Parameters<
        RpcSession.RpcSession["client"][typeof WS_METHODS.terminalAttach]
      >[0];
    }
  | {
      readonly method: typeof WS_METHODS.terminalObserve;
      readonly input: Parameters<
        RpcSession.RpcSession["client"][typeof WS_METHODS.terminalObserve]
      >[0];
    };

type ConfigFrameAction =
  | { readonly chunks: ReadonlyArray<ServerConfigStreamEventType> }
  | {
      readonly rawChunks:
        | ReadonlyArray<unknown>
        | ((config: ServerConfigType) => ReadonlyArray<unknown>);
    }
  | { readonly exit: "success" | "interrupt" }
  | { readonly authError: string }
  | { readonly defect: string };

interface ActiveStreamHandle {
  readonly socket: FakeWebSocket;
  readonly requestId: string | number;
  readonly received: Queue.Queue<unknown>;
  readonly firstConsumed: Deferred.Deferred<void>;
  readonly fiber: Fiber.Fiber<boolean, never>;
}

interface RpcBoxContext {
  splitPartCount: number;
  extraSleepDelayMs: number;
  directScope?: Scope.Closeable | undefined;
  directSession?: RpcSession.RpcSession | undefined;
  directSocket?: FakeWebSocket | undefined;
  directClosedFiber?: Fiber.Fiber<ConnectionAttemptError, never> | undefined;
  probeFiber?: Fiber.Fiber<void, ProbeError> | undefined;
  configRecorder?: RpcStreamRecorder<unknown> | undefined;
  configCollectFiber?:
    | Fiber.Fiber<ReadonlyArray<ServerConfigStreamEventType>, ServerConfigStreamError>
    | undefined;
  durableConfigState?: DurableConfigRef | undefined;
  readonly streams: Map<string, ActiveStreamHandle>;
}

const storyStore = createStoryStore(
  (): {
    readonly boxes: Map<EnvironmentId, RpcBoxContext>;
  } => ({
    boxes: new Map(),
  }),
);

const getBox = (state: ClientStoryState, box: HostRef): RpcBoxContext => {
  const { boxes } = storyStore.get(state);
  let ctx = boxes.get(box.environmentId);
  if (ctx === undefined) {
    ctx = { splitPartCount: 0, extraSleepDelayMs: 0, streams: new Map() };
    boxes.set(box.environmentId, ctx);
  }
  return ctx;
};

const resolveSocket = (state: ClientStoryState, box: HostRef): FakeWebSocket => {
  const socket = getBox(state, box).directSocket ?? state.host(box).sockets.at(-1);
  if (socket === undefined) throw new Error(`No socket open on '${box.environmentId}'`);
  return socket;
};

const resolveSession = Effect.fn("RpcStory.resolveSession")(function* (
  state: ClientStoryState,
  box: HostRef,
) {
  const ctx = getBox(state, box);
  if (ctx.directSession !== undefined) return ctx.directSession;
  return yield* state.registry().run(
    box.environmentId,
    Effect.gen(function* () {
      const sup = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      return Option.getOrThrow(yield* SubscriptionRef.get(sup.session));
    }),
  );
});

const closeDirectSession = Effect.fn("RpcStory.closeDirectSession")(function* (ctx: RpcBoxContext) {
  if (ctx.directScope !== undefined) {
    const scope = ctx.directScope;
    ctx.directScope = undefined;
    ctx.directSession = undefined;
    ctx.directClosedFiber = undefined;
    ctx.probeFiber = undefined;
    ctx.streams.clear();
    yield* Scope.close(scope, Exit.void);
  }
});

const requireStream = (state: ClientStoryState, box: HostRef, name: string): ActiveStreamHandle => {
  const handle = getBox(state, box).streams.get(name);
  if (handle === undefined) throw new Error(`No active stream '${name}' on '${box.environmentId}'`);
  return handle;
};

const runClientStream = <A, E>(
  stream: Stream.Stream<A, E>,
  sink: {
    readonly received: Queue.Queue<unknown>;
    readonly firstConsumed: Deferred.Deferred<void>;
    readonly stallOnFirst: boolean;
  },
): Effect.Effect<boolean> =>
  stream.pipe(
    Stream.runForEach((ev) =>
      sink.stallOnFirst
        ? Deferred.succeed(sink.firstConsumed, undefined).pipe(Effect.andThen(Effect.never))
        : Queue.offer(sink.received, ev).pipe(Effect.asVoid),
    ),
    Effect.exit,
    Effect.map(Exit.isFailure),
  );

const assertConnError = (
  err: ConnectionAttemptError,
  expected: {
    readonly tag?: "ConnectionTransientError" | "ConnectionBlockedError";
    readonly reason?: string;
    readonly hop?: string;
  },
) => {
  if (expected.tag === "ConnectionTransientError") {
    expect(err).toBeInstanceOf(ConnectionTransientError);
  } else if (expected.tag === "ConnectionBlockedError") {
    expect(err).toBeInstanceOf(ConnectionBlockedError);
  }
  if (expected.reason !== undefined) expect(err.reason).toBe(expected.reason);
  if (expected.hop !== undefined) expect(err.hop).toBe(expected.hop);
};

export const Rpc = {
  snapshot,
  compactSnapshot,
  encodeConfig: encodeServerConfig,

  box(id: string, extra?: Partial<Omit<FakeHostOptions, "environmentId">>): HostRef {
    return Host.define(id, { label: id, httpBaseUrl: `https://${id}.example.test`, ...extra });
  },

  openDirect(
    box: HostRef,
    options: {
      readonly sessionOptions?: RpcSession.RpcSessionOptions;
      readonly target?: "bearer" | "primary";
      readonly throttledClock?: boolean;
      readonly awaitReady?: boolean;
    } = {},
  ): StoryStep {
    return doStep(`open direct RPC session to ${box.environmentId}`, (state) =>
      Effect.gen(function* () {
        const host = state.host(box);
        const ctx = getBox(state, box);
        yield* closeDirectSession(ctx);

        const scope = yield* Scope.make();
        ctx.directScope = scope;
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => (ctx.directScope === scope ? closeDirectSession(ctx) : Effect.void)),
        );

        const wsLayer = Layer.succeed(Socket.WebSocketConstructor, state.webSocketConstructor);
        const factory = yield* RpcSession.RpcSessionFactory.pipe(
          Effect.provide(
            RpcSession.layer(options.sessionOptions ?? {}).pipe(Layer.provide(wsLayer)),
          ),
          Scope.provide(scope),
        );

        const prepared: PreparedConnection = {
          environmentId: host.environmentId,
          label: host.descriptor.label,
          target:
            options.target === "primary"
              ? new PrimaryConnectionTarget({
                  environmentId: host.environmentId,
                  label: host.descriptor.label,
                  httpBaseUrl: host.httpBaseUrl,
                  wsBaseUrl: host.wsBaseUrl,
                })
              : new BearerConnectionTarget({
                  environmentId: host.environmentId,
                  label: host.descriptor.label,
                  connectionId: `conn-${host.environmentId}`,
                }),
          descriptor: host.descriptor,
          httpBaseUrl: host.httpBaseUrl,
          socketUrl: `${host.wsBaseUrl}/ws`,
          httpAuthorization: null,
        };

        let connectEffect = factory.connect(prepared).pipe(Scope.provide(scope));
        if (options.throttledClock === true) {
          ctx.extraSleepDelayMs = 0;
          const baseClock = yield* Clock.Clock;
          connectEffect = connectEffect.pipe(
            Effect.provideService(Clock.Clock, {
              ...baseClock,
              sleep: (duration) => {
                const millis = Duration.toMillis(duration);
                if (ctx.extraSleepDelayMs > 0 && Number.isFinite(millis)) {
                  const extra = ctx.extraSleepDelayMs;
                  ctx.extraSleepDelayMs = 0;
                  return baseClock.sleep(Duration.millis(millis + extra));
                }
                return baseClock.sleep(duration);
              },
            }),
          );
        }

        const session = yield* connectEffect;
        ctx.directSession = session;
        ctx.directClosedFiber = yield* Effect.flip(session.closed).pipe(
          Effect.forkScoped({ startImmediately: true }),
          Scope.provide(scope),
        );
        if (options.awaitReady !== false) {
          yield* session.ready;
          yield* TestClock.adjust(0);
        }
        ctx.directSocket = host.sockets.at(-1);
      }),
    );
  },

  closeDirect(box: HostRef): StoryStep {
    return doStep(`close direct RPC session to ${box.environmentId}`, (state) =>
      closeDirectSession(getBox(state, box)),
    );
  },

  injectClockThrottle(box: HostRef, extraDelayMs: number): StoryStep {
    return doStep(`inject +${extraDelayMs}ms clock throttle on ${box.environmentId}`, (state) => {
      getBox(state, box).extraSleepDelayMs = extraDelayMs;
    });
  },

  expectDirectOpen(box: HostRef): StoryStep {
    return expectStep(`direct session on ${box.environmentId} remains open`, (state) => {
      expect(getBox(state, box).directClosedFiber?.pollUnsafe()).toBeUndefined();
    });
  },

  expectDirectClosed(
    box: HostRef,
    expected: {
      readonly tag?: "ConnectionTransientError" | "ConnectionBlockedError";
      readonly reason?: string;
      readonly hop?: string;
    },
  ): StoryStep {
    return expectStep(`direct session on ${box.environmentId} closed`, (state) =>
      Fiber.join(getBox(state, box).directClosedFiber!).pipe(
        Effect.map((err) => assertConnError(err, expected)),
      ),
    );
  },

  expectDirectReadyFailure(
    box: HostRef,
    expected: { readonly tag: "ConnectionBlockedError" },
  ): StoryStep {
    return expectStep(`direct session ready fails on ${box.environmentId}`, (state) =>
      Effect.flip(getBox(state, box).directSession!.ready).pipe(
        Effect.map((err) => assertConnError(err, expected)),
      ),
    );
  },

  expectSession(
    box: HostRef,
    label: string,
    check: (info: {
      readonly inboundFrames: number;
      readonly awaitingReply: boolean;
      readonly initialConfig: ServerConfigType;
    }) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} session: ${label}`, (state) =>
      Effect.gen(function* () {
        const session = yield* resolveSession(state, box);
        check({
          inboundFrames: yield* session.inboundFrames,
          awaitingReply: yield* session.awaitingReply,
          initialConfig: yield* session.initialConfig,
        });
      }),
    );
  },

  probe(
    box: HostRef,
    options?: {
      readonly spanName?: string;
      readonly background?: boolean;
      readonly expectFailure?: boolean;
    },
  ): StoryStep {
    return doStep(
      `${options?.background ? "start" : "run"} probe on ${box.environmentId}`,
      (state) =>
        Effect.gen(function* () {
          const session = yield* resolveSession(state, box);
          const effect =
            options?.spanName === undefined
              ? session.probe
              : session.probe.pipe(Effect.withSpan(options.spanName));
          if (options?.background === true) {
            getBox(state, box).probeFiber = yield* Effect.forkScoped(effect);
          } else if (options?.expectFailure === true) {
            expect(Exit.isFailure(yield* Effect.exit(effect))).toBe(true);
          } else {
            yield* effect;
          }
        }),
    );
  },

  awaitProbe(box: HostRef): StoryStep {
    return doStep(`await probe completion on ${box.environmentId}`, (state) =>
      Effect.gen(function* () {
        const ctx = getBox(state, box);
        const fiber = ctx.probeFiber;
        if (fiber === undefined) throw new Error(`No in-flight probe on '${box.environmentId}'`);
        ctx.probeFiber = undefined;
        yield* Fiber.join(fiber);
      }),
    );
  },

  sendPong(
    box: HostRef,
    options?: { readonly count: number; readonly interval: Duration.Input },
  ): StoryStep {
    return doStep(`host ${box.environmentId} sends ${options?.count ?? 1} Pong(s)`, (state) =>
      Effect.gen(function* () {
        const socket = resolveSocket(state, box);
        for (let i = 0; i < (options?.count ?? 1); i += 1) {
          if (options !== undefined) yield* TestClock.adjust(options.interval);
          socket.sendPong();
          yield* TestClock.adjust(0);
        }
      }),
    );
  },

  expectPings(box: HostRef, expected: number): StoryStep {
    return expectStep(`sent pings on ${box.environmentId} === ${expected}`, (state) => {
      expect(resolveSocket(state, box).sentPings()).toBe(expected);
    });
  },

  expectSocket(
    box: HostRef,
    label: string,
    check: (
      socket: FakeWebSocket,
      info: {
        readonly open: boolean;
        readonly socketCount: number;
        readonly splitPartCount: number;
      },
    ) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} socket: ${label}`, (state) => {
      const socket = resolveSocket(state, box);
      check(socket, {
        open: socket.readyState === FakeWebSocket.OPEN,
        socketCount: state.host(box).sockets.length,
        splitPartCount: getBox(state, box).splitPartCount,
      });
    });
  },

  expectRequests(
    box: HostRef,
    method: string,
    label: string,
    check: (requests: ReadonlyArray<FakeRpcRequestFrame>, socket: FakeWebSocket) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} ${method} requests: ${label}`, (state) => {
      const socket = resolveSocket(state, box);
      check(socket.sentRequests(method), socket);
    });
  },

  recordStream(box: HostRef, method: string): StoryStep {
    return doStep(`record ${method} stream on ${box.environmentId}`, (state) =>
      recordRpcStream(state.host(box), method).pipe(Effect.asVoid),
    );
  },

  subscribeStream(
    box: HostRef,
    name: string,
    options: RawStreamRequest & { readonly stallOnFirst?: boolean },
  ): StoryStep {
    return doStep(`subscribe stream '${name}' (${options.method}) on ${box.environmentId}`, (s) =>
      Effect.gen(function* () {
        const ctx = getBox(s, box);
        const session = yield* resolveSession(s, box);
        const socket = resolveSocket(s, box);
        const received = yield* Queue.unbounded<unknown>();
        const firstConsumed = yield* Deferred.make<void>();
        const nextIdx = socket.sentRequests().length;
        const sink = { received, firstConsumed, stallOnFirst: options.stallOnFirst === true };
        const runEffect =
          options.method === WS_METHODS.subscribeServerConfig
            ? runClientStream(
                session.client[WS_METHODS.subscribeServerConfig](options.input ?? {}),
                sink,
              )
            : options.method === WS_METHODS.terminalAttach
              ? runClientStream(session.client[WS_METHODS.terminalAttach](options.input), sink)
              : runClientStream(session.client[WS_METHODS.terminalObserve](options.input), sink);
        const fiber =
          ctx.directScope !== undefined
            ? yield* runEffect.pipe(Effect.forkScoped, Scope.provide(ctx.directScope))
            : yield* Effect.forkScoped(runEffect);
        const req = yield* awaitSocketRequest(socket, nextIdx);
        ctx.streams.set(name, { socket, requestId: req.id, received, firstConsumed, fiber });
      }),
    );
  },

  sendStreamChunks(
    box: HostRef,
    name: string,
    chunks: ReadonlyArray<unknown>,
    options?: { readonly awaitConsumed?: "each" | "first" | "none"; readonly packed?: boolean },
  ): StoryStep {
    return doStep(`send ${chunks.length} chunk(s) on stream '${name}'`, (state) =>
      Effect.gen(function* () {
        const handle = requireStream(state, box, name);
        const mode = options?.awaitConsumed ?? "each";
        if (options?.packed === true) handle.socket.sendChunk(handle.requestId, chunks);
        for (const chunk of chunks) {
          if (options?.packed !== true) handle.socket.sendChunk(handle.requestId, [chunk]);
          if (mode === "each") yield* Queue.take(handle.received);
        }
        if (mode === "first") yield* Deferred.await(handle.firstConsumed);
        yield* TestClock.adjust(0);
      }),
    );
  },

  expectStreamAcks(box: HostRef, name: string, expected: number): StoryStep {
    return expectStep(`stream '${name}' sent ${expected} Ack(s)`, (state) => {
      const handle = requireStream(state, box, name);
      expect(handle.socket.sentAcks(handle.requestId)).toHaveLength(expected);
    });
  },

  interruptStream(box: HostRef, name: string): StoryStep {
    return doStep(`interrupt stream '${name}' on ${box.environmentId}`, (state) => {
      const handle = requireStream(state, box, name);
      getBox(state, box).streams.delete(name);
      return Fiber.interrupt(handle.fiber);
    });
  },

  expectStreamFailed(box: HostRef, name: string): StoryStep {
    return expectStep(`stream '${name}' failed on ${box.environmentId}`, (state) => {
      const handle = requireStream(state, box, name);
      getBox(state, box).streams.delete(name);
      return Fiber.join(handle.fiber).pipe(Effect.map((failed) => expect(failed).toBe(true)));
    });
  },

  serveConfig(
    box: HostRef,
    respond: (ctx: {
      readonly config: ServerConfigType;
      readonly index: number;
      readonly input: Record<string, unknown>;
    }) => unknown,
  ): StoryStep {
    return doStep(`serve custom config on ${box.environmentId}`, (state) => {
      const host = state.host(box);
      return recordRpcStream(host, WS_METHODS.subscribeServerConfig, {
        onSub: (sub, index) => {
          sub.send(respond({ config: host.serverConfig, index, input: sub.input }));
        },
      }).pipe(
        Effect.map((recorder) => {
          getBox(state, box).configRecorder = recorder;
        }),
      );
    });
  },

  deliverSplitConfig(box: HostRef, cwd: string, bytesPerSecond: number): StoryStep {
    return doStep(`deliver split-frame initial config on ${box.environmentId}`, (state) =>
      Effect.gen(function* () {
        const host = state.host(box);
        const socket = yield* host.awaitSocket(0);
        const request = yield* awaitSocketRequest(socket);
        expect(request.tag).toBe(WS_METHODS.subscribeServerConfig);
        host.serverConfig = { ...host.serverConfig, cwd };
        const payload = encodeJson({
          _tag: "Chunk",
          requestId: request.id,
          values: [snapshot(host.serverConfig)],
        });
        const parts = splitSocketFrame(payload, bytesPerSecond);
        getBox(state, box).splitPartCount = parts.length;
        const encoder = new TextEncoder();
        for (const part of parts) {
          const bytes = encoder.encode(part);
          yield* TestClock.adjust((bytes.length / bytesPerSecond) * 1000);
          socket.serverMessage(new TextDecoder().decode(bytes));
        }
        yield* TestClock.adjust(0);
      }),
    );
  },

  advanceUntilConnected(box: HostRef, options: { readonly maxSeconds: number }): StoryStep {
    return doStep(`advance clock until ${box.environmentId} connects`, (state) =>
      Effect.gen(function* () {
        yield* state.host(box).awaitSocket(0);
        for (let i = 0; i < options.maxSeconds; i += 1) {
          yield* TestClock.adjust("1 second");
          if ((yield* state.currentState(box.environmentId))?.phase === "connected") break;
        }
        expect((yield* state.currentState(box.environmentId))?.phase).toBe("connected");
      }),
    );
  },

  sendConfig(box: HostRef, action: ConfigFrameAction, requestIndex = 0): StoryStep {
    return doStep(`send config frame on ${box.environmentId}`, (state) => {
      const host = state.host(box);
      const socket = resolveSocket(state, box);
      if ("defect" in action) {
        socket.sendJson({ _tag: "Defect", defect: encodeDefect(new Error(action.defect)) });
        return;
      }
      const req = socket.sentRequests(WS_METHODS.subscribeServerConfig)[requestIndex]!;
      if ("chunks" in action) {
        socket.sendChunk(
          req.id,
          action.chunks.map((ev) => encodeServerConfigStreamEvent(ev)),
        );
      } else if ("rawChunks" in action) {
        const raw =
          typeof action.rawChunks === "function"
            ? action.rawChunks(host.serverConfig)
            : action.rawChunks;
        socket.sendChunk(req.id, raw);
      } else if ("authError" in action) {
        socket.sendExitFailure(req.id, authErrorExit(action.authError));
      } else if (action.exit === "interrupt") {
        socket.sendExitInterrupt(req.id);
      } else {
        socket.sendExitSuccess(req.id, null);
      }
    });
  },

  awaitConfigInterrupted(box: HostRef, index = 0): StoryStep {
    return doStep(`await config stream #${index} interrupted on ${box.environmentId}`, (state) => {
      const sub = getBox(state, box).configRecorder?.all[index];
      if (sub === undefined) {
        throw new Error(`No recorded config subscription #${index} on '${box.environmentId}'`);
      }
      return Deferred.await(sub.interrupted);
    });
  },

  startConfigSub(
    box: HostRef,
    options: {
      readonly count?: number;
      readonly until?: (event: ServerConfigStreamEventType) => boolean;
      readonly subscribeOptions?: SubscribeServerConfigOptions;
    },
  ): StoryStep {
    return doStep(`start collecting config events on ${box.environmentId}`, (state) =>
      Effect.gen(function* () {
        const session = yield* resolveSession(state, box);
        const subscribed = yield* Deferred.make<void>();
        const base = session
          .subscribeServerConfig(options.subscribeOptions ?? {})
          .pipe(Stream.tap(() => Deferred.succeed(subscribed, undefined)));
        const bounded =
          options.count !== undefined
            ? base.pipe(Stream.take(options.count))
            : options.until !== undefined
              ? base.pipe(Stream.takeUntil(options.until))
              : base;
        getBox(state, box).configCollectFiber = yield* bounded.pipe(
          Stream.runCollect,
          Effect.map((items) => Array.from(items)),
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* Deferred.await(subscribed);
      }),
    );
  },

  expectConfigSub(
    box: HostRef,
    label: string,
    check: (events: ReadonlyArray<ServerConfigStreamEventType>) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} config events: ${label}`, (state) => {
      const ctx = getBox(state, box);
      const fiber = ctx.configCollectFiber!;
      ctx.configCollectFiber = undefined;
      return Fiber.join(fiber).pipe(Effect.map(check));
    });
  },

  expectConfigReplay(
    box: HostRef,
    options: {
      readonly count: number;
      readonly subscribeOptions?: SubscribeServerConfigOptions;
    },
    label: string,
    check: (events: ReadonlyArray<ServerConfigStreamEventType>) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} config replay: ${label}`, (state) =>
      resolveSession(state, box).pipe(
        Effect.andThen((session) =>
          session
            .subscribeServerConfig(options.subscribeOptions ?? {})
            .pipe(Stream.take(options.count), Stream.runCollect),
        ),
        Effect.map((items) => check(Array.from(items))),
      ),
    );
  },

  openDurableConfig(
    box: HostRef,
    options: Parameters<typeof makeEnvironmentServerConfigState>[0],
  ): StoryStep {
    return doStep(`open durable server config state on ${box.environmentId}`, (state) =>
      state
        .registry()
        .run(
          box.environmentId,
          makeEnvironmentServerConfigState(options).pipe(Effect.provide(state.storage.makeLayer())),
        )
        .pipe(
          Effect.map((ref) => {
            getBox(state, box).durableConfigState = ref;
          }),
        ),
    );
  },

  expectDurableConfig(
    box: HostRef,
    label: string,
    predicate: (config: ServerConfigType) => boolean,
    check: (config: ServerConfigType) => void,
  ): StoryStep {
    return expectStep(`${box.environmentId} durable config: ${label}`, (state) => {
      const ref = getBox(state, box).durableConfigState;
      if (ref === undefined) {
        throw new Error(`Durable config state not opened for '${box.environmentId}'`);
      }
      return awaitRef(ref, (p) => Option.isSome(p) && predicate(p.value.config)).pipe(
        Effect.map((matched) => check(Option.getOrThrow(matched).config)),
      );
    });
  },
};
