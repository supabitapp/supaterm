import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { DEFAULT_IROH_RELAY_URLS } from "@supaterm/contracts/relay";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import {
  ServerConfig,
  ServerConfigStreamEvent,
  ServerProvider,
  type ServerConfig as ServerConfigType,
  type ServerConfigStreamEvent as ServerConfigStreamEventType,
} from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { UsageLimitSourceId } from "@supaterm/contracts/usageLimitSourceId";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Socket from "effect/socket/Socket";

import {
  awaitSocketRequest,
  FakeWebSocket,
  makeDefaultServerConfig,
} from "../../testkit/FakeHost.ts";
import {
  ConnectionTransientError,
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";
import { applyServerConfigProjection } from "../state/serverConfigProjection.ts";
import * as RpcSession from "./session.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: "wss://environment.example.test/ws?wsTicket=test",
  httpAuthorization: null,
  target: TARGET,
};

const SERVER_CONFIG = makeDefaultServerConfig({
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  platform: { os: "darwin", arch: "arm64" },
  serverVersion: "0.0.0-test",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
});

const encodeServerConfig = Schema.encodeSync(ServerConfig);
const encodeServerConfigStreamEvent = Schema.encodeSync(ServerConfigStreamEvent);

const ENCODED_SERVER_CONFIG = encodeServerConfig(SERVER_CONFIG);
const PROVIDER = Schema.decodeSync(ServerProvider)({
  instanceId: "codex",
  driver: "codex",
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-10T00:00:00.000Z",
  models: [{ slug: "gpt", name: "GPT", isCustom: false, capabilities: null }],
  slashCommands: [{ name: "compact" }],
});
const makeFactory = Effect.fn("TestRpcSessionFactory.make")(function* (
  options: RpcSession.RpcSessionOptions = {},
) {
  const connected = yield* Deferred.make<FakeWebSocket>();
  const sentChanges = yield* Queue.unbounded<void>();
  const layerConstructor = Layer.succeed(Socket.WebSocketConstructor, (url) => {
    const socket = new FakeWebSocket({
      url,
      sentChanges,
      onClientSend: () => {},
      onClientClose: () => {},
    });
    Deferred.doneUnsafe(connected, Effect.succeed(socket));
    return socket as unknown as globalThis.WebSocket;
  });
  const layer = RpcSession.layer(options).pipe(Layer.provide(layerConstructor));
  const factory = yield* RpcSession.RpcSessionFactory.pipe(Effect.provide(layer));
  return { factory, socketCreated: Deferred.await(connected) };
});

const completeInitialConfig = Effect.fn("TestRpcSessionFactory.completeInitialConfig")(function* (
  socket: FakeWebSocket,
  config: unknown = ENCODED_SERVER_CONFIG,
  payload: unknown = {},
) {
  const request = yield* awaitSocketRequest(socket);
  expect(request).toMatchObject({
    _tag: "Request",
    tag: WS_METHODS.subscribeServerConfig,
    payload,
  });
  socket.sendChunk(request.id, [{ version: 1, type: "snapshot", config }]);
});

const publishConfigEvents = Effect.fn("TestRpcSessionFactory.publishConfigEvents")(function* (
  socket: FakeWebSocket,
  events: ReadonlyArray<ServerConfigStreamEventType>,
) {
  const request = yield* awaitSocketRequest(socket);
  socket.sendChunk(
    request.id,
    events.map((event) => encodeServerConfigStreamEvent(event)),
  );
});

