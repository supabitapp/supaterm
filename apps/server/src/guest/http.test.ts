// oxlint-disable effecttsgo/node-builtin-import -- drives raw sockets through the tunnel listeners, as the helper does.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  GUEST_HISTORY_ROUTE,
  GUEST_ROUTE_PREFIX,
  GuestStreamEvent,
  MessageId,
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2TurnItem,
  parseGuestLink,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpClient, HttpRouter, HttpServerResponse } from "effect/http";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandOutputHub from "../orchestration-v2/CommandOutputHub.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { openGuestIngress, openIngress } from "../iroh/IrohIngress.ts";
import * as RelayIngress from "../relay/RelayIngress.ts";
import * as ServerHttp from "../http.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GuestAddress from "./GuestAddress.ts";
import * as GuestRelay from "./GuestRelay.ts";
import * as GuestVoice from "./GuestVoice.ts";
import * as GuestShareService from "./GuestShareService.ts";
import * as GuestHttp from "./http.ts";

const decodeGuestStreamEvent = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.toCodecJson(GuestStreamEvent)),
);
const decodeHistoryPage = Schema.decodeUnknownSync(
  Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
);

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for guest HTTP wire tests"),
} satisfies ProviderAdapter.ProviderAdapter["Service"];

const makeLayerGuest = () => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-guest-http-" });
  const layerOrchestration = Layer.mergeAll(
    layerDatabase,
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
    EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "guest-http" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: layerDatabase, runEffectWorker: false },
    ),
  );
  return GuestShareService.layer.pipe(
    Layer.provideMerge(CommandOutputHub.layer.pipe(Layer.provideMerge(layerOrchestration))),
    Layer.provide(ProviderRegistry.layerEmpty),
    Layer.provideMerge(ServerSettings.layerTest({ guestSharingEnabled: true })),
    Layer.provideMerge(GuestAddress.layerTest(Effect.succeed("env.supaterm.test"))),
    Layer.provide(GuestRelay.layerTest(Effect.succeed(null))),
    Layer.provide(GuestVoice.layerTest(null)),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(DocumentText.layer),
    Layer.provideMerge(layerConfig),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

const decodeGuestSseDiscriminator = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.optional(Schema.String),
    }),
  ),
);
const decodeRawGuestSnapshotEvent = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      item: Schema.Struct({
        ids: Schema.optional(Schema.Array(Schema.String)),
      }),
    }),
  ),
);

async function readFirstThreadSseEventJson(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  assert.isDefined(reader);
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader!.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const json = line.slice("data: ".length);
        const parsed = decodeGuestSseDiscriminator(json);
        if (parsed.type === "thread") return json;
      }
      if (done) break;
    }
  } finally {
    await reader!.cancel();
  }
  return assert.fail("Expected a thread SSE event.");
}

