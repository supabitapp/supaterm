import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  CommandId,
  EventId,
  GuestMessageId,
  GuestShareId,
  DEFAULT_IROH_RELAY_URLS,
  GUEST_SHARE_TTL_MS,
  type GuestStreamEvent,
  MessageId,
  NodeId,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2TurnItem,
  parseGuestLink,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type ManagedPolicySummary,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import {
  createAttachmentId,
  resolveAttachmentPath,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as CommandOutputHub from "../orchestration-v2/CommandOutputHub.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { GuestDispatch } from "../orchestration-v2/GuestDispatch.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ResourceCleanupService from "../orchestration-v2/ResourceCleanupService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GuestAddress from "./GuestAddress.ts";
import { GuestCaller } from "./guestFront.ts";
import * as GuestRelay from "./GuestRelay.ts";
import * as GuestVoice from "./GuestVoice.ts";
import * as GuestShareService from "./GuestShareService.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for guest shares"),
} satisfies ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerOrchestration = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "guest-share-service" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const layerProviders = ProviderRegistry.layerEmpty;
const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-guest-share-" });
// The real cleanup also closes terminals, previews and devices; these tests only need the files gone.
const layerCleanup = Layer.effect(
  ResourceCleanupService.ResourceCleanupService,
  Effect.gen(function* () {
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    return {
      cleanupScheduledTasks: () => Effect.void,
      cleanupTerminals: () => Effect.void,
      cleanupPreviews: () => Effect.void,
      cleanupDevices: () => Effect.void,
      cleanupAttachments: (attachmentIds) =>
        Effect.forEach(
          attachmentIds,
          (attachmentId) => {
            const path = resolveAttachmentPathById({ attachmentsDir, attachmentId });
            return path === null ? Effect.void : fileSystem.remove(path).pipe(Effect.orDie);
          },
          { discard: true },
        ),
    };
  }),
).pipe(
  Layer.provide(layerConfig),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const RELAY: GuestRelay.GuestRelayReach = {
  endpointId: "ab".repeat(32),
  relayUrls: DEFAULT_IROH_RELAY_URLS,
};
const tokenOf = (url: string) => parseGuestLink(new URL(url).hash)!.token;
const makeLayerTest = (
  getHostname: Effect.Effect<string | null> = Effect.succeed("env.supaterm.test"),
  managedPolicy?: ManagedPolicySummary,
  relay: Effect.Effect<GuestRelay.GuestRelayReach | null> = Effect.succeed(RELAY),
) =>
  GuestShareService.layer.pipe(
    Layer.provideMerge(
      CommandOutputHub.layer.pipe(
        Layer.provideMerge(layerOrchestration.pipe(Layer.provide(layerCleanup))),
      ),
    ),
    Layer.provide(layerProviders),
    Layer.provideMerge(ServerSettings.layerTest({ guestSharingEnabled: true }, managedPolicy)),
    Layer.provide(GuestAddress.layerTest(getHostname)),
    Layer.provide(GuestRelay.layerTest(relay)),
    Layer.provide(GuestVoice.layerTest("add a test")),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(DocumentText.layer),
    Layer.provideMerge(layerConfig),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
const layerTest = makeLayerTest();

const threadId = ThreadId.make("thread:guest-share-service");

const shareThreadFor = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${threadId}`),
    threadId,
    projectId: ProjectId.make("project:guest-share-service"),
    title: "Review me",
    modelSelection: { instanceId, model: "gpt-5.1-codex" },
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  const guestShares = yield* GuestShareService.GuestShareService;
  const { url } = yield* guestShares.create({ threadId, via: "tailscale" });
  assert.isTrue(url.startsWith("https://env.supaterm.test/guest#"));
  return { orchestrator, guestShares, session: tokenOf(url) };
});
const shareThread = shareThreadFor(threadId);

it.effect("lets everyone with the link in until the owner stops sharing", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session } = yield* shareThread;
    const [first, second] = [
      yield* guestShares.stream(session),
      yield* guestShares.stream(session),
    ];
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-guest-share"),
      threadId,
    });
    for (const events of [first, second]) {
      const received = Array.from(yield* Stream.runCollect(events));
      assert.deepEqual(
        received.map((event) => (event.type === "thread" ? event.item.kind : event.type)),
        ["view", "snapshot", "ended"],
      );
    }
    assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.stream(session))));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("streams the owner's thread events after the share and a snapshot", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session } = yield* shareThread;
    const events = yield* guestShares.stream(session);
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("owner-message"),
      threadId,
      messageId: MessageId.make("message:owner"),
      text: "Fix the login bug",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-after-message"),
      threadId,
    });
    const received = Array.from(yield* Stream.runCollect(events));
    assert.equal(received.at(-1)?.type, "ended");
    const turnItems = received.flatMap((event) =>
      event.type === "thread" &&
      event.item.kind === "event" &&
      event.item.event.type === "turn-item.updated"
        ? [event.item.event.payload]
        : [],
    );
    assert.deepEqual(
      turnItems.flatMap((item) => (item.type === "user_message" ? [item.text] : [])),
      ["Fix the login bug"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("starts a stream with the runs and items already in the thread", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session } = yield* shareThread;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("owner-message-before"),
      threadId,
      messageId: MessageId.make("message:before"),
      text: "Fix the login bug",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const [view, snapshot] = Array.from(
      yield* Stream.runCollect(Stream.take(yield* guestShares.stream(session), 2)),
    );
    assert.equal(view?.type, "view");
    if (snapshot?.type !== "thread" || snapshot.item.kind !== "snapshot") {
      return assert.fail("Expected the thread snapshot second.");
    }
    assert.equal(snapshot.item.projection.runs.length, 1);
    assert.include(
      snapshot.item.projection.visibleTurnItems.map((row) => row.item.type),
      "user_message",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives the live link back until its settings change, and takes only a signed token", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    assert.match(session, /^[\w-]{22}\.[\w-]{22}$/);
    const again = yield* guestShares.create({ threadId, via: "tailscale" });
    assert.equal(tokenOf(again.url), session);

    const [shareId, signature] = session.split(".");
    const tampered = `${shareId}.${signature!.startsWith("A") ? "B" : "A"}${signature!.slice(1)}`;
    assert.equal((yield* Effect.flip(guestShares.stream(tampered))).reason, "invalid");

    const { url } = yield* guestShares.create({ threadId, access: "send", via: "tailscale" });
    assert.equal((yield* Effect.flip(guestShares.stream(session))).reason, "inactive");
    yield* guestShares.checkSender(tokenOf(url));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("opens a relay link only through the relay, and only while the relay is on", () =>
  Effect.gen(function* () {
    const relay = yield* Ref.make<GuestRelay.GuestRelayReach | null>(RELAY);
    yield* Effect.gen(function* () {
      const { guestShares } = yield* shareThread;
      const { url } = yield* guestShares.create({ threadId });
      assert.isTrue(url.startsWith("https://share.supaterm.com/guest#"));
      const link = parseGuestLink(new URL(url).hash)!;
      assert.deepEqual(link.relay, { endpointId: RELAY.endpointId, relayUrls: [] });
      const from = (host: string) =>
        Effect.exit(guestShares.stream(link.token)).pipe(
          Effect.provideService(GuestCaller, { host, id: "guest" }),
          Effect.map(Exit.isSuccess),
        );
      assert.isTrue(yield* from("share.supaterm.com"));
      assert.isFalse(yield* from("env.supaterm.test"));
      yield* Ref.set(relay, null);
      assert.isFalse(yield* from("share.supaterm.com"));
      assert.equal((yield* Effect.flip(guestShares.create({ threadId }))).reason, "relay_off");
    }).pipe(Effect.provide(makeLayerTest(undefined, undefined, Ref.get(relay))));
  }),
);

it.effect("closes an open guest stream when Supaterm Connect stops serving the link's host", () =>
  Effect.gen(function* () {
    const hostname = yield* Ref.make<string | null>("env.supaterm.test");
    yield* Effect.gen(function* () {
      const { guestShares, session } = yield* shareThread;
      const collecting = yield* Stream.runCollect(yield* guestShares.stream(session)).pipe(
        Effect.forkChild,
      );
      yield* Ref.set(hostname, null);
      yield* TestClock.adjust("30 seconds");
      // No `ended`: the browser reconnects, and the host check refuses it while Connect is gone.
      const received = Array.from(yield* Fiber.join(collecting));
      assert.deepEqual(
        received.map((event) => (event.type === "thread" ? event.item.kind : event.type)),
        ["view", "snapshot"],
      );
      assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.stream(session))));
      yield* Ref.set(hostname, "env.supaterm.test");
      assert.isTrue(Exit.isSuccess(yield* Effect.exit(guestShares.stream(session))));
    }).pipe(Effect.provide(makeLayerTest(Ref.get(hostname))));
  }),
);

it.effect(
  "encodes live streaming updates as fused text-delta frames when textDeltas is enabled",
  () =>
    Effect.gen(function* () {
      const { orchestrator, guestShares, session } = yield* shareThread;
      const eventSink = yield* EventSink.EventSinkV2;
      const runId = yield* ownerRun;
      const now = yield* DateTime.now;
      const messageId = MessageId.make("msg:delta");
      const itemId = TurnItemId.make("item:delta");

      const collecting = yield* Stream.runCollect(
        yield* guestShares.stream(session, {
          compactTurnItems: true,
          dedupeBodies: true,
          compactIds: true,
          textDeltas: true,
          compactItemBodies: true,
          pruneOffWindowMessages: true,
        }),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;

      const writeChunk = (index: number, text: string, streaming: boolean) =>
        eventSink.write({
          events: [
            {
              id: EventId.make(`evt:delta-msg-${index}`),
              type: "message.updated",
              threadId,
              driver: ProviderDriverKind.make("codex"),
              providerInstanceId: instanceId,
              occurredAt: now,
              payload: {
                id: messageId,
                threadId,
                runId,
                nodeId: null,
                role: "assistant",
                createdBy: "user",
                creationSource: "web",
                text,
                attachments: [],
                streaming,
                createdAt: now,
                updatedAt: now,
              },
            },
            {
              id: EventId.make(`evt:delta-item-${index}`),
              type: "turn-item.updated",
              threadId,
              driver: ProviderDriverKind.make("codex"),
              providerInstanceId: instanceId,
              occurredAt: now,
              payload: {
                id: itemId,
                threadId,
                runId,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 10,
                type: "assistant_message",
                messageId,
                text,
                streaming,
                status: streaming ? "running" : "completed",
                title: null,
                startedAt: now,
                completedAt: streaming ? null : now,
                updatedAt: now,
              },
            },
          ],
        });

      yield* writeChunk(1, "Hello ", true);
      yield* TestClock.adjust("60 millis");
      yield* writeChunk(2, "Hello world!", false);
      yield* TestClock.adjust("60 millis");
      yield* orchestrator.dispatch({
        type: "thread.guest-share.close",
        commandId: CommandId.make("close:delta"),
        threadId,
      });

      const received = Array.from(yield* Fiber.join(collecting));
      const deltas = received.flatMap((event) =>
        event.type === "thread" && event.item.kind === "text-delta" ? [event.item] : [],
      );
      assert.equal(deltas.length, 1);
      const delta = deltas[0]!;
      if (delta.target !== "message") {
        return assert.fail(`Expected a message text-delta, got ${delta.target}`);
      }
      assert.equal(delta.offset, 6);
      assert.equal(delta.chunk, "world!");
      assert.equal(delta.done, true);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("refuses new links and every guest request while the beta is off", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    const collecting = yield* Stream.runCollect(yield* guestShares.stream(session)).pipe(
      Effect.forkChild,
    );
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ guestSharingEnabled: false });
    // An open stream closes at the next access check.
    yield* TestClock.adjust("30 seconds");
    yield* Fiber.join(collecting);
    assert.equal((yield* Effect.flip(guestShares.create({ threadId }))).reason, "disabled");
    assert.equal((yield* Effect.flip(guestShares.stream(session))).reason, "inactive");
    // Turning it back on lets the same link work again.
    yield* settings.updateSettings({ guestSharingEnabled: true });
    assert.isTrue(Exit.isSuccess(yield* Effect.exit(guestShares.stream(session))));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("ends an open guest stream when the link expires", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    const collecting = yield* Stream.runCollect(yield* guestShares.stream(session)).pipe(
      Effect.forkChild,
    );
    yield* TestClock.adjust("25 hours");
    const received = Array.from(yield* Fiber.join(collecting));
    assert.equal(received.at(-1)?.type, "ended");
  }).pipe(Effect.provide(layerTest)),
);

const ownerRun = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("owner-message-for-command"),
    threadId,
    messageId: MessageId.make("message:command"),
    text: "Build it",
    attachments: [],
    dispatchMode: { type: "defer_start" },
    createdBy: "user",
    creationSource: "web",
  });
  const { runs } = (yield* orchestrator.getThreadSnapshotWindow(threadId, { rowLimit: 10 }))
    .projection;
  return runs[0]!.id;
});

const writeItem = (
  id: string,
  fields:
    | Pick<
        Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
        "type" | "status" | "input" | "output"
      >
    | Pick<
        Extract<OrchestrationV2TurnItem, { type: "file_change" }>,
        "type" | "status" | "fileName" | "diffStr" | "oldStr" | "newStr"
      >
    | Pick<
        Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
        "type" | "status" | "toolName" | "input" | "output"
      >,
) =>
  Effect.gen(function* () {
    const runId = yield* ownerRun;
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    yield* eventSink.write({
      events: [
        {
          id: EventId.make(`event:${id}`),
          type: "turn-item.updated",
          threadId,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(id),
            threadId,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            title: null,
            startedAt: now,
            completedAt: fields.status === "running" ? null : now,
            updatedAt: now,
            ...fields,
          },
        },
      ],
    });
    return TurnItemId.make(id);
  });

it.effect("gives the guest a command's detail and output, but no file diffs", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    const command = yield* writeItem("item:command", {
      type: "command_execution",
      status: "completed",
      input: "ls /work/src",
      output: "/work/src/auth.ts\n",
    });

    const detail = (yield* guestShares.item(session, command)).item;
    assert.deepInclude(detail, { input: "ls /work/src", output: "/work/src/auth.ts\n" });
    const edit = yield* writeItem("item:edit", {
      type: "file_change",
      status: "completed",
      fileName: "src/auth.ts",
      diffStr: "-const token = 1;\n+const token = 2;\n",
    });
    const write = yield* writeItem("item:write", {
      type: "file_change",
      status: "completed",
      fileName: "src/config.ts",
      oldStr: "",
      newStr: "export const key = 1;\n",
    });
    for (const [id, fileName] of [
      [edit, "src/auth.ts"],
      [write, "src/config.ts"],
    ] as const) {
      const change = (yield* guestShares.item(session, id)).item;
      assert.deepInclude(change, { type: "file_change", fileName });
      assert.doesNotHaveAnyKeys(change, ["diffStr", "oldStr", "newStr"]);
    }
    const frames = Array.from(
      yield* Stream.runCollect(yield* guestShares.commandOutput(session, command)),
    );
    assert.deepEqual(frames, [
      { kind: "replace", text: "/work/src/auth.ts\n", truncated: false, running: false },
    ]);
    // Only with the link's token, and only for an item of this thread.
    const refused: ReadonlyArray<Effect.Effect<unknown, GuestShareService.GuestShareAccessError>> =
      [
        guestShares.item("", command),
        guestShares.commandOutput("", command),
        guestShares.item(session, "item:elsewhere"),
      ];
    for (const request of refused) {
      assert.isTrue(Exit.isFailure(yield* Effect.exit(request)));
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives the guest a failed edit without the text it tried to write", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session } = yield* shareThread;
    const failedEdit = (id: string) =>
      writeItem(id, {
        type: "file_change",
        status: "failed",
        fileName: "src/auth.ts",
        diffStr: "-const token = 1;\n+const token = 2;\n",
      });
    const before = yield* failedEdit("item:failed-before");

    const events = yield* guestShares.stream(session);
    const during = yield* failedEdit("item:failed-during");
    const detail = (yield* guestShares.item(session, before)).item;
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-after-failed-edit"),
      threadId,
    });
    const received = Array.from(yield* Stream.runCollect(events));
    const changes = received.flatMap((event) => {
      if (event.type !== "thread") return [];
      if (event.item.kind === "snapshot") {
        return [
          ...event.item.projection.turnItems,
          ...event.item.projection.visibleTurnItems.map((row) => row.item),
        ];
      }
      return event.item.kind === "event" && event.item.event.type === "turn-item.updated"
        ? [event.item.event.payload]
        : [];
    });
    const failed = changes.filter((item) => item.type === "file_change");
    assert.includeMembers(
      failed.map((item) => item.id),
      [before, during],
    );
    for (const change of [...failed, detail]) {
      assert.deepInclude(change, { status: "failed", fileName: "src/auth.ts" });
      assert.doesNotHaveAnyKeys(change, ["diffStr", "oldStr", "newStr"]);
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("pages the guest back through turns older than the stream's snapshot", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    const runId = yield* ownerRun;
    const fileSystem = yield* FileSystem.FileSystem;
    const directory = yield* fileSystem.makeTempDirectoryScoped();
    const shot = `${directory}/old.png`;
    yield* fileSystem.writeFile(shot, PNG);
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const base = { threadId, runId, nodeId: null, providerThreadId: null, providerTurnId: null };
    const turnItem = (id: string, ordinal: number, payload: object) => ({
      id: EventId.make(`event:${id}`),
      type: "turn-item.updated" as const,
      threadId,
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: instanceId,
      occurredAt: now,
      payload: {
        ...base,
        id: TurnItemId.make(id),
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
        turnItem("item:old-edit", 1, {
          type: "file_change",
          status: "failed",
          fileName: "src/auth.ts",
          diffStr: "-const token = 1;\n+const token = 2;\n",
        }),
        turnItem("item:old-image", 2, {
          type: "assistant_message",
          text: `![Old](${shot})`,
          streaming: false,
        }),
        ...Array.from({ length: 30 }, (_, index) =>
          turnItem(`item:ask-${index}`, index + 3, {
            type: "user_message",
            text: `Ask ${index}`,
            createdBy: "user",
            creationSource: "web",
            inputIntent: "turn_start",
            attachments: [],
          }),
        ),
      ],
    });

    const [, opening] = Array.from(
      yield* Stream.runCollect(Stream.take(yield* guestShares.stream(session), 2)),
    );
    if (opening?.type !== "thread" || opening.item.kind !== "snapshot") {
      return assert.fail("Expected the thread snapshot second.");
    }
    const ids = (rows: ReadonlyArray<{ readonly sourceItemId: string }>) =>
      rows.map((row) => row.sourceItemId);
    assert.notInclude(ids(opening.item.projection.visibleTurnItems), "item:old-image");
    let cursor = opening.item.historyCursor ?? null;
    assert.isNotNull(cursor);
    // The page has not shown the old reply yet, so its image does not load.
    assert.equal((yield* Effect.flip(guestShares.media(session, shot))).reason, "unavailable");

    const older: Array<string> = [];
    while (cursor !== null) {
      const page: OrchestrationV2ThreadHistoryPage = yield* guestShares.history(session, cursor);
      older.push(...ids(page.items));
      for (const { item } of page.items) assert.notProperty(item, "diffStr");
      cursor = page.hasMoreHistory ? page.nextCursor : null;
    }
    assert.includeMembers(older, ["item:old-image", "item:old-edit"]);
    assert.deepStrictEqual(yield* guestShares.media(session, shot), {
      path: shot,
      mimeType: "image/png",
    });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect.each(["thread.guest-share.close", "thread.archive"] as const)(
  "ends a running command's output on %s",
  (type) =>
    Effect.gen(function* () {
      const { orchestrator, guestShares, session } = yield* shareThread;
      const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
      const command = yield* writeItem("item:running", {
        type: "command_execution",
        status: "running",
        input: "ls /work/src",
        output: "before-close\n",
      });
      const opened = yield* Deferred.make<void>();
      const collecting = yield* (yield* guestShares.commandOutput(session, command)).pipe(
        Stream.tap(() => Deferred.succeed(opened, undefined)),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(opened);
      // Let the periodic revocation fiber finish its initial open-share check and enter its 30s wait.
      yield* TestClock.adjust("1 second");
      yield* orchestrator.dispatch({
        type,
        commandId: CommandId.make(`${type}-during-command`),
        threadId,
      });
      yield* commandOutputs.append({ threadId, itemId: command, chunk: "SECRET_AFTER_CLOSE\n" });
      yield* TestClock.adjust("1 second");
      const endedBeforeRecheck = collecting.pollUnsafe() !== undefined;
      // Advance past the fallback poll so an unpatched server finishes cleanly and fails on the leak assertion.
      yield* TestClock.adjust("30 seconds");
      const frames = Array.from(yield* Fiber.join(collecting));
      assert.isFalse(frames.some((frame) => frame.text.includes("SECRET_AFTER_CLOSE")));
      assert.isTrue(endedBeforeRecheck);
      assert.isTrue(
        Exit.isFailure(yield* Effect.exit(guestShares.commandOutput(session, command))),
      );
    }).pipe(Effect.provide(layerTest)),
);

it.effect("ends a running command's output when the link expires, before the next recheck", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* shareThread;
    const command = yield* writeItem("item:running", {
      type: "command_execution",
      status: "running",
      input: "ls /work/src",
      output: "before-expiry\n",
    });
    // Opening 10s after the share puts the 30s rechecks at 10s past each half minute, off the expiry.
    yield* TestClock.adjust("10 seconds");
    const opened = yield* Deferred.make<void>();
    const collecting = yield* (yield* guestShares.commandOutput(session, command)).pipe(
      Stream.tap(() => Deferred.succeed(opened, undefined)),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(opened);
    yield* TestClock.adjust(GUEST_SHARE_TTL_MS - 10_000 - 1);
    assert.isUndefined(collecting.pollUnsafe());
    yield* TestClock.adjust(2);
    assert.isDefined(collecting.pollUnsafe());
  }).pipe(Effect.provide(layerTest)),
);

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
const MIB = 1024 * 1024;

/** Files as the multipart parser leaves them: on disk, with the browser's name and type. */
const uploadsOf = Effect.fn(function* (
  files: ReadonlyArray<{
    readonly name: string;
    readonly contentType: string;
    readonly bytes: Uint8Array;
  }>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const directory = yield* fileSystem.makeTempDirectoryScoped();
  return yield* Effect.forEach(files, (file, index) => {
    const path = `${directory}/${index}`;
    return fileSystem
      .writeFile(path, file.bytes)
      .pipe(Effect.as({ name: file.name, contentType: file.contentType, path }));
  });
});
const png = (name: string, sizeBytes = PNG.length) => {
  const bytes = new Uint8Array(sizeBytes);
  bytes.set(PNG);
  return { name, contentType: "image/png", bytes };
};

/** Every stored attachment file. */
const storedFiles = Effect.gen(function* () {
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.readDirectory(attachmentsDir).pipe(Effect.orElseSucceed(() => []));
});

const joinedGuest = shareThread;

const guestFilesOf = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { messages } = yield* orchestrator.getThreadRecords(threadId, ["messages"]);
  return messages.flatMap((message) =>
    message.context?.guest === undefined ? [] : (message.attachments ?? []),
  );
});
let submissions = 0;
const submissionId = () => `submission-${(submissions += 1)}`;

it.effect("refuses too many files, too many bytes, and images that are not what they say", () =>
  Effect.gen(function* () {
    const filesThreadId = ThreadId.make("thread:guest-files");
    const { guestShares, session } = yield* sendingGuest(filesThreadId);
    const before = yield* storedFiles;
    const refused = [
      ["too_many_files", [1, 2, 3, 4, 5].map((index) => png(`${index}.png`))],
      ["too_large", [png("big.png", 10 * MIB + 1)]],
      ["unsupported_file", [{ name: "logo.svg", contentType: "image/svg+xml", bytes: PNG }]],
      [
        "unsupported_file",
        [{ name: "page.png", contentType: "image/png", bytes: new TextEncoder().encode("<html>") }],
      ],
      [
        "unsupported_file",
        [{ name: "empty.txt", contentType: "text/plain", bytes: new Uint8Array() }],
      ],
    ] as const;
    for (const [reason, files] of refused) {
      const error = yield* Effect.flip(
        guestShares.submit(
          session,
          { submissionId: submissionId(), text: "Look" },
          yield* uploadsOf(files),
        ),
      );
      assert.equal(error.reason, reason);
    }
    // Nothing is kept from a refused message.
    assert.deepEqual(yield* storedFiles, before);
    yield* TestClock.adjust("1 minute");

    yield* guestShares.submit(
      session,
      { submissionId: submissionId(), text: "" },
      yield* uploadsOf([
        png("screen.png"),
        // A direction override would make this name read as a PDF.
        {
          name: "notes\u202Efdp.html",
          contentType: "text/html",
          bytes: new TextEncoder().encode("<b>"),
        },
        {
          name: "notes.rtf",
          contentType: "application/rtf",
          bytes: new TextEncoder().encode(String.raw`{\rtf1 Available}`),
        },
      ]),
    );
    const attachments = yield* guestFilesOf(filesThreadId);
    assert.deepEqual(
      attachments.map(({ type, name, mimeType, sizeBytes }) => ({
        type,
        name,
        mimeType,
        sizeBytes,
      })),
      [
        { type: "image", name: "screen.png", mimeType: "image/png", sizeBytes: PNG.length },
        { type: "file", name: "notes_fdp.html", mimeType: "text/html", sizeBytes: 3 },
        { type: "file", name: "notes.rtf", mimeType: "application/rtf", sizeBytes: 17 },
      ],
    );
    // Agents read a guest's documents through the same extracted text as the owner's uploads.
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const document = resolveAttachmentPath({
      attachmentsDir,
      attachment: attachments[2]!,
    });
    assert.isNotNull(document);
    const extracted = yield* DocumentText.resolveExtractedTextPath(document);
    assert.isDefined(extracted);
    assert.equal(yield* (yield* FileSystem.FileSystem).readFileString(extracted), "Available");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("serves the shared thread's files to its guests, never another thread's", () =>
  Effect.gen(function* () {
    const ours = ThreadId.make("thread:guest-send-file");
    const theirs = ThreadId.make("thread:other-share");
    const { guestShares, session } = yield* sendingGuest(ours);
    const other = yield* sendingGuest(theirs);
    for (const [token, name] of [
      [session, "a.png"],
      [other.session, "eve.png"],
    ] as const) {
      yield* guestShares.submit(
        token,
        { submissionId: submissionId(), text: "See this" },
        yield* uploadsOf([png(name)]),
      );
    }
    const [ourFile] = yield* guestFilesOf(ours);
    const [theirFile] = yield* guestFilesOf(theirs);
    const served = yield* guestShares.attachment(session, ourFile!.id);
    assert.equal(served.attachment.mimeType, "image/png");
    for (const id of [theirFile!.id, "pending-missing"]) {
      const error = yield* Effect.flip(guestShares.attachment(session, id));
      assert.equal(error.reason, "unavailable");
    }
    // A message's files stay with the thread after its link ends.
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-with-files"),
      threadId: ours,
    });
    yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
    assert.isTrue((yield* storedFiles).some((entry) => entry.startsWith(ourFile!.id)));
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("gives a fork's guest the files on messages the fork shows from its source", () =>
  Effect.gen(function* () {
    const { orchestrator } = yield* shareThread;
    const guestShares = yield* GuestShareService.GuestShareService;
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const ownerImage = Effect.fn(function* (name: string) {
      const image = {
        type: "image" as const,
        id: ChatAttachmentId.make(createAttachmentId(threadId)!),
        name,
        mimeType: "image/png",
        sizeBytes: PNG.length,
      };
      yield* fileSystem.writeFile(
        resolveAttachmentPath({ attachmentsDir, attachment: image })!,
        PNG,
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`owner:${name}`),
        threadId,
        messageId: MessageId.make(`message:${name}`),
        text: name,
        attachments: [image],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      return image;
    });
    const inherited = yield* ownerImage("before.png");
    const run = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs[0]!;
    const now = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make("event:run-done"),
          type: "run.updated",
          threadId,
          runId: run.id,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: { ...run, status: "completed", completedAt: now },
        },
      ],
    });
    const forkId = ThreadId.make("thread:guest-share-fork");
    yield* orchestrator.dispatch({
      type: "thread.fork",
      commandId: CommandId.make("fork"),
      sourceThreadId: threadId,
      targetThreadId: forkId,
      sourcePoint: { type: "run", runId: run.id },
      createdBy: "user",
      creationSource: "web",
    });
    const later = yield* ownerImage("after.png");
    const { url } = yield* guestShares.create({ threadId: forkId, via: "tailscale" });
    const session = tokenOf(url);

    assert.equal(
      (yield* guestShares.attachment(session, inherited.id)).attachment.id,
      inherited.id,
    );
    // The source's messages after the fork point are not part of the fork.
    assert.equal(
      (yield* Effect.flip(guestShares.attachment(session, later.id))).reason,
      "unavailable",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("serves an image on the host only when an agent reply the guest sees shows it", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares } = yield* shareThread;
    const runId = yield* ownerRun;
    const fileSystem = yield* FileSystem.FileSystem;
    const directory = yield* fileSystem.makeTempDirectoryScoped();
    const shot = `${directory}/my shot.png`;
    const fileUrl = `${directory}/file-url.png`;
    const page = `${directory}/page.png`;
    const fromUser = `${directory}/from-user.png`;
    const unnamed = `${directory}/unnamed.png`;
    const later = `${directory}/later.png`;
    for (const path of [shot, fileUrl, fromUser, unnamed, later]) {
      yield* fileSystem.writeFile(path, PNG);
    }
    yield* fileSystem.writeFileString(page, "<script>alert(1)</script>");
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs[0];
    const item = (
      id: string,
      ordinal: number,
      fields:
        | { readonly type: "assistant_message"; readonly text: string }
        | { readonly type: "user_message"; readonly text: string },
      target: { readonly threadId: ThreadId; readonly runId: RunId } = { threadId, runId },
    ) => ({
      id: EventId.make(`event:${id}`),
      type: "turn-item.updated" as const,
      threadId: target.threadId,
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: instanceId,
      occurredAt: now,
      payload: {
        id: TurnItemId.make(id),
        threadId: target.threadId,
        runId: target.runId,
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
        ...(fields.type === "assistant_message"
          ? { ...fields, streaming: false }
          : {
              ...fields,
              createdBy: "user" as const,
              creationSource: "web" as const,
              inputIntent: "turn_start" as const,
              attachments: [],
            }),
      },
    });
    yield* eventSink.write({
      events: [
        item("item:agent-images", 1, {
          type: "assistant_message",
          text: `Done: ![Shot](<${shot}>) ![Other](file://${encodeURI(fileUrl)}) ![Page](${page})`,
        }),
        // A guest's sent message is a user message; it must not open files on the host.
        item("item:guest-image", 2, { type: "user_message", text: `![Mine](${fromUser})` }),
        {
          id: EventId.make("event:run-done"),
          type: "run.updated" as const,
          threadId,
          runId,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: { ...run!, status: "completed" as const, completedAt: now },
        },
      ],
    });
    // The guest watches a fork, which shows these replies as inherited history.
    const forkId = ThreadId.make("thread:guest-share-fork");
    yield* orchestrator.dispatch({
      type: "thread.fork",
      commandId: CommandId.make("fork"),
      sourceThreadId: threadId,
      targetThreadId: forkId,
      sourcePoint: { type: "run", runId },
      createdBy: "user",
      creationSource: "web",
    });
    const { url } = yield* guestShares.create({ threadId: forkId, via: "tailscale" });
    const session = tokenOf(url);

    // The guest's page opens, and its stream sends the replies the fork inherits.
    const sent = yield* Queue.unbounded<GuestStreamEvent>();
    yield* Stream.runForEach(yield* guestShares.stream(session), (event) =>
      Queue.offer(sent, event),
    ).pipe(Effect.forkScoped);
    const sentItem = Effect.fn(function* (id: string) {
      for (;;) {
        const event = yield* Queue.take(sent);
        if (
          event.type === "thread" &&
          event.item.kind === "event" &&
          event.item.event.type === "turn-item.updated" &&
          event.item.event.payload.id === id
        ) {
          return;
        }
      }
    });

    // The agent shows another screenshot live, then enough rows to push the first reply out of
    // the window, before the page asks for any image.
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("fork-message"),
      threadId: forkId,
      messageId: MessageId.make("message:fork"),
      text: "One more",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const forkRun = (yield* orchestrator.getThreadRecords(forkId, ["runs"])).runs.at(-1)!;
    const inFork = { threadId: forkId, runId: forkRun.id };
    yield* eventSink.write({
      events: [
        item(
          "item:later-image",
          1,
          { type: "assistant_message", text: `![Later](${later})` },
          inFork,
        ),
        ...Array.from({ length: 600 }, (_, index) =>
          item(
            `item:filler-${index}`,
            index + 2,
            { type: "assistant_message", text: "Working." },
            inFork,
          ),
        ),
      ],
    });
    yield* sentItem("item:later-image");

    // The page still shows every reply it was sent, so each image loads.
    for (const path of [shot, fileUrl, later]) {
      assert.deepStrictEqual(yield* guestShares.media(session, path), {
        path,
        mimeType: "image/png",
      });
    }
    for (const path of [page, fromUser, unnamed, `${directory}/missing.png`]) {
      assert.equal((yield* Effect.flip(guestShares.media(session, path))).reason, "unavailable");
    }

    // A reply edited to drop its image stops allowing it.
    yield* eventSink.write({
      events: [
        {
          ...item("item:later-image", 1, { type: "assistant_message", text: "Gone." }, inFork),
          id: EventId.make("event:later-image-edited"),
        },
      ],
    });
    yield* sentItem("item:later-image");
    assert.equal((yield* Effect.flip(guestShares.media(session, later))).reason, "unavailable");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect(
  "still serves host images from completed assistant replies when opening a compact deduped stream",
  () =>
    Effect.gen(function* () {
      const { guestShares, session } = yield* joinedGuest;
      const runId = yield* ownerRun;
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const olderShot = `${directory}/older.png`;
      const shot = `${directory}/deduped.png`;
      yield* fileSystem.writeFile(olderShot, PNG);
      yield* fileSystem.writeFile(shot, PNG);

      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const replyId = MessageId.make("message:deduped-image");
      const replyText = `Here it is: ![Deduped](${shot})`;
      const base = {
        threadId,
        runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        title: null,
        status: "completed" as const,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
      };
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("event:older-image"),
            type: "turn-item.updated" as const,
            threadId,
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: instanceId,
            occurredAt: now,
            payload: {
              ...base,
              id: TurnItemId.make("item:older-image"),
              ordinal: 1,
              type: "assistant_message" as const,
              messageId: MessageId.make("message:older-image"),
              text: `![Older](${olderShot})`,
              streaming: false,
            },
          },
          ...Array.from({ length: 12 }, (_, index) => ({
            id: EventId.make(`event:dedupe-turn-${index}`),
            type: "turn-item.updated" as const,
            threadId,
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: instanceId,
            occurredAt: now,
            payload: {
              ...base,
              id: TurnItemId.make(`item:dedupe-turn-${index}`),
              ordinal: index + 2,
              type: "user_message" as const,
              messageId: MessageId.make(`message:dedupe-turn-${index}`),
              text: `Turn ${index}`,
              createdBy: "user" as const,
              creationSource: "web" as const,
              inputIntent: "turn_start" as const,
              attachments: [],
            },
          })),
          {
            id: EventId.make("event:deduped-image-message"),
            type: "message.updated" as const,
            threadId,
            runId,
            providerInstanceId: instanceId,
            occurredAt: now,
            payload: {
              id: replyId,
              threadId,
              runId,
              nodeId: null,
              role: "assistant" as const,
              text: replyText,
              attachments: [],
              streaming: false,
              createdAt: now,
              updatedAt: now,
              createdBy: "agent" as const,
              creationSource: "provider" as const,
            },
          },
          {
            id: EventId.make("event:deduped-image-item"),
            type: "turn-item.updated" as const,
            threadId,
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: instanceId,
            occurredAt: now,
            payload: {
              ...base,
              id: TurnItemId.make("item:deduped-image"),
              ordinal: 14,
              type: "assistant_message" as const,
              messageId: replyId,
              text: replyText,
              streaming: false,
            },
          },
        ],
      });

      const [, opening] = Array.from(
        yield* Stream.runCollect(
          Stream.take(
            yield* guestShares.stream(session, {
              compactTurnItems: true,
              dedupeBodies: true,
              compactIds: true,
            }),
            2,
          ),
        ),
      );
      if (opening?.type !== "thread" || opening.item.kind !== "snapshot") {
        return assert.fail("Expected the thread snapshot second.");
      }
      assert.strictEqual(opening.item.turnItemsOmitLocalVisible, true);
      assert.strictEqual(opening.item.idTable, true);
      // The fork keeps each run's workspace preparation item, which no timeline row shows.
      assert.deepStrictEqual(
        opening.item.projection.turnItems.map((item) => item.type),
        ["command_execution"],
      );
      assert.notInclude(
        opening.item.projection.visibleTurnItems.map((row) => row.sourceItemId),
        TurnItemId.make("item:older-image"),
      );
      const replyRow = opening.item.projection.visibleTurnItems.find(
        (row) => row.sourceItemId === "item:deduped-image",
      );
      if (replyRow?.item.type !== "assistant_message") {
        return assert.fail("Expected the completed assistant reply in the opening snapshot.");
      }
      assert.strictEqual(replyRow.item.text, "");
      assert.strictEqual(replyRow.item.textOmitted, true);

      assert.deepStrictEqual(yield* guestShares.media(session, shot), {
        path: shot,
        mimeType: "image/png",
      });
      assert.equal(
        (yield* Effect.flip(guestShares.media(session, olderShot))).reason,
        "unavailable",
      );
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