describe("RpcSessionFactory", () => {
  it.effect(
    "projects live relay changes and replays withdrawal on the shared config subscription",
    () =>
      Effect.gen(function* () {
        const { factory, socketCreated } = yield* makeFactory();
        const session = yield* factory.connect(PREPARED);
        const socket = yield* socketCreated;
        socket.open();
        const config = {
          ...SERVER_CONFIG,
          environment: {
            ...SERVER_CONFIG.environment,
            capabilities: { ...SERVER_CONFIG.environment.capabilities },
          },
        };
        yield* completeInitialConfig(socket, encodeServerConfig(config), {});
        yield* session.ready;
        const updates = yield* Queue.unbounded<ServerConfigType>();
        yield* session.configChanges.pipe(
          Stream.runForEach((value) => Queue.offer(updates, value)),
          Effect.forkChild,
        );
        expect(yield* Queue.take(updates)).toEqual(config);
        const advertisement = {
          relayEndpoint: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
          irohRelayUrls: DEFAULT_IROH_RELAY_URLS,
        };
        yield* publishConfigEvents(socket, [
          { version: 1, type: "relayAdvertisementUpdated", payload: advertisement },
        ]);
        expect((yield* Queue.take(updates)).environment).toMatchObject(advertisement);
        expect(yield* session.configChanges.pipe(Stream.runHead)).toMatchObject({
          _tag: "Some",
          value: { environment: advertisement },
        });
        yield* publishConfigEvents(socket, [
          { version: 1, type: "relayAdvertisementUpdated", payload: null },
        ]);
        const withdrawn = yield* Queue.take(updates);
        expect(withdrawn.environment).not.toHaveProperty("relayEndpoint");
        expect(withdrawn.environment).not.toHaveProperty("irohRelayUrls");
        expect(yield* session.subscribeServerConfig({}).pipe(Stream.runHead)).toMatchObject({
          _tag: "Some",
          value: { type: "snapshot", config: withdrawn },
        });
        expect(socket.sentRequests()).toHaveLength(1);
      }),
  );

  it.effect("awaits a reply from a request until the next inbound frame", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory();
      const session = yield* factory.connect(PREPARED);
      const readyFiber = yield* Effect.forkChild(session.ready);
      const socket = yield* socketCreated;
      socket.open();
      yield* completeInitialConfig(socket);
      yield* Fiber.join(readyFiber);
      expect(yield* session.awaitingReply).toBe(false);

      yield* Effect.forkChild(session.probe);
      yield* awaitSocketRequest(socket, 1);
      expect(yield* session.awaitingReply).toBe(true);

      socket.sendPong();
      expect(yield* session.awaitingReply).toBe(false);
    }),
  );

  it.effect("skips config events this build does not know without ending the subscription", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory();
      const session = yield* factory.connect(PREPARED);
      const ready = yield* Effect.forkChild(session.ready);
      const socket = yield* socketCreated;
      socket.open();
      yield* completeInitialConfig(socket);
      yield* Fiber.join(ready);
      const observed = yield* Queue.unbounded<ServerConfigStreamEventType>();
      yield* session.subscribeServerConfig({}).pipe(
        Stream.runForEach((event) => Queue.offer(observed, event)),
        Effect.forkChild,
      );
      expect((yield* Queue.take(observed)).type).toBe("snapshot");
      const marker: ServerConfigStreamEventType = {
        version: 1,
        type: "keybindingsUpdated",
        payload: { keybindings: [], issues: [] },
      };
      const request = yield* awaitSocketRequest(socket);
      socket.sendChunk(request.id, [
        { version: 1, type: "futureSourcesUpdated", payload: { sources: [] } },
        { version: 1, type: "workspaceIndexUpdated", payload: { files: 12 } },
        encodeServerConfigStreamEvent(marker),
      ]);
      expect(yield* Queue.take(observed)).toEqual(marker);
    }),
  );

  it.effect("recovers a slow subscriber after it misses theme deletion", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory({
        environmentThemes: true,
      });
      const session = yield* factory.connect(PREPARED);
      const readyFiber = yield* Effect.forkChild(session.ready);
      const socket = yield* socketCreated;
      socket.open();
      yield* completeInitialConfig(
        socket,
        encodeServerConfig({ ...SERVER_CONFIG, providers: [PROVIDER] }),
        { environmentThemes: true },
      );
      yield* Fiber.join(readyFiber);

      const slowSubscriberStarted = yield* Deferred.make<void>();
      const releaseSlowSubscriber = yield* Deferred.make<void>();
      let firstEvent = true;
      const slowSubscriber = yield* session.subscribeServerConfig({ environmentThemes: true }).pipe(
        Stream.mapEffect((event) => {
          if (!firstEvent) return Effect.succeed(event);
          firstEvent = false;
          return Deferred.succeed(slowSubscriberStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseSlowSubscriber)),
            Effect.as(event),
          );
        }),
        Stream.take(3),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(slowSubscriberStarted);

      const firstThemes = [
        {
          id: "nightfall",
          name: "Nightfall",
          appearance: "dark" as const,
          canvas: "#1a1b26",
          accent: "#7aa2f7",
        },
      ];
      const themeEvents: ServerConfigStreamEventType[] = [
        {
          version: 1,
          type: "environmentThemesUpdated",
          payload: { themes: firstThemes },
        },
        {
          version: 1,
          type: "environmentThemesUpdated",
          payload: {
            themes: [{ ...firstThemes[0]!, name: "Nightfall 2" }],
          },
        },
        {
          version: 1,
          type: "environmentThemesUpdated",
          payload: { themes: [] },
        },
      ];
      const settingsEvents = Array.from({ length: 65 }, (): ServerConfigStreamEventType => ({
        version: 1,
        type: "settingsUpdated",
        payload: { settings: DEFAULT_SERVER_SETTINGS },
      }));
      // A delta carries no lists; a subscriber that misses it must still get its result.
      const { models: _models, slashCommands: _commands, skills: _skills, ...status } = PROVIDER;
      const providerEvent: ServerConfigStreamEventType = {
        version: 1,
        type: "providerStatusDeltas",
        payload: {
          providers: [{ ...status, checkedAt: "2026-04-10T00:05:00.000Z", message: "Checked" }],
        },
      };
      const resolvedProviderEvent: ServerConfigStreamEventType = {
        version: 1,
        type: "providerStatuses",
        payload: {
          providers: [{ ...PROVIDER, checkedAt: "2026-04-10T00:05:00.000Z", message: "Checked" }],
        },
      };
      const allEvents = [providerEvent, ...themeEvents, ...settingsEvents];
      const observedByFastSubscriber = yield* Queue.unbounded<ServerConfigStreamEventType>();
      yield* session.subscribeServerConfig({ environmentThemes: true }).pipe(
        Stream.runForEach((event) => Queue.offer(observedByFastSubscriber, event)),
        Effect.forkChild,
      );
      expect((yield* Queue.take(observedByFastSubscriber)).type).toBe("snapshot");
      for (const event of allEvents) {
        yield* publishConfigEvents(socket, [event]);
        expect(yield* Queue.take(observedByFastSubscriber)).toEqual(
          event === providerEvent ? resolvedProviderEvent : event,
        );
      }
      yield* Deferred.succeed(releaseSlowSubscriber, undefined);

      const recovered = Array.from(yield* Fiber.join(slowSubscriber));
      expect(recovered.map((event) => event.type)).toEqual([
        "snapshot",
        "snapshot",
        "environmentThemesUpdated",
      ]);
      expect(recovered[1]).toMatchObject({
        config: {
          providers: [{ ...PROVIDER, checkedAt: "2026-04-10T00:05:00.000Z", message: "Checked" }],
        },
      });
      expect(recovered[2]).toMatchObject({ payload: { themes: [] } });

      let projection = applyServerConfigProjection(Option.none(), {
        version: 1,
        type: "snapshot",
        config: SERVER_CONFIG,
      });
      projection = applyServerConfigProjection(projection, themeEvents[0]!);
      for (const event of recovered.slice(1)) {
        projection = applyServerConfigProjection(projection, event);
      }
      expect(Option.getOrThrow(projection).config.environmentThemes).toEqual([]);
    }),
  );

  it.effect(
    "fails readiness with the disconnect when the socket closes before its first config",
    () =>
      Effect.gen(function* () {
        const { factory, socketCreated } = yield* makeFactory();
        const session = yield* factory.connect(PREPARED);
        const ready = yield* Effect.forkChild(Effect.flip(session.ready));
        const socket = yield* socketCreated;
        socket.open();
        yield* awaitSocketRequest(socket);
        socket.serverClose(1012, "service restart");

        for (const error of [yield* Fiber.join(ready), yield* Effect.flip(session.closed)]) {
          expect(error).toMatchObject({
            _tag: "ConnectionTransientError",
            reason: "transport",
            detail: "Test environment disconnected.",
          });
        }
      }).pipe(Effect.scoped),
  );

  it.effect("ends a stream at once when its socket closes", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory();
      const session = yield* factory.connect(PREPARED);
      const readyFiber = yield* Effect.forkChild(session.ready);
      const socket = yield* socketCreated;
      socket.open();
      yield* completeInitialConfig(socket);
      yield* Fiber.join(readyFiber);
      const ended = yield* Effect.forkChild(
        Effect.raceFirst(
          Effect.flip(session.closed),
          session.client[WS_METHODS.subscribeServerLifecycle]({}).pipe(
            Stream.runDrain,
            Effect.andThen(Effect.never),
          ),
        ),
      );
      yield* awaitSocketRequest(socket, 1);
      socket.serverClose(1006);
      yield* TestClock.adjust("999 millis");

      expect(ended.pollUnsafe()).toBeDefined();
      const lateProbe = yield* Effect.forkChild(session.probe);
      yield* TestClock.adjust("999 millis");
      expect(lateProbe.pollUnsafe()?._tag).toBe("Failure");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect("fails readiness when the websocket never opens", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory();

      const error = yield* Effect.scoped(
        Effect.gen(function* () {
          const session = yield* factory.connect(PREPARED);
          const readyFiber = yield* Effect.forkChild(Effect.flip(session.ready));
          yield* socketCreated;

          yield* TestClock.adjust("15 seconds");
          return yield* Fiber.join(readyFiber);
        }),
      );

      expect(error).toBeInstanceOf(ConnectionTransientError);
      expect(error).toMatchObject({
        reason: "transport",
        message: "Test environment could not establish a WebSocket connection.",
      });
      expect((yield* socketCreated).readyState).toBe(FakeWebSocket.CLOSED);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("requests checkStampDeltas and replays checkStampsUpdated into late snapshots", () =>
    Effect.gen(function* () {
      const { factory, socketCreated } = yield* makeFactory({
        providerStatusDeltas: true,
        usageLimitSources: true,
      });
      const session = yield* factory.connect(PREPARED);
      const readyFiber = yield* Effect.forkChild(session.ready);
      const socket = yield* socketCreated;
      socket.open();
      const initialProvider = {
        ...PROVIDER,
        usageLimits: {
          checkedAt: "2026-04-10T00:00:00.000Z",
          windows: [{ id: "session", kind: "session" as const, label: "Session", usedPercent: 10 }],
        },
      };
      const initialConfig = encodeServerConfig({
        ...SERVER_CONFIG,
        providers: [initialProvider],
      });
      yield* completeInitialConfig(socket, initialConfig, {
        providerStatusDeltas: true,
        usageLimitSources: true,
        workspaceSnapshotsOnDemand: true,
        discoveryDeltas: true,
        checkStampDeltas: true,
      });
      yield* Fiber.join(readyFiber);

      const id = UsageLimitSourceId.make("hub");
      const sourcesEvent: ServerConfigStreamEventType = {
        version: 1,
        type: "usageLimitSourcesUpdated",
        payload: {
          sources: [
            {
              id,
              kind: "cliproxy",
              label: "Hub",
              accounts: [],
              checkedAt: "2026-04-10T00:00:00.000Z",
            },
          ],
        },
      };
      const stampEvent: ServerConfigStreamEventType = {
        version: 1,
        type: "checkStampsUpdated",
        payload: {
          usageLimitSources: [{ id, checkedAt: "2026-04-10T00:05:00.000Z" }],
          providers: [
            {
              instanceId: PROVIDER.instanceId,
              checkedAt: "2026-04-10T00:05:00.000Z",
              usageLimitsCheckedAt: "2026-04-10T00:05:00.000Z",
            },
          ],
        },
      };

      const started = yield* Deferred.make<void>();
      const liveEvents = yield* session
        .subscribeServerConfig({
          providerStatusDeltas: true,
          usageLimitSources: true,
        })
        .pipe(
          Stream.tap(() => Deferred.succeed(started, undefined)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
      yield* Deferred.await(started);

      yield* publishConfigEvents(socket, [sourcesEvent, stampEvent]);
      const collected = Array.from(yield* Fiber.join(liveEvents));
      expect(collected[1]).toEqual(sourcesEvent);
      expect(collected[2]).toEqual(stampEvent);

      const replayed = Array.from(
        yield* session
          .subscribeServerConfig({
            providerStatusDeltas: true,
            usageLimitSources: true,
          })
          .pipe(Stream.take(2), Stream.runCollect),
      );
      expect(replayed[1]).toMatchObject({
        type: "usageLimitSourcesUpdated",
        payload: { sources: [{ id, checkedAt: "2026-04-10T00:05:00.000Z" }] },
      });
      expect(replayed[0]).toMatchObject({
        type: "snapshot",
        config: {
          providers: [
            {
              instanceId: "codex",
              checkedAt: "2026-04-10T00:05:00.000Z",
              usageLimits: { checkedAt: "2026-04-10T00:05:00.000Z" },
            },
          ],
        },
      });
    }),
  );

  it.effect(
    "preserves explicit false opt-outs for discoveryDeltas and checkStampDeltas and replays legacy events",
    () =>
      Effect.gen(function* () {
        const { factory, socketCreated } = yield* makeFactory();
        const session = yield* factory.connect(PREPARED);
        const readyFiber = yield* Effect.forkChild(session.ready);
        const socket = yield* socketCreated;
        socket.open();
        yield* completeInitialConfig(
          socket,
          encodeServerConfig({ ...SERVER_CONFIG, providers: [PROVIDER] }),
          {
            workspaceSnapshotsOnDemand: true,
            discoveryDeltas: true,
            checkStampDeltas: true,
          },
        );
        yield* Fiber.join(readyFiber);

        const optOuts = [
          {
            input: { discoveryDeltas: false },
            expected: {
              workspaceSnapshotsOnDemand: true,
              discoveryDeltas: false,
              checkStampDeltas: true,
            },
          },
          {
            input: { checkStampDeltas: false },
            expected: {
              workspaceSnapshotsOnDemand: true,
              discoveryDeltas: true,
              checkStampDeltas: false,
            },
          },
          {
            input: { discoveryDeltas: false, checkStampDeltas: false },
            expected: {
              workspaceSnapshotsOnDemand: true,
              discoveryDeltas: false,
              checkStampDeltas: false,
            },
          },
        ] as const;

        for (const [index, { input, expected }] of optOuts.entries()) {
          const subscriber = yield* session
            .subscribeServerConfig(input)
            .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
          const request = yield* awaitSocketRequest(socket, index + 1);
          expect(request).toMatchObject({
            _tag: "Request",
            tag: WS_METHODS.subscribeServerConfig,
            payload: expected,
          });
          socket.sendChunk(request.id, [
            { version: 1, type: "snapshot", config: ENCODED_SERVER_CONFIG },
          ]);
          expect(Array.from(yield* Fiber.join(subscriber))).toHaveLength(1);
        }

        // Legacy full snapshot and providerStatuses events still replay cleanly.
        const updatedProvider = { ...PROVIDER, checkedAt: "2026-04-10T00:05:00.000Z" };
        const legacySnapshot: ServerConfigStreamEventType = {
          version: 1,
          type: "snapshot",
          config: {
            ...SERVER_CONFIG,
            providers: [PROVIDER],
            availableEditors: ["zed"],
          },
        };
        const started = yield* Deferred.make<void>();
        const liveEvents = yield* session.subscribeServerConfig({}).pipe(
          Stream.tap(() => Deferred.succeed(started, undefined)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(started);

        yield* publishConfigEvents(socket, [
          legacySnapshot,
          { version: 1, type: "providerStatuses", payload: { providers: [updatedProvider] } },
        ]);
        expect(Array.from(yield* Fiber.join(liveEvents)).map((event) => event.type)).toEqual([
          "snapshot",
          "snapshot",
          "providerStatuses",
        ]);

        const replayed = Array.from(
          yield* session.subscribeServerConfig({}).pipe(Stream.take(1), Stream.runCollect),
        );
        expect(replayed[0]).toMatchObject({
          type: "snapshot",
          config: {
            availableEditors: ["zed"],
            providers: [{ instanceId: "codex", checkedAt: "2026-04-10T00:05:00.000Z" }],
          },
        });
      }),
  );

  it.effect(
    "recovers once on the same socket without delta flags when a provider or check-stamp delta misses its baseline",
    () =>
      Effect.gen(function* () {
        const { factory, socketCreated } = yield* makeFactory({
          providerStatusDeltas: true,
          modelCapabilityProfiles: true,
        });
        const session = yield* factory.connect(PREPARED);
        const readyFiber = yield* Effect.forkChild(session.ready);
        const socket = yield* socketCreated;
        socket.open();

        const firstRequest = yield* awaitSocketRequest(socket, 0);
        expect(firstRequest.tag).toBe(WS_METHODS.subscribeServerConfig);
        expect(firstRequest.payload).toMatchObject({
          providerStatusDeltas: true,
          modelCapabilityProfiles: true,
          checkStampDeltas: true,
        });
        socket.sendChunk(firstRequest.id, [
          {
            version: 1,
            type: "snapshot",
            config: encodeServerConfig({ ...SERVER_CONFIG, providers: [] }),
          },
        ]);
        yield* Fiber.join(readyFiber);

        const received: Array<ServerConfigStreamEventType> = [];
        const recovered =
          yield* Deferred.make<
            Extract<
              ServerConfigStreamEventType,
              { readonly type: "snapshot" }
            >["config"]["providers"]
          >();
        const subscriber = yield* session
          .subscribeServerConfig({
            providerStatusDeltas: true,
            modelCapabilityProfiles: true,
          })
          .pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                received.push(event);
              }).pipe(
                Effect.andThen(
                  event.type === "snapshot" && event.config.providers.length === 1
                    ? Deferred.succeed(recovered, event.config.providers).pipe(Effect.asVoid)
                    : Effect.void,
                ),
              ),
            ),
            Effect.forkChild,
          );

        // Send a checkStampsUpdated referencing a provider never present in the wire baseline.
        socket.sendChunk(firstRequest.id, [
          {
            version: 1,
            type: "checkStampsUpdated",
            payload: {
              providers: [
                {
                  instanceId: PROVIDER.instanceId,
                  checkedAt: "2026-04-10T00:05:00.000Z",
                },
              ],
            },
          },
        ]);

        while (socket.sentInterrupts(firstRequest.id) === 0) yield* Queue.take(socket.sentChanges);
        socket.sendExitSuccess(firstRequest.id);

        const replacementRequest = yield* awaitSocketRequest(socket, 1);
        expect(replacementRequest.tag).toBe(WS_METHODS.subscribeServerConfig);
        expect(replacementRequest.payload).toMatchObject({ modelCapabilityProfiles: true });
        expect(replacementRequest.payload).not.toHaveProperty("providerStatusDeltas");
        expect(replacementRequest.payload).not.toHaveProperty("checkStampDeltas");

        socket.sendChunk(replacementRequest.id, [
          {
            version: 1,
            type: "snapshot",
            config: encodeServerConfig({ ...SERVER_CONFIG, providers: [PROVIDER] }),
          },
        ]);
        const recoveredProviders = yield* Deferred.await(recovered);
        yield* Fiber.interrupt(subscriber);
        expect(recoveredProviders.map((provider) => provider.instanceId)).toEqual([
          PROVIDER.instanceId,
        ]);
        expect(received.map((event) => event.type)).toEqual(["snapshot", "snapshot"]);
      }),
  );
});