it.live("negotiates compact guest SSE snapshots and history pages on the wire", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:guest-compact");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const realGuestShares = yield* GuestShareService.GuestShareService;

      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:guest-compact"),
        threadId,
        projectId: ProjectId.make("project:guest-compact"),
        title: "Compact guest wire check",
        modelSelection: { instanceId, model: "gpt-5.1-codex" },
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("message:guest-compact"),
        threadId,
        messageId: MessageId.make("msg:guest-seed"),
        text: "Seed run",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      const runId = (yield* orchestrator.getThreadSnapshotWindow(threadId, { rowLimit: 10 }))
        .projection.runs[0]!.id;
      const now = yield* DateTime.now;
      const olderItemId = TurnItemId.make("item:guest-old");
      const latestItemId = TurnItemId.make("item:guest-latest");
      const turnItem = (id: TurnItemId, ordinal: number, payload: object) => ({
        id: EventId.make(`event:${id}`),
        type: "turn-item.updated" as const,
        threadId,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: instanceId,
        occurredAt: now,
        payload: {
          id,
          threadId,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal,
          title: null,
          status: "completed" as const,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          messageId: MessageId.make(id),
          ...payload,
        } as OrchestrationV2TurnItem,
      });
      yield* eventSink.write({
        events: [
          turnItem(olderItemId, 1, {
            type: "assistant_message",
            text: "Older guest history check",
            streaming: false,
          }),
          ...Array.from({ length: 24 }, (_, index) =>
            turnItem(TurnItemId.make(`item:guest-ask-${index}`), index + 2, {
              type: "user_message",
              text: `Ask ${index}`,
              createdBy: "user",
              creationSource: "web",
              inputIntent: "turn_start",
              attachments: [],
            }),
          ),
          turnItem(latestItemId, 26, {
            type: "assistant_message",
            text: "Compact guest wire check",
            streaming: false,
          }),
        ],
      });

      const { url } = yield* realGuestShares.create({ threadId, via: "tailscale" });
      const { token } = parseGuestLink(new URL(url).hash)!;

      const seenStreamOptions: Array<
        Parameters<GuestShareService.GuestShareService["Service"]["stream"]>[1]
      > = [];
      const layerApp = GuestHttp.layerRoutes.pipe(
        Layer.provideMerge(
          Layer.succeed(
            GuestShareService.GuestShareService,
            GuestShareService.GuestShareService.of({
              ...realGuestShares,
              stream: (session, options) => {
                seenStreamOptions.push(options);
                return realGuestShares.stream(session, options);
              },
            }),
          ),
        ),
        Layer.provideMerge(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer, NodeCrypto.layerDigest),
        ),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(layerApp, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const authorization = `Bearer ${token}`;

      // Default requests without opt-in flags stay uncompacted for older guest pages.
      const defaultStreamResponse = yield* Effect.promise(() =>
        handler(
          new Request(`http://localhost${GUEST_ROUTE_PREFIX}/stream`, {
            headers: { authorization },
          }),
        ),
      );
      assert.strictEqual(defaultStreamResponse.status, 200);
      assert.strictEqual(
        defaultStreamResponse.headers.get("cache-control"),
        "no-store, no-transform",
      );
      const defaultRawEventJson = yield* Effect.promise(() =>
        readFirstThreadSseEventJson(defaultStreamResponse),
      );
      const defaultRawEvent = decodeRawGuestSnapshotEvent(defaultRawEventJson);
      assert.isUndefined(defaultRawEvent.item.ids);
      const defaultDecodedEvent = decodeGuestStreamEvent(defaultRawEventJson);
      if (defaultDecodedEvent.type !== "thread" || defaultDecodedEvent.item.kind !== "snapshot") {
        return assert.fail("Expected a thread snapshot event.");
      }
      assert.isUndefined(defaultDecodedEvent.item.turnItemsOmitLocalVisible);
      assert.isAbove(defaultDecodedEvent.item.projection.turnItems.length, 0);
      const historyCursor = defaultDecodedEvent.item.historyCursor ?? null;
      assert.isNotNull(historyCursor);

      const streamResponse = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost${GUEST_ROUTE_PREFIX}/stream?compactTurnItems=1&dedupeBodies=1&compactIds=1&textDeltas=1&compactItemBodies=1&pruneOffWindowMessages=1`,
            {
              headers: { authorization },
            },
          ),
        ),
      );
      assert.strictEqual(streamResponse.status, 200);
      assert.strictEqual(streamResponse.headers.get("cache-control"), "no-store, no-transform");
      const rawEventJson = yield* Effect.promise(() => readFirstThreadSseEventJson(streamResponse));
      const rawEvent = JSON.parse(rawEventJson) as {
        readonly item: { readonly ids?: ReadonlyArray<string> };
      };
      assert.isArray(rawEvent.item.ids);
      const decodedEvent = decodeGuestStreamEvent(rawEventJson);
      if (decodedEvent.type !== "thread" || decodedEvent.item.kind !== "snapshot") {
        return assert.fail("Expected a thread snapshot event.");
      }
      assert.strictEqual(decodedEvent.item.turnItemsOmitLocalVisible, true);
      // The fork keeps each run's workspace preparation item, which no timeline row shows.
      assert.deepStrictEqual(
        decodedEvent.item.projection.turnItems.map((item) => item.type),
        ["command_execution"],
      );
      assert.isTrue(
        decodedEvent.item.projection.visibleTurnItems.some((row) => row.item.id === latestItemId),
      );
      assert.deepStrictEqual(seenStreamOptions, [
        {
          compactTurnItems: false,
          dedupeBodies: false,
          compactIds: false,
          textDeltas: false,
          compactItemBodies: false,
          pruneOffWindowMessages: false,
        },
        {
          compactTurnItems: true,
          dedupeBodies: true,
          compactIds: true,
          textDeltas: true,
          compactItemBodies: true,
          pruneOffWindowMessages: true,
        },
      ]);

      const defaultHistoryResponse = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost${GUEST_HISTORY_ROUTE}?cursor=${encodeURIComponent(historyCursor!)}`,
            { headers: { authorization } },
          ),
        ),
      );
      assert.strictEqual(defaultHistoryResponse.status, 200);
      const defaultRawHistory = (yield* Effect.promise(() => defaultHistoryResponse.json())) as {
        readonly ids?: ReadonlyArray<string>;
      };
      assert.isUndefined(defaultRawHistory.ids);

      const historyResponse = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost${GUEST_HISTORY_ROUTE}?cursor=${encodeURIComponent(historyCursor!)}&compactIds=1&compactItemBodies=1`,
            { headers: { authorization } },
          ),
        ),
      );
      assert.strictEqual(historyResponse.status, 200);
      const rawHistory = (yield* Effect.promise(() => historyResponse.json())) as {
        readonly ids?: ReadonlyArray<string>;
      };
      assert.isArray(rawHistory.ids);
      const decodedHistory = decodeHistoryPage(rawHistory);
      assert.isTrue(decodedHistory.items.some((row) => row.item.id === olderItemId));
    }),
  ).pipe(Effect.provide(makeLayerGuest())),
);

it.live("answers guests only through a way in for guests, on the guest routes alone", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const services = yield* Layer.build(
        HttpRouter.serve(
          Layer.mergeAll(
            GuestHttp.layer,
            ServerHttp.layerBrowserApiCors,
            RelayIngress.layerPathGuard,
            HttpRouter.add("GET", "/api/owner", HttpServerResponse.text("owner")),
          ),
          { disableListenLog: true, disableLogger: true },
        ).pipe(Layer.provide(makeLayerGuest()), Layer.provideMerge(NodeHttpServer.layerTest)),
      );
      const client = Context.get(services, HttpClient.HttpClient);
      const stream = `${GUEST_ROUTE_PREFIX}/stream`;

      // Straight to the port, as a LAN client or a local page would come: no answer at all.
      assert.strictEqual((yield* client.get(stream)).status, 404);
      // Through the HTTPS front, the route itself answers.
      const reached = yield* client.get(stream, { headers: { "x-forwarded-proto": "https" } });
      assert.strictEqual(reached.status, 403);
      assert.include(yield* reached.text, "invalid");
      assert.isUndefined(reached.headers["access-control-allow-origin"]);
    }),
  ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.live("keeps guests' tunnels and paired devices' tunnels to their own routes", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const server = NodeHttp.createServer();
      const layerApp = HttpRouter.serve(
        Layer.mergeAll(
          GuestHttp.layer,
          RelayIngress.layerPathGuard,
          HttpRouter.add("GET", "/api/owner", HttpServerResponse.text("owner")),
        ),
        { disableListenLog: true, disableLogger: true },
      ).pipe(
        Layer.provide(makeLayerGuest()),
        Layer.provide(NodeHttpServer.layer(() => server, { port: 0, host: "127.0.0.1" })),
      );
      yield* Layer.build(layerApp);
      const guests = yield* openGuestIngress(server);
      const devices = yield* openIngress(server);
      const statusOf = (ingress: { readonly address: string; readonly secret: string }) =>
        Effect.fnUntraced(function* (path: string) {
          return yield* Effect.promise(
            () =>
              new Promise<number>((resolve, reject) => {
                const [host, port] = ingress.address.split(":");
                const socket = NodeNet.connect(Number(port), host);
                const preamble = { secret: ingress.secret, endpointId: "guest", via: "relay" };
                socket.write(
                  `${JSON.stringify(preamble)}\nGET ${path} HTTP/1.1\r\nHost: guest\r\nConnection: close\r\n\r\n`,
                );
                socket.once("data", (head) => {
                  resolve(Number(head.toString().split(" ")[1]));
                  socket.destroy();
                });
                socket.once("error", reject);
              }),
          );
        });
      const stream = `${GUEST_ROUTE_PREFIX}/stream`;
      // 403 is the guest route refusing a request without a token; 404 is no way in.
      assert.strictEqual(yield* statusOf(guests)(stream), 403);
      assert.strictEqual(yield* statusOf(guests)("/api/owner"), 404);
      assert.strictEqual(yield* statusOf(guests)("/ws"), 404);
      assert.strictEqual(yield* statusOf(devices)(stream), 404);
      assert.strictEqual(yield* statusOf(devices)("/api/owner"), 200);
    }),
  ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
