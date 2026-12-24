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
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import {
  GUEST_HISTORY_ROUTE,
  GUEST_ROUTE_PREFIX,
  parseGuestLink,
} from "@supaterm/contracts/guestShare";
import { GuestStreamEvent } from "@supaterm/contracts/guestStream";
import {
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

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
import * as ServerHttp from "../http.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { openGuestIngress, openIngress } from "../iroh/IrohIngress.ts";
import * as RelayIngress from "../relay/RelayIngress.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GuestRelay from "./GuestRelay.ts";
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
    ProjectStore.layer.pipe(Layer.provide(layerDatabase)),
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
    Layer.provide(GuestRelay.layerTest),
    Layer.provide(ServerEnvironment.layer),
    Layer.provideMerge(ServerSettings.layerTest({ guestSharingEnabled: true })),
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
async function readFirstThreadSseEventJson(response: Response): Promise<string> {
  const body =
    response.headers.get("content-encoding") === "gzip"
      ? response.body?.pipeThrough(new DecompressionStream("gzip"))
      : response.body;
  const reader = body?.getReader();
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

it.live("sends guests compact SSE snapshots and history pages on the wire", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:guest-compact");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const guestShares = yield* GuestShareService.GuestShareService;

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

      const { url } = yield* guestShares.create({ threadId });
      const { token } = parseGuestLink(new URL(url).hash)!;

      const layerApp = GuestHttp.layerRoutes.pipe(
        Layer.provideMerge(Layer.succeed(GuestShareService.GuestShareService, guestShares)),
        Layer.provideMerge(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer, NodeCrypto.layerDigest),
        ),
        Layer.provide(ServerHttp.layerHttpCompression),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(layerApp, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const authorization = `Bearer ${token}`;

      const openStream = (headers: Record<string, string>) =>
        Effect.promise(() =>
          handler(
            new Request(`http://localhost${GUEST_ROUTE_PREFIX}/stream`, {
              headers: { authorization, ...headers },
            }),
          ),
        );
      const streamResponse = yield* openStream({});
      assert.strictEqual(streamResponse.status, 200);
      assert.strictEqual(streamResponse.headers.get("cache-control"), "no-store");
      assert.isNull(streamResponse.headers.get("content-encoding"));
      // Read from a stream that stays open: a compressed event must not wait for the next one.
      const gzipResponse = yield* openStream({ "accept-encoding": "gzip" });
      assert.strictEqual(gzipResponse.headers.get("content-encoding"), "gzip");
      yield* Effect.promise(() => readFirstThreadSseEventJson(gzipResponse));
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
      const historyCursor = decodedEvent.item.historyCursor ?? null;
      assert.isNotNull(historyCursor);

      const historyResponse = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost${GUEST_HISTORY_ROUTE}?cursor=${encodeURIComponent(historyCursor!)}`,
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
      const statusOf = (ingress: { readonly address: string; readonly secret?: string }) =>
        Effect.fnUntraced(function* (path: string) {
          return yield* Effect.promise(
            () =>
              new Promise<number>((resolve, reject) => {
                const [host, port] = ingress.address.split(":");
                const socket = NodeNet.connect(Number(port), host);
                const { secret } = ingress;
                const preamble =
                  secret === undefined
                    ? ""
                    : `${JSON.stringify({ secret, endpointId: "guest", via: "relay" })}\n`;
                socket.write(
                  `${preamble}GET ${path} HTTP/1.1\r\nHost: guest\r\nConnection: close\r\n\r\n`,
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
      // Straight to the port, as a LAN client or a local page would come: no answer at all.
      const { port } = server.address() as NodeNet.AddressInfo;
      assert.strictEqual(yield* statusOf({ address: `127.0.0.1:${port}` })(stream), 404);
      assert.strictEqual(yield* statusOf(devices)("/api/owner"), 200);
    }),
  ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
