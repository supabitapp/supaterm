import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  CommandId,
  EventId,
  GuestId,
  GuestMessageId,
  type GuestShareId,
  DEFAULT_IROH_RELAY_URLS,
  GUEST_RESOLVED_TEXT_LENGTH,
  GUEST_SEND_TTL_MS,
  type GuestStreamEvent,
  MessageId,
  NodeId,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2TurnItem,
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
import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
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
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { IrohHelper } from "../iroh/IrohHelper.ts";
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
const makeLayerTest = (
  getHostname: Effect.Effect<string | null> = Effect.succeed("env.supaterm.test"),
  managedPolicy?: ManagedPolicySummary,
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
  const { url } = yield* guestShares.create({ threadId });
  assert.isTrue(url.startsWith("https://env.supaterm.test/guest#"));
  const credential = url.slice(url.indexOf("#") + 1);
  return { orchestrator, guestShares, credential };
});
const shareThread = shareThreadFor(threadId);

const joinAs = Effect.fn(function* (
  guestShares: GuestShareService.GuestShareService["Service"],
  credential: string,
  name = "Sam",
  relayShareId?: GuestShareId,
) {
  const joined = yield* guestShares.join({ credential, name }, relayShareId);
  const session = {
    token: joined.session,
    ...(relayShareId === undefined ? {} : { relayShareId }),
  };
  return { session, shareId: joined.shareId };
});

it.effect(
  "restores a saved link when relay capacity returns but refuses new links while full",
  () =>
    Effect.gen(function* () {
      const closed = yield* Queue.unbounded<void>();
      const opened = yield* Queue.unbounded<string>();
      let full = false;
      let nextId = 0;
      const client = createIrohHelperClient(
        ({ onEvent, onExit }) => ({
          send(command) {
            if (command.type === "guest.close") Queue.offerUnsafe(closed, undefined);
            if (command.type !== "guest.open") return;
            const { id, secretKey } = command;
            if (full) return onEvent({ type: "guest.limit", id });
            Queue.offerUnsafe(opened, secretKey);
            onEvent({ type: "guest.ready", id, endpointId: "a".repeat(64) });
          },
          close: onExit,
        }),
        () => String(++nextId),
      );
      yield* Effect.gen(function* () {
        const { guestShares } = yield* shareThread;
        const settings = yield* ServerSettings.ServerSettingsService;
        const create = guestShares.create({ threadId, viaRelay: true });
        yield* create;
        const original = yield* Queue.take(opened);
        full = true;
        assert.equal((yield* Effect.flip(create)).reason, "relay_limit");
        yield* Queue.take(closed);
        yield* settings.updateSettings({ publicRelayEnabled: false });
        yield* Queue.take(closed);
        yield* settings.updateSettings({ publicRelayEnabled: true });
        yield* Queue.take(closed);
        full = false;
        yield* TestClock.adjust("5 seconds");
        assert.equal(yield* Queue.take(opened), original);
      }).pipe(
        Effect.provide(layerTest),
        Effect.provideService(IrohHelper, { client: Effect.succeed(client) }),
      );
    }),
);