const sendingGuest = Effect.fn(function* (
  threadId: ThreadId,
  runtimeMode: "approval-required" | "full-access" = "approval-required",
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${threadId}`),
    threadId,
    projectId: ProjectId.make("project:guest-share-service"),
    title: "Drive me",
    modelSelection: { instanceId, model: "gpt-5.1-codex" },
    runtimeMode,
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  const guestShares = yield* GuestShareService.GuestShareService;
  const { url } = yield* guestShares.create({ threadId, access: "send", via: "tailscale" });
  const session = tokenOf(url);
  return { orchestrator, guestShares, session };
});

it.effect("runs each message a guest sends once, marked as a guest's for the agent", () =>
  Effect.gen(function* () {
    const sendThreadId = ThreadId.make("thread:guest-send");
    const { orchestrator, guestShares, session } = yield* sendingGuest(sendThreadId);
    const send = { submissionId: submissionId(), text: "Run the tests" };
    yield* guestShares.submit(session, send, []);
    // The same send again, after a reply that never arrived, starts nothing new.
    yield* guestShares.submit(session, send, []);

    const { messages, runs } = yield* orchestrator.getThreadRecords(sendThreadId, [
      "messages",
      "runs",
    ]);
    assert.lengthOf(runs, 1);
    const sent = messages.filter((message) => message.role === "user");
    assert.deepEqual(
      sent.map((message) => message.text),
      ["Message from a guest:\n\nRun the tests"],
    );
    assert.deepInclude(sent[0]?.context?.guest, {
      guestMessageId: GuestMessageId.make(`${session.split(".")[0]}:${send.submissionId}`),
      name: "Guest",
      text: "Run the tests",
      direct: true,
    });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("ends a link that lets its guest send when the thread's permission mode rises", () =>
  Effect.gen(function* () {
    const raisedThreadId = ThreadId.make("thread:guest-send-raised");
    const { orchestrator, guestShares, session } = yield* sendingGuest(raisedThreadId);
    const events = yield* guestShares.stream(session);
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("raise-mode"),
      threadId: raisedThreadId,
      runtimeMode: "full-access",
    });
    // The guest's open page ends with the link, not at its next access check.
    assert.equal(Array.from(yield* Stream.runCollect(events)).at(-1)?.type, "ended");
    assert.isNull((yield* orchestrator.getThreadRecords(raisedThreadId, [])).thread.guestShare);
    assert.equal((yield* Effect.flip(guestShares.checkSender(session))).reason, "inactive");

    const loweredThreadId = ThreadId.make("thread:guest-send-lowered");
    const lowered = yield* sendingGuest(loweredThreadId, "full-access");
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("lower-mode"),
      threadId: loweredThreadId,
      runtimeMode: "approval-required",
    });
    yield* guestShares.checkSender(lowered.session);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("cancels a guest's waiting messages when its link ends and leaves running work", () =>
  Effect.gen(function* () {
    const endedThreadId = ThreadId.make("thread:guest-send-ended");
    const { orchestrator, guestShares, session } = yield* sendingGuest(endedThreadId);
    yield* guestShares.submit(session, { submissionId: submissionId(), text: "First" }, []);
    yield* guestShares.submit(session, { submissionId: submissionId(), text: "Second" }, []);
    const runStatuses = orchestrator
      .getThreadRecords(endedThreadId, ["runs"])
      .pipe(Effect.map(({ runs }) => runs.map((run) => run.status)));
    const [running, waiting] = yield* runStatuses;
    assert.equal(waiting, "queued");
    assert.notEqual(running, "queued");

    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-sending-share"),
      threadId: endedThreadId,
    });
    assert.deepEqual(yield* runStatuses, [running, "cancelled"]);

    // A link that runs out changes no record, so its waiting message is dropped when its turn comes.
    const expiredThreadId = ThreadId.make("thread:guest-send-expired");
    const expired = yield* sendingGuest(expiredThreadId);
    yield* expired.guestShares.submit(
      expired.session,
      { submissionId: submissionId(), text: "A" },
      [],
    );
    yield* expired.guestShares.submit(
      expired.session,
      { submissionId: submissionId(), text: "B" },
      [],
    );
    const { runs } = yield* orchestrator.getThreadRecords(expiredThreadId, ["runs"]);
    const [first, second] = runs;
    if (first === undefined || second === undefined) return assert.fail("Expected two runs.");
    yield* TestClock.adjust(GUEST_SHARE_TTL_MS + 1);
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("owner-stops-first"),
      threadId: expiredThreadId,
      runId: first.id,
    });
    yield* orchestrator.dispatch({
      type: "queued-run.start",
      commandId: CommandId.make("owner-starts-second"),
      threadId: expiredThreadId,
      runId: second.id,
    });
    assert.equal(
      (yield* orchestrator.getThreadRecords(expiredThreadId, ["runs"])).runs.at(-1)?.status,
      "cancelled",
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("refuses a guest's command when its link lets guests only view", () =>
  Effect.gen(function* () {
    const { orchestrator, session } = yield* joinedGuest;
    const refused = yield* orchestrator
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("forged-send"),
        threadId,
        messageId: MessageId.make("message:forged-send"),
        text: "rm -rf",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.provideService(GuestDispatch, {
          shareId: GuestShareId.make(session.split(".")[0]!),
          messageId: GuestMessageId.make("guest-message:forged"),
        }),
        Effect.flip,
      );
    assert.include(String("cause" in refused ? refused.cause : refused), "no longer active");
    assert.lengthOf((yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs, 0);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("lets a guest who may send stop a run and answer one approval, and no more", () =>
  Effect.gen(function* () {
    const actionsThreadId = ThreadId.make("thread:guest-actions");
    const { orchestrator, guestShares, session } = yield* sendingGuest(actionsThreadId);
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const sessionId = ProviderSessionId.make("session:guest-actions");
    yield* projections.apply({
      id: EventId.make("session:guest-actions"),
      type: "provider-session.attached",
      threadId: actionsThreadId,
      occurredAt: now,
      payload: {
        id: sessionId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: "/repo",
        model: "gpt-5.1-codex",
        capabilities: CodexProviderCapabilities,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      },
    });
    const seedNode = (name: string, kind: "approval_request" | "subagent", parent: string | null) =>
      projections.apply({
        id: EventId.make(`node:${name}`),
        type: "node.updated",
        threadId: actionsThreadId,
        occurredAt: now,
        payload: {
          id: NodeId.make(`node:${name}`),
          threadId: actionsThreadId,
          runId: null,
          parentNodeId: parent === null ? null : NodeId.make(`node:${parent}`),
          rootNodeId: NodeId.make(`node:${parent ?? name}`),
          kind,
          status: "waiting",
          countsForRun: false,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: null,
          startedAt: now,
          completedAt: null,
        },
      });
    const seedApproval = (name: string) =>
      projections.apply({
        id: EventId.make(`request:${name}`),
        type: "runtime-request.updated",
        threadId: actionsThreadId,
        occurredAt: now,
        payload: {
          id: RuntimeRequestId.make(name),
          nodeId: NodeId.make(`node:${name}`),
          providerTurnId: null,
          nativeRequestRef: { driver: adapter.driver, nativeId: null, strength: "strong" },
          kind: "command",
          status: "pending",
          responseCapability: { type: "live", providerSessionId: sessionId },
          createdAt: now,
          resolvedAt: null,
        },
      });
    yield* seedNode("own", "approval_request", null);
    yield* seedApproval("own");
    yield* seedNode("agent", "subagent", null);
    yield* seedNode("inside", "approval_request", "agent");
    yield* seedApproval("inside");
    const request = (name: string) =>
      orchestrator
        .getThreadRecords(actionsThreadId, ["runtimeRequests"])
        .pipe(
          Effect.map(({ runtimeRequests }) =>
            runtimeRequests.find((candidate) => candidate.id === name),
          ),
        );
    const answer = (name: string, body: { decision: "accept" } | { answers: {} }) =>
      guestShares.respond(session, { requestId: RuntimeRequestId.make(name), ...body });

    // A subagent's approval, and an approval answered as if it were a question, stay the owner's.
    assert.equal(
      (yield* Effect.flip(answer("inside", { decision: "accept" }))).reason,
      "unavailable",
    );
    assert.equal((yield* Effect.flip(answer("own", { answers: {} }))).reason, "unavailable");
    assert.equal((yield* request("own"))?.status, "pending");
    yield* answer("own", { decision: "accept" });
    assert.deepInclude(yield* request("own"), { status: "resolved", decision: "accept" });

    yield* guestShares.submit(session, { submissionId: submissionId(), text: "Run the tests" }, []);
    const { runs } = yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"]);
    const run = runs[0];
    if (run === undefined) return assert.fail("Expected the guest's run.");
    yield* guestShares.stop(session, { runId: run.id });
    const stopped = (yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"])).runs[0];
    assert.notInclude(["queued", "preparing", "running"], stopped?.status);
    // The page can ask again after the run ended.
    yield* guestShares.stop(session, { runId: run.id });

    // A guest who may only view gets none of it.
    const viewing = yield* joinedGuest;
    for (const refused of [
      viewing.guestShares.submit(
        viewing.session,
        { submissionId: submissionId(), text: "Run it" },
        [],
      ),
      viewing.guestShares.transcribe(viewing.session, new Uint8Array(16)),
      viewing.guestShares.stop(viewing.session, { runId: run.id }),
      viewing.guestShares.respond(viewing.session, {
        requestId: RuntimeRequestId.make("inside"),
        decision: "accept",
      }),
      viewing.guestShares.holdQuestion(viewing.session, {
        requestId: RuntimeRequestId.make("inside"),
      }),
    ]) {
      assert.equal((yield* Effect.flip(refused)).reason, "unavailable");
    }
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("slows a guest who acts faster than a person would, and only that guest", () =>
  Effect.gen(function* () {
    const { guestShares, session } = yield* sendingGuest(ThreadId.make("thread:guest-pace"));
    const audio = new Uint8Array(16);
    const as = (id: string) =>
      guestShares.transcribe(session, audio).pipe(
        Effect.as("heard"),
        Effect.catch((error) => Effect.succeed(error.reason)),
        Effect.provideService(GuestCaller, { host: "env.supaterm.test", id }),
      );
    const outcomes = yield* Effect.forEach(Array.from({ length: 7 }), () => as("one"));
    assert.deepEqual(outcomes, [...Array.from({ length: 6 }, () => "heard"), "too_fast"]);
    assert.equal(yield* as("two"), "heard");
    yield* TestClock.adjust("10 seconds");
    assert.equal(yield* as("one"), "heard");
    // A new guest every time still meets the link's own limit.
    const crowd = yield* Effect.forEach(Array.from({ length: 40 }), (_, index) =>
      as(`new-${index}`),
    );
    assert.include(crowd, "too_fast");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("refuses guest links where policy allows no remote clients", () =>
  Effect.gen(function* () {
    const guestShares = yield* GuestShareService.GuestShareService;
    assert.equal((yield* Effect.flip(guestShares.create({ threadId }))).reason, "policy");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      makeLayerTest(Effect.succeed("env.supaterm.test"), {
        organization: "Example",
        lockedSettings: [],
        limits: { clients: ["desktop", "local-browser"] },
      }),
    ),
  ),
);