it.effect("a relay link opens only through its own endpoint, for as long as policy allows", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, credential: replaced } = yield* shareThread;
    const direct = yield* joinAs(guestShares, replaced);
    assert.deepEqual(yield* orchestrator.relayGuestThreads, []);
    yield* orchestrator.dispatch({
      type: "thread.guest-share.open",
      commandId: CommandId.make("relay-open"),
      threadId,
      shareId: direct.shareId,
      host: "guest.supaterm.com",
      relay: { url: DEFAULT_IROH_RELAY_URLS[0], endpointId: "a".repeat(64) },
      access: "suggest",
    });
    assert.deepEqual(yield* orchestrator.relayGuestThreads, [threadId]);
    const { url } = yield* guestShares.link({ threadId, shareId: direct.shareId });
    assert.isTrue(url.startsWith("https://guest.supaterm.com/v1/#relay="));
    const credential = new URLSearchParams(new URL(url).hash.slice(1)).get("invite")!;

    assert.equal((yield* Effect.flip(joinAs(guestShares, credential))).reason, "inactive");
    assert.equal((yield* Effect.flip(guestShares.check(direct.session))).reason, "inactive");
    const other = yield* shareThreadFor(ThreadId.make("thread:another"));
    const { session } = yield* joinAs(guestShares, credential, "Sam", direct.shareId);
    yield* guestShares.check(session);
    // A session for a link on the tailnet does not open over another link's relay endpoint.
    const { session: elsewhere } = yield* joinAs(guestShares, other.credential);
    assert.equal(
      (yield* Effect.flip(guestShares.check({ ...elsewhere, relayShareId: direct.shareId })))
        .reason,
      "inactive",
    );
    const settings = yield* ServerSettings.ServerSettingsService;
    for (const key of ["publicRelayEnabled", "guestSharingEnabled"] as const) {
      yield* settings.updateSettings({ [key]: false });
      assert.equal((yield* Effect.flip(guestShares.check(session))).reason, "inactive");
      yield* settings.updateSettings({ [key]: true });
      yield* guestShares.check(session);
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lets everyone with the link in as themselves until the owner stops sharing", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, credential } = yield* shareThread;
    const sam = yield* joinAs(guestShares, credential, "Sam");
    const alsoSam = yield* joinAs(guestShares, credential, "Sam");
    // A link on its own is not a session.
    assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.stream({ token: credential }))));
    const present = yield* Queue.unbounded<ReadonlyArray<string>>();
    yield* guestShares.presence(sam.shareId).pipe(
      Stream.runForEach(({ guests }) =>
        Queue.offer(
          present,
          guests.map((guest) => guest.id),
        ),
      ),
      Effect.forkScoped,
    );
    assert.deepEqual(yield* Queue.take(present), []);
    const open = Effect.fn(function* ({ session }: typeof sam) {
      const opened = yield* Deferred.make<void>();
      const fiber = yield* (yield* guestShares.stream(session)).pipe(
        Stream.tap(() => Deferred.succeed(opened, undefined)),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Deferred.await(opened);
      return fiber;
    });
    // Two tabs of one guest are one guest, who stays while either is open.
    const tab = yield* open(sam);
    const [samId] = yield* Queue.take(present);
    const collecting = [yield* open(sam), yield* open(alsoSam)];
    const both = yield* Queue.take(present);
    assert.equal(new Set(both).size, 2);
    yield* Fiber.interrupt(tab);
    assert.isTrue(both.includes(samId!));
    assert.equal(yield* Queue.size(present), 0);

    for (const [index, { session, shareId }] of [sam, alsoSam].entries()) {
      yield* guestShares.submit(session, { shareId, text: `From ${index}` }, []);
    }
    const messages = yield* waitingMessages;
    assert.equal(new Set(messages.map((message) => message.guest?.id)).size, 2);

    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-guest-share"),
      threadId,
    });
    for (const fiber of collecting) {
      assert.equal(Array.from(yield* Fiber.join(fiber)).at(-1)?.type, "ended");
    }
    for (const { session } of [sam, alsoSam]) {
      assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.check(session))));
    }
    assert.deepEqual(
      Array.from(yield* guestShares.presence(sam.shareId).pipe(Stream.take(1), Stream.runCollect)),
      [{ guests: [] }],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("a changed permission holds at once for guests already on the link", () =>
  Effect.gen(function* () {
    const { guestShares, session, shareId } = yield* joinedGuest;
    const { url } = yield* guestShares.link({ threadId, shareId });
    const submit = (text: string) => guestShares.submit(session, { shareId, text }, []);
    yield* submit("While I may");
    yield* guestShares.setAccess({ threadId, shareId, access: "view" });
    yield* guestShares.check(session);
    assert.equal((yield* Effect.flip(submit("Too late"))).reason, "read_only");

    yield* guestShares.setAccess({ threadId, shareId, access: "send" });
    yield* submit("Directly");
    // "Can send" runs out on its own and leaves guests suggesting.
    yield* TestClock.adjust(GUEST_SEND_TTL_MS);
    yield* submit("Asking again");
    assert.deepEqual(
      (yield* waitingMessages).map((message) => [message.text, message.status]),
      [
        ["While I may", "pending"],
        ["Directly", "sent"],
        ["Asking again", "pending"],
      ],
    );
    assert.equal((yield* guestShares.link({ threadId, shareId })).url, url);

    // Choosing what the link already allows does not extend "Can send".
    yield* guestShares.setAccess({ threadId, shareId, access: "send" });
    yield* TestClock.adjust(GUEST_SEND_TTL_MS - 1);
    yield* guestShares.setAccess({ threadId, shareId, access: "send" });
    assert.equal((yield* guestShares.link({ threadId, shareId })).access, "send");
    yield* TestClock.adjust(1);
    assert.equal((yield* guestShares.link({ threadId, shareId })).access, "suggest");

    // A reset ends the old link and everyone on it, and keeps what it allowed and was asked.
    yield* guestShares.setAccess({ threadId, shareId, access: "view" });
    yield* guestShares.reset({ threadId, shareId });
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const next = (yield* orchestrator.getThreadRecords(threadId, [])).thread.guestShare!;
    assert.equal(next.permission, "view");
    assert.notEqual((yield* guestShares.link({ threadId, shareId: next.id })).url, url);
    // Another device still showing the old link cannot reset or reopen it.
    assert.equal((yield* Effect.flip(guestShares.reset({ threadId, shareId }))).reason, "changed");
    assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.check(session))));
    assert.equal(
      (yield* Effect.flip(guestShares.setAccess({ threadId, shareId, access: "send" }))).reason,
      "changed",
    );
    assert.deepEqual(
      (yield* waitingMessages).map((message) => message.text),
      ["While I may", "Asking again"],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("limits what waits for the owner per guest and for the whole link", () =>
  Effect.gen(function* () {
    const { guestShares, credential } = yield* shareThread;
    const outcomes: Array<string> = [];
    for (let index = 0; index < 11; index += 1) {
      const { session, shareId } = yield* joinAs(guestShares, credential, `Guest ${index}`);
      for (let count = 0; count < 4; count += 1) {
        outcomes.push(
          yield* guestShares.submit(session, { shareId, text: "Me too" }, []).pipe(
            Effect.as("waiting"),
            Effect.catch((error) => Effect.succeed(error.reason)),
          ),
        );
      }
    }
    assert.equal(outcomes.filter((outcome) => outcome === "waiting").length, 30);
    assert.deepEqual(outcomes.slice(0, 4), ["waiting", "waiting", "waiting", "busy"]);
    assert.deepEqual(
      outcomes.slice(-4),
      Array.from({ length: 4 }, () => "link_busy"),
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("streams the owner's thread events after the share and a snapshot", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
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
    const { orchestrator, guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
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

it.effect("opens only for a short link whose signature and share id are both current", () =>
  Effect.gen(function* () {
    const { guestShares, credential: replaced } = yield* shareThread;
    const { url } = yield* guestShares.create({ threadId });
    const credential = url.slice(url.indexOf("#") + 1);
    assert.match(credential, /^[\w-]{22}\.[\w-]{22}$/);

    const [shareId, signature] = credential.split(".");
    const tampered = `${shareId}.${signature!.startsWith("A") ? "B" : "A"}${signature!.slice(1)}`;
    for (const rejected of [tampered, replaced]) {
      const error = yield* Effect.flip(joinAs(guestShares, rejected, "Eve"));
      assert.equal(error.reason, "invalid");
    }
    assert.isTrue(Exit.isSuccess(yield* Effect.exit(joinAs(guestShares, credential))));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("closes an open guest stream when Supaterm Connect stops serving the link's host", () =>
  Effect.gen(function* () {
    const hostname = yield* Ref.make<string | null>("env.supaterm.test");
    yield* Effect.gen(function* () {
      const { guestShares, credential } = yield* shareThread;
      const { session } = yield* joinAs(guestShares, credential);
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
      const { orchestrator, guestShares, credential } = yield* shareThread;
      const { session } = yield* joinAs(guestShares, credential);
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
    const { guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
    const collecting = yield* Stream.runCollect(yield* guestShares.stream(session)).pipe(
      Effect.forkChild,
    );
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ guestSharingEnabled: false });
    // An open stream closes at the next access check.
    yield* TestClock.adjust("30 seconds");
    yield* Fiber.join(collecting);
    assert.equal((yield* Effect.flip(guestShares.create({ threadId }))).reason, "disabled");
    assert.equal((yield* Effect.flip(guestShares.check(session))).reason, "inactive");
    // Turning it back on lets the same guest back in.
    yield* settings.updateSettings({ guestSharingEnabled: true });
    assert.isTrue(Exit.isSuccess(yield* Effect.exit(guestShares.check(session))));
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
    const { guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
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
    // Only with a session, and only for an item of this thread.
    const refused: ReadonlyArray<Effect.Effect<unknown, GuestShareService.GuestShareAccessError>> =
      [
        guestShares.item({ token: credential }, command),
        guestShares.commandOutput({ token: credential }, command),
        guestShares.item(session, "item:elsewhere"),
      ];
    for (const request of refused) {
      assert.isTrue(Exit.isFailure(yield* Effect.exit(request)));
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives the guest a failed edit without the text it tried to write", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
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
    const { guestShares, credential } = yield* shareThread;
    const { session } = yield* joinAs(guestShares, credential);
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
    // Only a session pages.
    assert.isTrue(
      Exit.isFailure(yield* Effect.exit(guestShares.history({ token: credential }, cursor!))),
    );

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
      const { orchestrator, guestShares, credential } = yield* shareThread;
      const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
      const { session } = yield* joinAs(guestShares, credential);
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

const joinedGuest = Effect.gen(function* () {
  const shared = yield* shareThread;
  const { session, shareId } = yield* joinAs(shared.guestShares, shared.credential);
  return { ...shared, session, shareId };
});

const waitingMessages = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
  return thread.guestShare?.messages ?? [];
});

it.effect("refuses too many files, too many bytes, and images that are not what they say", () =>
  Effect.gen(function* () {
    const { guestShares, session, shareId } = yield* joinedGuest;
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
        guestShares.submit(session, { shareId, text: "Look" }, yield* uploadsOf(files)),
      );
      assert.equal(error.reason, reason);
    }
    // Nothing is kept from a refused message, and no message waits.
    assert.deepEqual(yield* storedFiles, before);
    assert.deepEqual(yield* waitingMessages, []);

    yield* guestShares.submit(
      session,
      { shareId, text: "" },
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
    const [message] = yield* waitingMessages;
    assert.deepEqual(
      message?.attachments?.map(({ type, name, mimeType, sizeBytes }) => ({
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
      attachment: message!.attachments![2]!,
    });
    assert.isNotNull(document);
    const extracted = yield* DocumentText.resolveExtractedTextPath(document);
    assert.isDefined(extracted);
    assert.equal(yield* (yield* FileSystem.FileSystem).readFileString(extracted), "Available");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("deletes a waiting message's files when the owner dismisses it or stops sharing", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session, shareId } = yield* joinedGuest;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    yield* guestShares.submit(
      session,
      { shareId, text: "First" },
      yield* uploadsOf([png("a.png")]),
    );
    yield* guestShares.submit(
      session,
      { shareId, text: "Second" },
      yield* uploadsOf([png("b.png")]),
    );
    const [first, second] = yield* waitingMessages;
    const fileOf = (message: typeof first) => message!.attachments![0]!.id;
    const stored = yield* storedFiles;
    assert.isTrue(stored.some((entry) => entry.startsWith(fileOf(first))));

    yield* orchestrator.dispatch({
      type: "thread.guest-message.dismiss",
      commandId: CommandId.make("dismiss-first"),
      threadId,
      guestMessageId: first!.id,
    });
    yield* worker.drain();
    const afterDismiss = yield* storedFiles;
    assert.isFalse(afterDismiss.some((entry) => entry.startsWith(fileOf(first))));
    assert.isTrue(afterDismiss.some((entry) => entry.startsWith(fileOf(second))));
    // A dismissed message's file is no longer the guest's to load.
    assert.isTrue(
      Exit.isFailure(yield* Effect.exit(guestShares.attachment(session, fileOf(first)))),
    );

    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-with-files"),
      threadId,
    });
    yield* worker.drain();
    assert.isFalse((yield* storedFiles).some((entry) => entry.startsWith(fileOf(second))));
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("sends a guest's files as the guest's message and keeps them the guest's to load", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session, shareId } = yield* joinedGuest;
    yield* guestShares.submit(
      session,
      { shareId, text: "See this" },
      yield* uploadsOf([png("a.png")]),
    );
    const [message] = yield* waitingMessages;
    const pending = message!.attachments!;
    // Served while it waits.
    const served = yield* guestShares.attachment(session, pending[0]!.id);
    assert.equal(served.attachment.mimeType, "image/png");

    // The day-old pending-upload sweep leaves a waiting guest's files alone.
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    // Any pending upload counts as stale at the end of time.
    sweepStalePendingAttachments({ attachmentsDir, nowMs: Number.MAX_SAFE_INTEGER });
    const copied = pending[0]!;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send-guest-files"),
      threadId,
      messageId: MessageId.make("message:guest-files"),
      guestMessageId: message!.id,
      text: "",
      attachments: [copied],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const items = (yield* orchestrator.getThreadSnapshotWindow(threadId, {
      rowLimit: 20,
    })).projection.visibleTurnItems.map((entry) => entry.item);
    const sent = items.find(
      (item) => item.type === "user_message" && item.context?.guest?.guestMessageId === message!.id,
    );
    assert.deepInclude(sent, { attachments: [copied] });
    if (sent?.type !== "user_message") return;
    assert.deepEqual(sent.context?.guest, {
      guestMessageId: message!.id,
      guestId: message!.guest!.id,
      name: "Sam",
      text: "See this",
      shareId,
    });
    // The guest loads the thread's copy from their own row.
    const fromRow = yield* guestShares.attachment(session, copied.id);
    assert.equal(fromRow.attachment.id, copied.id);

    // Still theirs after their share's message list has trimmed it away.
    for (let index = 0; index < 21; index += 1) {
      yield* TestClock.adjust("10 seconds");
      yield* guestShares.submit(session, { shareId, text: `note ${index}` }, []);
      const [waiting] = (yield* waitingMessages).filter((next) => next.status === "pending");
      yield* orchestrator.dispatch({
        type: "thread.guest-message.dismiss",
        commandId: CommandId.make(`dismiss-note-${index}`),
        threadId,
        guestMessageId: waiting!.id,
      });
    }
    assert.isFalse((yield* waitingMessages).some((next) => next.id === message!.id));
    assert.equal((yield* guestShares.attachment(session, copied.id)).attachment.id, copied.id);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("serves the shared thread's files to its guest, never another thread's", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, session } = yield* joinedGuest;
    // Another thread's guest attaches a file.
    const other = yield* shareThreadFor(ThreadId.make("thread:other-share"));
    const otherGuest = yield* joinAs(guestShares, other.credential, "Eve");
    yield* guestShares.submit(
      otherGuest.session,
      { shareId: otherGuest.shareId, text: "Mine" },
      yield* uploadsOf([png("eve.png")]),
    );
    const { thread: otherThread } = yield* orchestrator.getThreadRecords(
      ThreadId.make("thread:other-share"),
      [],
    );
    const othersFile = otherThread.guestShare!.messages[0]!.attachments![0]!.id;
    assert.isTrue(
      Exit.isSuccess(yield* Effect.exit(guestShares.attachment(otherGuest.session, othersFile))),
    );

    // The owner sends a message with an image of their own.
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const ownerImage = {
      type: "image" as const,
      id: ChatAttachmentId.make(createAttachmentId(threadId)!),
      name: "secret.png",
      mimeType: "image/png",
      sizeBytes: PNG.length,
    };
    yield* fileSystem.writeFile(
      resolveAttachmentPath({ attachmentsDir, attachment: ownerImage })!,
      PNG,
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("owner-image"),
      threadId,
      messageId: MessageId.make("message:owner-image"),
      text: "My screen",
      attachments: [ownerImage],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });

    // The guest sees the thread as the owner does, files included.
    assert.equal(
      (yield* guestShares.attachment(session, ownerImage.id)).attachment.id,
      ownerImage.id,
    );
    for (const id of [othersFile, "pending-missing"]) {
      const error = yield* Effect.flip(guestShares.attachment(session, id));
      assert.equal(error.reason, "unavailable");
    }
    // Nor with the other share's id on this page.
    assert.equal(
      (yield* Effect.flip(
        guestShares.submit(session, { shareId: otherGuest.shareId, text: "x" }, []),
      )).reason,
      "stale_page",
    );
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
    const { url } = yield* guestShares.create({ threadId: forkId });
    const { session } = yield* joinAs(guestShares, url.slice(url.indexOf("#") + 1));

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
    const { url } = yield* guestShares.create({ threadId: forkId });
    const { session } = yield* joinAs(guestShares, url.slice(url.indexOf("#") + 1));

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
  const { url } = yield* guestShares.create({ threadId, access: "send" });
  const { session, shareId } = yield* joinAs(guestShares, url.slice(url.indexOf("#") + 1));
  return { orchestrator, guestShares, session, shareId };
});

it.effect("runs a guest's message without the owner on a link that lets the guest send", () =>
  Effect.gen(function* () {
    const sendThreadId = ThreadId.make("thread:guest-send");
    const { orchestrator, guestShares, session, shareId } = yield* sendingGuest(sendThreadId);
    yield* guestShares.submit(session, { shareId, text: "Run the tests" }, []);

    const { thread } = yield* orchestrator.getThreadRecords(sendThreadId, []);
    assert.deepEqual(
      thread.guestShare?.messages.map((message) => [message.status, message.text]),
      [["sent", "Run the tests"]],
    );
    assert.equal((yield* orchestrator.getThreadShell(sendThreadId))?.pendingGuestMessageCount, 0);
    const sent = (yield* orchestrator.getThreadSnapshotWindow(sendThreadId, {
      rowLimit: 20,
    })).projection.visibleTurnItems
      .map((entry) => entry.item)
      .find((item) => item.type === "user_message");
    if (sent?.type !== "user_message") return assert.fail("Expected the guest's message.");
    assert.equal(sent.text, "Message from guest Sam, sent directly:\n\nRun the tests");
    assert.deepInclude(sent.context?.guest, { name: "Sam", text: "Run the tests", direct: true });

    // The same send again, after a reply that never arrived, starts nothing new.
    const again = { shareId, text: "Once", submissionId: "resend-0001" };
    yield* guestShares.submit(session, again, []);
    yield* guestShares.submit(session, again, []);
    assert.deepEqual(
      (yield* orchestrator.getThreadRecords(sendThreadId, [])).thread.guestShare?.messages
        .map((message) => message.text)
        .filter((text) => text === "Once"),
      ["Once"],
    );

    // The agent gets a long message whole; the share keeps its start.
    const long = "x".repeat(GUEST_RESOLVED_TEXT_LENGTH + 500);
    yield* guestShares.submit(session, { shareId, text: long }, []);
    const kept = (yield* orchestrator.getThreadRecords(
      sendThreadId,
      [],
    )).thread.guestShare?.messages.at(-1)?.text;
    assert.equal(kept, `${long.slice(0, GUEST_RESOLVED_TEXT_LENGTH)}…`);
    const { messages } = yield* orchestrator.getThreadRecords(sendThreadId, ["messages"], {
      messageRoles: ["user"],
    });
    assert.include(
      messages.map((message) => message.context?.guest?.text),
      long,
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("leaves guests suggesting when the thread's permission mode rises", () =>
  Effect.gen(function* () {
    const permissionAfter = Effect.fn(function* (
      from: "approval-required" | "full-access",
      to: "approval-required" | "full-access",
    ) {
      const id = ThreadId.make(`thread:guest-send-${to}`);
      const { orchestrator, guestShares, session } = yield* sendingGuest(id, from);
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make(`set-mode-${to}`),
        threadId: id,
        runtimeMode: to,
      });
      yield* guestShares.check(session);
      return (yield* orchestrator.getThreadRecords(id, [])).thread.guestShare?.permission;
    });
    assert.equal(yield* permissionAfter("approval-required", "full-access"), "suggest");
    assert.equal(yield* permissionAfter("full-access", "approval-required"), "send");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("cancels a guest's waiting messages when its link ends and leaves running work", () =>
  Effect.gen(function* () {
    const endedThreadId = ThreadId.make("thread:guest-send-ended");
    const { orchestrator, guestShares, session, shareId } = yield* sendingGuest(endedThreadId);
    yield* guestShares.submit(session, { shareId, text: "First" }, []);
    yield* guestShares.submit(session, { shareId, text: "Second" }, []);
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

    // "Can send" running out changes no record, so the waiting message is dropped at its turn,
    // and allowing it again before then does not bring the message back.
    const renewedThreadId = ThreadId.make("thread:guest-send-renewed");
    const renewed = yield* sendingGuest(renewedThreadId);
    yield* renewed.guestShares.submit(renewed.session, { shareId: renewed.shareId, text: "A" }, []);
    yield* renewed.guestShares.submit(renewed.session, { shareId: renewed.shareId, text: "B" }, []);
    yield* TestClock.adjust(GUEST_SEND_TTL_MS);
    yield* renewed.guestShares.setAccess({
      threadId: renewedThreadId,
      shareId: renewed.shareId,
      access: "send",
    });
    const after = yield* orchestrator.getThreadRecords(renewedThreadId, ["runs"]);
    assert.equal(after.runs.at(-1)?.status, "cancelled");
    assert.deepEqual(
      after.thread.guestShare?.messages.map((message) => [message.text, message.status]),
      [
        ["A", "sent"],
        ["B", "dismissed"],
      ],
    );

    const expiredThreadId = ThreadId.make("thread:guest-send-expired");
    const expired = yield* sendingGuest(expiredThreadId);
    yield* expired.guestShares.submit(expired.session, { shareId: expired.shareId, text: "A" }, []);
    yield* expired.guestShares.submit(expired.session, { shareId: expired.shareId, text: "B" }, []);
    const { runs } = yield* orchestrator.getThreadRecords(expiredThreadId, ["runs"]);
    const [first, second] = runs;
    if (first === undefined || second === undefined) return assert.fail("Expected two runs.");
    yield* TestClock.adjust(GUEST_SEND_TTL_MS + 1);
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

it.effect("refuses a guest's command when its link does not let the guest send", () =>
  Effect.gen(function* () {
    const { orchestrator, shareId } = yield* joinedGuest;
    const guestMessageId = GuestMessageId.make("guest-message:forged");
    const refused = yield* orchestrator
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("forged-direct-send"),
        threadId,
        messageId: MessageId.make("message:forged-direct-send"),
        guestMessageId,
        text: "rm -rf",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.provideService(GuestDispatch, {
          shareId,
          guest: { id: GuestId.make("guest:sam"), name: "Sam" },
        }),
        Effect.flip,
      );
    assert.include(String("cause" in refused ? refused.cause : refused), "no longer active");
    assert.deepEqual(yield* waitingMessages, []);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("lets a guest who may send stop a run and answer one approval, and no more", () =>
  Effect.gen(function* () {
    const actionsThreadId = ThreadId.make("thread:guest-actions");
    const { orchestrator, guestShares, session, shareId } = yield* sendingGuest(actionsThreadId);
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
      guestShares.respond(session, { shareId, requestId: RuntimeRequestId.make(name), ...body });

    // A subagent's approval, and an approval answered as if it were a question, stay the owner's.
    assert.equal(
      (yield* Effect.flip(answer("inside", { decision: "accept" }))).reason,
      "unavailable",
    );
    assert.equal((yield* Effect.flip(answer("own", { answers: {} }))).reason, "unavailable");
    assert.equal((yield* request("own"))?.status, "pending");
    yield* answer("own", { decision: "accept" });
    assert.deepInclude(yield* request("own"), { status: "resolved", decision: "accept" });

    yield* guestShares.submit(session, { shareId, text: "Run the tests" }, []);
    const { runs } = yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"]);
    const run = runs[0];
    if (run === undefined) return assert.fail("Expected the guest's run.");
    yield* guestShares.stop(session, { shareId, runId: run.id });
    const stopped = (yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"])).runs[0];
    assert.notInclude(["queued", "preparing", "running"], stopped?.status);
    // The page can ask again after the run ended.
    yield* guestShares.stop(session, { shareId, runId: run.id });

    // A guest who may only suggest gets none of it.
    const suggesting = yield* joinedGuest;
    for (const refused of [
      suggesting.guestShares.stop(suggesting.session, {
        shareId: suggesting.shareId,
        runId: run.id,
      }),
      suggesting.guestShares.respond(suggesting.session, {
        shareId: suggesting.shareId,
        requestId: RuntimeRequestId.make("inside"),
        decision: "accept",
      }),
      suggesting.guestShares.holdQuestion(suggesting.session, {
        shareId: suggesting.shareId,
        requestId: RuntimeRequestId.make("inside"),
      }),
    ]) {
      assert.equal((yield* Effect.flip(refused)).reason, "unavailable");
    }
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("slows a guest who acts faster than a person would, then lets them go on", () =>
  Effect.gen(function* () {
    const { guestShares, session, shareId } = yield* joinedGuest;
    const outcomes = yield* Effect.forEach(Array.from({ length: 7 }), () =>
      guestShares.admit(session).pipe(
        Effect.as("admitted"),
        Effect.catch((error) => Effect.succeed(error.reason)),
      ),
    );
    assert.deepEqual(outcomes, [...Array.from({ length: 6 }, () => "admitted"), "too_fast"]);
    yield* TestClock.adjust("10 seconds");
    yield* guestShares.admit(session);
    // Refused before a message is read, not after.
    yield* guestShares.setAccess({ threadId, shareId, access: "view" });
    assert.equal((yield* Effect.flip(guestShares.admit(session))).reason, "read_only");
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
