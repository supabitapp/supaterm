import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CheckpointScopeId,
  CommandId,
  EnvironmentId,
  EventId,
  GuestMessageId,
  GitRefName,
  GuestShareId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import { ChatAttachmentId } from "@supaterm/contracts/chatAttachment";
import {
  GUEST_SHARE_TTL_MS,
  guestShareDuration,
  parseGuestLink,
} from "@supaterm/contracts/guestShare";
import type { ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type {
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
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
import * as ThreadViewers from "../orchestration-v2/ThreadViewers.ts";
import { docxFixture, docxParagraph } from "../../testkit/docxFixture.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { GuestCaller } from "./guestFront.ts";
import * as GuestRelay from "./GuestRelay.ts";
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
  ProjectStore.layer.pipe(Layer.provide(layerDatabase)),
  EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "guest-share-service" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    {
      databaseLayer: layerDatabase,
      runEffectWorker: false,
      settings: { captainsEnabled: true },
    },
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
const tokenOf = (url: string) => parseGuestLink(new URL(url).hash)!.token;
const makeLayerTest = (managedPolicy?: ManagedPolicySummary) =>
  GuestShareService.layer.pipe(
    Layer.provideMerge(
      CommandOutputHub.layer.pipe(
        Layer.provideMerge(layerOrchestration.pipe(Layer.provide(layerCleanup))),
      ),
    ),
    Layer.provideMerge(ThreadViewers.layer),
    Layer.provide(layerProviders),
    Layer.provide(GuestRelay.layerTest),
    Layer.provide(ServerEnvironment.layer),
    Layer.provideMerge(ServerSettings.layerTest({ guestSharingEnabled: true }, managedPolicy)),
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
  const link = parseGuestLink(new URL(url).hash)!;
  assert.isTrue(url.startsWith("https://share.supaterm.com/#"));
  assert.deepInclude(link, { endpointId: GuestRelay.TEST_ENDPOINT_ID, relayUrls: [] });
  return { orchestrator, guestShares, token: link.token };
});
const shareThread = shareThreadFor(threadId);

it.effect("lets everyone with the link in until the owner stops sharing", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const [first, second] = [yield* guestShares.stream(token), yield* guestShares.stream(token)];
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-guest-share"),
      threadId,
    });
    const viewers = yield* ThreadViewers.ThreadViewers;
    assert.isFalse(viewers.isViewed(threadId));
    for (const events of [first, second]) {
      const received = Array.from(
        yield* Stream.runCollect(
          // A thread nobody views saves its progress seconds late.
          events.pipe(
            Stream.tap(() => Effect.sync(() => assert.isTrue(viewers.isViewed(threadId)))),
          ),
        ),
      );
      assert.isFalse(viewers.isViewed(threadId));
      assert.deepEqual(
        received.map((event) => (event.type === "thread" ? event.item.kind : event.type)),
        ["view", "snapshot", "ended"],
      );
    }
    assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.stream(token))));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("streams the owner's thread events after the share and a snapshot", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const events = yield* guestShares.stream(token);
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
    assert.deepEqual(
      received.flatMap((event) =>
        event.type === "thread" &&
        event.item.kind === "event" &&
        event.item.event.type === "message.updated"
          ? [event.item.event.payload.text]
          : [],
      ),
      ["Fix the login bug"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("starts a stream with the runs and items already in the thread", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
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
      yield* Stream.runCollect(Stream.take(yield* guestShares.stream(token), 2)),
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
    const { orchestrator, guestShares, token } = yield* shareThread;
    assert.match(token, /^[\w-]{22}\.[\w-]{22}$/);
    const again = yield* guestShares.create({ threadId });
    assert.equal(tokenOf(again.url), token);
    // Asked for by id, the link comes back, and one that changed or ended is never remade.
    const viewLink = { threadId, shareId: again.share.id };
    assert.equal(tokenOf((yield* guestShares.create(viewLink)).url), token);
    assert.equal(
      (yield* Effect.flip(guestShares.create({ ...viewLink, access: "send" }))).reason,
      "changed",
    );

    const [shareId, signature] = token.split(".");
    const tampered = `${shareId}.${signature!.startsWith("A") ? "B" : "A"}${signature!.slice(1)}`;
    assert.equal((yield* Effect.flip(guestShares.stream(tampered))).reason, "invalid");

    // Naming how long it lasts keeps a link made for as long, and replaces any other.
    const lasting = (duration: "day" | "week") => guestShares.create({ threadId, duration });
    assert.equal(tokenOf((yield* lasting("day")).url), token);
    const week = (yield* lasting("week")).share;
    assert.equal(guestShareDuration(week), "week");
    assert.equal((yield* guestShares.create({ threadId })).share.id, week.id);

    const { url, share } = yield* guestShares.create({ threadId, access: "send" });
    assert.equal((yield* Effect.flip(guestShares.stream(token))).reason, "inactive");
    yield* guestShares.checkSender(tokenOf(url));
    assert.equal((yield* Effect.flip(guestShares.create(viewLink))).reason, "changed");
    yield* guestShares.checkSender(tokenOf(url));

    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-guest-share"),
      threadId,
    });
    const ended = { threadId, access: "send" as const, shareId: share.id };
    assert.equal((yield* Effect.flip(guestShares.create(ended))).reason, "changed");
    assert.notExists((yield* orchestrator.getThreadRecords(threadId, [])).thread.guestShare);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("encodes live streaming updates as fused text-delta frames", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const eventSink = yield* EventSink.EventSinkV2;
    const runId = yield* ownerRun;
    const now = yield* DateTime.now;
    const messageId = MessageId.make("msg:delta");
    const itemId = TurnItemId.make("item:delta");

    const collecting = yield* Stream.runCollect(yield* guestShares.stream(token)).pipe(
      Effect.forkChild,
    );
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

it.effect.each([
  { setting: "guestSharingEnabled", reason: "disabled" },
  { setting: "publicRelayEnabled", reason: "relay_off" },
] as const)("pauses links and refuses new ones while $setting is off", ({ setting, reason }) =>
  Effect.gen(function* () {
    const { guestShares, token } = yield* shareThread;
    const collecting = yield* Stream.runCollect(yield* guestShares.stream(token)).pipe(
      Effect.forkChild,
    );
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ [setting]: false });
    // An open stream closes at the next access check, without `ended`, so the page reconnects.
    yield* TestClock.adjust("30 seconds");
    const received = Array.from(yield* Fiber.join(collecting));
    assert.deepEqual(
      received.map((event) => (event.type === "thread" ? event.item.kind : event.type)),
      ["view", "snapshot"],
    );
    assert.equal((yield* Effect.flip(guestShares.create({ threadId }))).reason, reason);
    assert.equal((yield* Effect.flip(guestShares.stream(token))).reason, "paused");
    // Turning it back on lets the same link work again.
    yield* settings.updateSettings({ [setting]: true });
    assert.isTrue(Exit.isSuccess(yield* Effect.exit(guestShares.stream(token))));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("ends an open guest stream when the link expires", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const expiresAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { hours: 24 }));
    assert.deepEqual(yield* orchestrator.listActiveGuestShares(), [
      { threadId, title: "Review me", shareId: GuestShareId.make(token.split(".")[0]!), expiresAt },
    ]);
    const collecting = yield* Stream.runCollect(yield* guestShares.stream(token)).pipe(
      Effect.forkChild,
    );
    yield* TestClock.adjust("25 hours");
    assert.deepEqual(yield* orchestrator.listActiveGuestShares(), []);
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
        "type" | "status" | "input" | "output" | "savedOutputPath"
      >
    | Pick<
        Extract<OrchestrationV2TurnItem, { type: "approval_request" }>,
        "type" | "status" | "requestId" | "requestKind" | "proposedDiff" | "prompt"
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
    const { guestShares, token } = yield* shareThread;
    const command = yield* writeItem("item:command", {
      type: "command_execution",
      status: "completed",
      input: "ls /work/src",
      output: "/work/src/auth.ts\n",
      savedOutputPath: "/home/private/tool-results/log.txt",
    });

    const detail = (yield* guestShares.item(token, command)).item;
    assert.deepInclude(detail, {
      input: "ls /work/src",
      output: "/work/src/auth.ts\n",
      savedOutputPath: null,
    });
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
      const change = (yield* guestShares.item(token, id)).item;
      assert.deepInclude(change, { type: "file_change", fileName });
      assert.doesNotHaveAnyKeys(change, ["diffStr", "oldStr", "newStr"]);
    }
    const frames = Array.from(
      yield* Stream.runCollect(yield* guestShares.commandOutput(token, command)),
    );
    assert.deepEqual(frames, [
      {
        kind: "replace",
        text: "/work/src/auth.ts\n",
        savedOutputPath: null,
        truncated: false,
        running: false,
      },
    ]);
    // Only with the link's token, and only for an item of this thread.
    const refused: ReadonlyArray<Effect.Effect<unknown, GuestShareService.GuestShareAccessError>> =
      [
        guestShares.item("", command),
        guestShares.commandOutput("", command),
        guestShares.item(token, "item:elsewhere"),
      ];
    for (const request of refused) {
      assert.isTrue(Exit.isFailure(yield* Effect.exit(request)));
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives the guest a failed edit without the text it tried to write", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const failedEdit = (id: string) =>
      writeItem(id, {
        type: "file_change",
        status: "failed",
        fileName: "src/auth.ts",
        diffStr: "-const token = 1;\n+const token = 2;\n",
      });
    const before = yield* failedEdit("item:failed-before");

    const events = yield* guestShares.stream(token);
    const during = yield* failedEdit("item:failed-during");
    const detail = (yield* guestShares.item(token, before)).item;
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

const remoteChild = {
  environmentId: EnvironmentId.make("environment:PRIVATE-remoteChild"),
  threadId: ThreadId.make("thread:PRIVATE-remoteChild"),
  label: "PRIVATE-remoteChild",
  title: "PRIVATE-remoteTitle",
};
const remoteSubagentItem = (nodeId: string) => ({
  type: "subagent" as const,
  subagentId: NodeId.make(nodeId),
  origin: "app_owned" as const,
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: instanceId,
  childThreadId: null,
  remoteChild,
  prompt: "Check the build",
  result: "It passed",
});
const remoteSubagent = (nodeId: string, runId: RunId, now: DateTime.Utc) => ({
  id: NodeId.make(nodeId),
  threadId,
  runId,
  parentNodeId: NodeId.make("node:root"),
  origin: "app_owned" as const,
  createdBy: "agent" as const,
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: instanceId,
  providerThreadId: null,
  childThreadId: null,
  remoteChild,
  openQuestionRequestIds: [RuntimeRequestId.make("request:PRIVATE-openQuestion")],
  remoteLaunch: {
    environmentId: EnvironmentId.make("environment:PRIVATE-remoteLaunch"),
    label: "PRIVATE-remoteLaunch",
    linkedAt: "2026-01-01T00:00:00.000Z",
    requestNamespace: "namespace",
    key: "key",
    projectId: ProjectId.make("project:PRIVATE-remoteLaunch"),
    title: "PRIVATE-remoteLaunchTitle",
    completionWake: "always" as const,
  },
  workflow: {
    runHandles: { transcriptDir: "/home/PRIVATE-transcripts", scriptPath: "/home/PRIVATE-script" },
    phases: [],
    agents: [],
  },
  nativeTaskRef: null,
  prompt: "Check the build",
  title: null,
  model: null,
  status: "completed" as const,
  result: "It passed",
  startedAt: now,
  completedAt: now,
  updatedAt: now,
});

it.effect("names no other thread, machine or host file in anything a guest reads", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const eventSink = yield* EventSink.EventSinkV2;
    const runId = yield* ownerRun;
    const now = yield* DateTime.now;
    const { thread, runs, providerThreads } = yield* orchestrator.getThreadRecords(threadId, [
      "runs",
      "providerThreads",
    ]);
    const run = runs[0]!;
    const reference = (field: string) => ({
      threadId: ThreadId.make(`thread:PRIVATE-${field}`),
      environmentId: EnvironmentId.make(`environment:PRIVATE-${field}`),
      title: `PRIVATE-${field}`,
    });
    const notification = (label: string) => ({
      source: {
        kind: "system" as const,
        launchedThreadId: ThreadId.make("thread:PRIVATE-launchedThreadId"),
      },
      outcome: "completed" as const,
      summary: `Linked PRIVATE-machine for ${label}`,
      machine: "PRIVATE-machine",
      threads: [reference("threads")],
    });
    const opens = { openedAt: 1, score: 1, picks: [{ query: "PRIVATE-search", at: 1 }] };
    const sender = {
      senderThreadId: ThreadId.make("thread:PRIVATE-senderThreadId"),
      linkedSender: reference("linkedSender"),
    };
    const itemBase = {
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
    const write = (label: string, firstOrdinal: number) => {
      const eventBase = {
        threadId,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: instanceId,
        occurredAt: now,
      };
      const messageId = MessageId.make(`message:${label}`);
      const items = [
        {
          type: "user_message",
          messageId,
          text: `Sent ${label}`,
          createdBy: "agent",
          creationSource: "mcp",
          inputIntent: "turn_start",
          attachments: [],
          ...sender,
        },
        { type: "notification", ...notification(label) },
        {
          type: "user_input_request",
          requestId: RuntimeRequestId.make(`request:${label}`),
          questions: [],
          answeredBy: reference("answeredBy"),
        },
        {
          type: "run_interrupt_request",
          message: `Stopped ${label}`,
          stoppedBy: reference("stoppedBy"),
        },
        remoteSubagentItem(`node:${label}`),
        {
          type: "system_notice",
          message: "You wrote to PRIVATE-captainTitle",
          captainThread: {
            threadId: ThreadId.make("thread:PRIVATE-captainThread"),
            title: "PRIVATE-captainTitle",
            taken: true,
            told: false,
            said: "PRIVATE-said",
          },
        },
        {
          type: "command_execution",
          input: `ls ${label}`,
          output: "preview",
          savedOutputPath: "/home/PRIVATE-savedOutputPath/log.txt",
        },
      ].map(
        (fields, index) =>
          ({
            ...itemBase,
            id: TurnItemId.make(`item:${label}:${fields.type}`),
            ordinal: firstOrdinal + index,
            ...fields,
          }) as OrchestrationV2TurnItem,
      );
      return eventSink
        .write({
          events: [
            {
              ...eventBase,
              id: EventId.make(`event:thread:${label}`),
              type: "thread.metadata-updated",
              payload: {
                ...thread,
                markDoneOnMerge: { "example.test/PRIVATE-owner/repo#1": false },
                launchedFrom: reference("launchedFrom"),
                movedSubagentBranches: [GitRefName.make("PRIVATE-branch")],
                opens,
                delegatedFrom: reference("delegatedFrom"),
                takenOver: {
                  at: DateTime.formatIso(now),
                  lineage: {
                    ...thread.lineage,
                    parentThreadId: ThreadId.make("thread:PRIVATE-takenOver"),
                  },
                },
                linkedThreads: [
                  {
                    ...reference("linkedThreads"),
                    claimId: "PRIVATE-claim",
                    label: "PRIVATE-linkedLabel",
                    modelSelection: thread.modelSelection,
                  },
                ],
                linkOrigin: { sessionId: "PRIVATE-session", label: "PRIVATE-linkOrigin" },
                workflowRun: {
                  environmentId: EnvironmentId.make("environment:PRIVATE-workflow"),
                  runId: "PRIVATE-workflowRun",
                  workflow: "PRIVATE-workflow",
                  step: "step",
                },
                handoff: {
                  state: "failed",
                  handoffId: "handoff",
                  environmentId: EnvironmentId.make("environment:PRIVATE-handoff"),
                  label: "PRIVATE-handoff",
                  lastError: "PRIVATE-handoffError",
                },
              },
            },
            {
              ...eventBase,
              id: EventId.make(`event:visit:${label}`),
              type: "thread.visit-recorded",
              payload: { lastVisitedAt: now, opens },
            },
            {
              ...eventBase,
              id: EventId.make(`event:session:${label}`),
              type: "provider-session.attached",
              payload: {
                id: providerThreads[0]!.providerSessionId!,
                driver: eventBase.driver,
                providerInstanceId: instanceId,
                status: "ready",
                cwd: "/home/PRIVATE-sessionFolder",
                model: null,
                capabilities: CodexProviderCapabilities,
                extensionStatuses: [],
                createdAt: now,
                updatedAt: now,
                lastError: null,
              },
            },
            {
              ...eventBase,
              id: EventId.make(`event:run:${label}`),
              type: "run.updated",
              runId,
              payload: {
                ...run,
                restartNoteRead: true,
                workspacePreparation: {
                  type: "worktree",
                  baseRef: "main",
                  repositories: [{ path: "/home/PRIVATE-repository" }],
                },
              },
            },
            {
              ...eventBase,
              id: EventId.make(`event:subagent:${label}`),
              type: "subagent.updated",
              payload: remoteSubagent(`node:${label}`, runId, now),
            },
            {
              ...eventBase,
              id: EventId.make(`event:scope:${label}`),
              type: "checkpoint-scope.created",
              payload: {
                id: CheckpointScopeId.make(`scope:${label}`),
                threadId,
                runId,
                nodeId: NodeId.make(`node:${label}`),
                parentScopeId: null,
                providerThreadId: null,
                kind: "manual",
                ordinalWithinParent: 0,
                advancesAppRunCount: false,
                cwd: "/home/PRIVATE-cwd",
                repositoryPath: "/home/PRIVATE-repositoryPath",
                label: "docs",
                createdAt: now,
              },
            },
            {
              ...eventBase,
              id: EventId.make(`event:message:${label}`),
              type: "message.updated",
              payload: {
                id: messageId,
                threadId,
                runId,
                nodeId: null,
                role: "user",
                createdBy: "agent",
                creationSource: "mcp",
                text: `Your steer to thread PRIVATE-messageText was not read.`,
                attachments: [],
                streaming: false,
                createdAt: now,
                updatedAt: now,
                notification: notification(label),
                ...sender,
              },
            },
            ...items.map((payload) => ({
              ...eventBase,
              id: EventId.make(`event:${payload.id}`),
              type: "turn-item.updated" as const,
              payload,
            })),
          ],
        })
        .pipe(Effect.as(items.map(({ id }) => id)));
    };

    const before = yield* write("before", 10);
    const events = yield* guestShares.stream(token);
    const during = yield* write("during", 20);
    const details = yield* Effect.forEach([...before, ...during], (id) =>
      guestShares.item(token, id),
    );
    const output = yield* Stream.runCollect(
      yield* guestShares.commandOutput(token, before.at(-1)!),
    );
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-after-private-fields"),
      threadId,
    });

    yield* eventSink.write({
      events: [
        {
          id: EventId.make("event:run-done"),
          type: "run.updated",
          threadId,
          runId,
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
      sourcePoint: { type: "run", runId },
      createdBy: "user",
      creationSource: "web",
    });
    const fork = yield* guestShares.create({ threadId: forkId });
    // Rows a fork inherits reach its guest only as visible items.
    const inherited = JSON.stringify(
      Array.from(
        yield* Stream.runCollect(Stream.take(yield* guestShares.stream(tokenOf(fork.url)), 2)),
      ),
    );
    for (const id of before) assert.include(inherited, id);

    const received = JSON.stringify(Array.from(yield* Stream.runCollect(events)));
    for (const id of [...before, ...during]) assert.include(received, id);
    for (const label of ["before", "during"]) {
      assert.include(received, `Linked another machine for ${label}`);
      assert.include(received, `message:${label}`);
    }
    assert.include(received, '"cwd":"workspace"');
    const read = `${received}${inherited}${JSON.stringify(details)}${JSON.stringify(Array.from(output))}`;
    assert.notInclude(read, "restartNoteRead");
    assert.deepEqual([...new Set(read.match(/PRIVATE-\w+/g) ?? [])], []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("shows what an edit changes only over a link that lets its guest send", () =>
  Effect.gen(function* () {
    const { guestShares, token } = yield* shareThread;
    const patch =
      "--- a/auth.ts\n+++ b/auth.ts\n@@ -1 +1 @@\n-const token = 1;\n+const token = 2;\n";
    const edited = yield* writeItem("item:edited", {
      type: "file_change",
      status: "completed",
      fileName: "src/auth.ts",
      diffStr: patch,
    });
    const asked = yield* writeItem("item:asked", {
      type: "approval_request",
      status: "waiting",
      requestId: RuntimeRequestId.make("request:edit"),
      requestKind: "file-change",
      proposedDiff: patch,
    });
    // Grok Build writes the edit into the prompt.
    const askedInPrompt = yield* writeItem("item:asked-in-prompt", {
      type: "approval_request",
      status: "waiting",
      requestId: RuntimeRequestId.make("request:edit-in-prompt"),
      requestKind: "file-change",
      prompt: `src/session.ts\n\n${patch}`,
    });
    // Pi writes its whole tool input there.
    const askedAsJson = yield* writeItem("item:asked-as-json", {
      type: "approval_request",
      status: "waiting",
      requestId: RuntimeRequestId.make("request:edit-as-json"),
      requestKind: "file-change",
      prompt: '{\n  "path": "src/pi.ts",\n  "content": "const token = 3;"\n}',
    });
    // Codex lists one file on each line.
    const askedForFiles = yield* writeItem("item:asked-for-files", {
      type: "approval_request",
      status: "waiting",
      requestId: RuntimeRequestId.make("request:edit-files"),
      requestKind: "file-change",
      prompt: "src/one.ts\nsrc/two.ts",
    });
    const read = (link: string) =>
      Effect.forEach([edited, asked, askedInPrompt, askedAsJson, askedForFiles], (id) =>
        guestShares.item(link, id),
      ).pipe(Effect.map((details) => JSON.stringify(details.map(({ item }) => item))));
    const viewed = yield* read(token);
    assert.include(viewed, "src/auth.ts");
    assert.include(viewed, '"prompt":"src/session.ts"');
    assert.include(viewed, '"prompt":"src/one.ts\\nsrc/two.ts"');
    assert.notInclude(viewed, "const token");

    const { url } = yield* guestShares.create({ threadId, access: "send" });
    const [change, approval, approvalInPrompt] = JSON.parse(yield* read(tokenOf(url)));
    assert.equal(change.diffStr, patch);
    assert.equal(approval.proposedDiff, patch);
    assert.include(approvalInPrompt.prompt, patch);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives the guest of a captain what its chat shows, never its other threads", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    yield* writeItem("item:before", {
      type: "command_execution",
      status: "completed",
      input: "ls before",
    });
    yield* TestClock.adjust("1 minute");
    // The command waits for the turn that `writeItem` left open.
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
    const now = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make("event:captain-on"),
          type: "thread.metadata-updated",
          threadId,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            ...thread,
            captain: { promotedAt: DateTime.formatIso(now), status: "PRIVATE-status" },
          },
        },
      ],
    });
    const otherThreadId = ThreadId.make("thread:taken-over");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create:taken-over"),
      threadId: otherThreadId,
      projectId: ProjectId.make("project:guest-share-service"),
      title: "PRIVATE-taken-over",
      modelSelection: { instanceId, model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("taken-over-message"),
      threadId: otherThreadId,
      messageId: MessageId.make("message:taken-over"),
      text: "PRIVATE-message",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const work = (label: string) =>
      Effect.all([
        writeItem(`item:${label}:hidden`, {
          type: "dynamic_tool",
          status: "completed",
          toolName: "mcp__supaterm__supaterm_thread_send",
          input: { threadId: otherThreadId, message: "PRIVATE-instructions" },
          output: { title: "PRIVATE-thread" },
        }),
        writeItem(`item:${label}:sent`, {
          type: "dynamic_tool",
          status: "completed",
          toolName: "mcp__supaterm__message_user",
          input: { message: `All done ${label}` },
          output: { sentMessage: `All done ${label}` },
        }),
      ]);
    const [hidden, sent] = yield* work("first");
    const events = yield* guestShares.stream(token);
    yield* orchestrator.dispatch({
      type: "thread.captain.assign",
      commandId: CommandId.make("captain:assign"),
      threadId: otherThreadId,
      captainThreadId: threadId,
    });
    yield* work("second");
    assert.equal((yield* Effect.flip(guestShares.item(token, hidden))).reason, "unavailable");
    yield* guestShares.item(token, sent);
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-captain-share"),
      threadId,
    });
    const received = JSON.stringify(Array.from(yield* Stream.runCollect(events)));
    for (const shown of ["ls before", "All done first", "All done second"]) {
      assert.include(received, shown);
    }
    assert.include(received, "Took over another thread");
    assert.deepEqual([...new Set(received.match(/PRIVATE-\w+/g) ?? [])], []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("leads the guest of a captain past hidden work to what its chat shows", () =>
  Effect.gen(function* () {
    const { orchestrator, guestShares, token } = yield* shareThread;
    const runId = yield* ownerRun;
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
    const now = yield* DateTime.now;
    const event = { threadId, providerInstanceId: instanceId, occurredAt: now };
    const turnItem = (id: string, ordinal: number, payload: object) => ({
      ...event,
      id: EventId.make(`event:${id}`),
      type: "turn-item.updated" as const,
      driver: ProviderDriverKind.make("codex"),
      payload: {
        id: TurnItemId.make(id),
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
        ...payload,
      } as OrchestrationV2TurnItem,
    });
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          ...event,
          id: EventId.make("event:captain-on"),
          type: "thread.metadata-updated" as const,
          payload: { ...thread, captain: { promotedAt: DateTime.formatIso(now) } },
        },
        turnItem("item:question", 1, {
          type: "user_message",
          messageId: MessageId.make("message:question"),
          text: "Is it released?",
          createdBy: "user",
          creationSource: "web",
          inputIntent: "turn_start",
          attachments: [],
        }),
        turnItem("item:answer", 2, {
          type: "dynamic_tool",
          toolName: "mcp__supaterm__message_user",
          input: { message: "It is out" },
          output: { sentMessage: "It is out" },
        }),
        ...Array.from({ length: 600 }, (_, index) =>
          turnItem(`item:hidden-${index}`, index + 3, {
            type: "dynamic_tool",
            toolName: "mcp__supaterm__supaterm_thread_read",
            input: {},
            output: {},
          }),
        ),
      ],
    });

    const [, opening] = Array.from(
      yield* Stream.runCollect(Stream.take(yield* guestShares.stream(token), 2)),
    );
    if (opening?.type !== "thread" || opening.item.kind !== "snapshot") {
      return assert.fail("Expected the thread snapshot second.");
    }
    assert.isTrue(opening.item.hasMoreHistory);
    let cursor = opening.item.historyCursor ?? null;
    const shown: Array<string> = [];
    const received: Array<string> = [JSON.stringify(opening)];
    while (cursor !== null) {
      received.push(Buffer.from(cursor, "base64url").toString("utf8"));
      const page: OrchestrationV2ThreadHistoryPage = yield* guestShares.history(token, cursor);
      shown.unshift(...page.items.map((row) => row.sourceItemId));
      received.push(JSON.stringify(page));
      assert.equal(page.hasMoreHistory, page.nextCursor !== null);
      cursor = page.nextCursor;
    }
    assert.deepEqual(shown.slice(-2), ["item:question", "item:answer"]);
    assert.notInclude(received.join("\n"), "item:hidden");
    assert.equal(
      (yield* Effect.flip(guestShares.history(token, "not-a-cursor"))).reason,
      "unavailable",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("pages the guest back through turns older than the stream's snapshot", () =>
  Effect.gen(function* () {
    const { guestShares, token } = yield* shareThread;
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
        {
          id: EventId.make("event:old-subagent"),
          type: "subagent.updated" as const,
          threadId,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: remoteSubagent("node:old-subagent", runId, now),
        },
        turnItem("item:old-subagent", 0, remoteSubagentItem("node:old-subagent")),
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
      yield* Stream.runCollect(Stream.take(yield* guestShares.stream(token), 2)),
    );
    if (opening?.type !== "thread" || opening.item.kind !== "snapshot") {
      return assert.fail("Expected the thread snapshot second.");
    }
    const ids = (rows: ReadonlyArray<{ readonly sourceItemId: string }>) =>
      rows.map((row) => row.sourceItemId);
    assert.notInclude(ids(opening.item.projection.visibleTurnItems), "item:old-image");
    let cursor = opening.item.historyCursor ?? null;
    assert.isNotNull(cursor);

    const older: Array<string> = [];
    const subagents: Array<string> = [];
    while (cursor !== null) {
      const page: OrchestrationV2ThreadHistoryPage = yield* guestShares.history(token, cursor);
      older.push(...ids(page.items));
      for (const { item } of page.items) assert.notProperty(item, "diffStr");
      subagents.push(...(page.subagents ?? []).map(({ id }) => id));
      assert.notInclude(JSON.stringify(page), "PRIVATE-");
      cursor = page.hasMoreHistory ? page.nextCursor : null;
    }
    assert.includeMembers(older, ["item:old-image", "item:old-edit", "item:old-subagent"]);
    assert.include(subagents, "node:old-subagent");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect.each(["thread.guest-share.close", "thread.archive"] as const)(
  "ends a running command's output on %s",
  (type) =>
    Effect.gen(function* () {
      const { orchestrator, guestShares, token } = yield* shareThread;
      const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
      const command = yield* writeItem("item:running", {
        type: "command_execution",
        status: "running",
        input: "ls /work/src",
        output: "before-close\n",
      });
      const opened = yield* Deferred.make<void>();
      const collecting = yield* (yield* guestShares.commandOutput(token, command)).pipe(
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
      assert.isTrue(Exit.isFailure(yield* Effect.exit(guestShares.commandOutput(token, command))));
    }).pipe(Effect.provide(layerTest)),
);

it.effect("ends a running command's output when the link expires, before the next recheck", () =>
  Effect.gen(function* () {
    const { guestShares, token } = yield* shareThread;
    const command = yield* writeItem("item:running", {
      type: "command_execution",
      status: "running",
      input: "ls /work/src",
      output: "before-expiry\n",
    });
    // Opening 10s after the share puts the 30s rechecks at 10s past each half minute, off the expiry.
    yield* TestClock.adjust("10 seconds");
    const opened = yield* Deferred.make<void>();
    const collecting = yield* (yield* guestShares.commandOutput(token, command)).pipe(
      Stream.tap(() => Deferred.succeed(opened, undefined)),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(opened);
    yield* TestClock.adjust(GUEST_SHARE_TTL_MS.day - 10_000 - 1);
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
    const { guestShares, token } = yield* sendingGuest(filesThreadId);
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
          token,
          { submissionId: submissionId(), text: "Look" },
          yield* uploadsOf(files),
        ),
      );
      assert.equal(error.reason, reason);
    }
    // Nothing is kept from a refused message.
    assert.deepEqual(yield* storedFiles, before);
    yield* TestClock.adjust("1 minute");

    const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const notes = docxFixture(docxParagraph("Available"));
    yield* guestShares.submit(
      token,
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
          name: "notes.docx",
          contentType: DOCX_MIME,
          bytes: notes,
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
        { type: "file", name: "notes.docx", mimeType: DOCX_MIME, sizeBytes: notes.length },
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
    assert.include(yield* (yield* FileSystem.FileSystem).readFileString(extracted), "Available");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("serves the shared thread's files to its guests, never another thread's", () =>
  Effect.gen(function* () {
    const ours = ThreadId.make("thread:guest-send-file");
    const theirs = ThreadId.make("thread:other-share");
    const { guestShares, token } = yield* sendingGuest(ours);
    const other = yield* sendingGuest(theirs);
    for (const [guestToken, name] of [
      [token, "a.png"],
      [other.token, "eve.png"],
    ] as const) {
      yield* guestShares.submit(
        guestToken,
        { submissionId: submissionId(), text: "See this" },
        yield* uploadsOf([png(name)]),
      );
    }
    const [ourFile] = yield* guestFilesOf(ours);
    const [theirFile] = yield* guestFilesOf(theirs);
    yield* guestShares.submit(token, { submissionId: submissionId(), text: "Unrelated" }, []);
    // Finding a file must not decode the rest of the thread: this row fails if it is decoded.
    const sql = yield* SqlClient.SqlClient;
    const setUnrelatedRole = (role: string) => sql`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = json_set(payload_json, '$.role', ${role})
      WHERE json_extract(payload_json, '$.text') = 'Unrelated'
    `;
    yield* setUnrelatedRole("unreadable");
    const served = yield* guestShares.attachment(token, ourFile!.id);
    assert.equal(served.attachment.mimeType, "image/png");
    for (const id of [theirFile!.id, "pending-missing"]) {
      const error = yield* Effect.flip(guestShares.attachment(token, id));
      assert.equal(error.reason, "unavailable");
    }
    yield* setUnrelatedRole("user");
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
    const { url } = yield* guestShares.create({ threadId: forkId });
    const token = tokenOf(url);

    assert.equal((yield* guestShares.attachment(token, inherited.id)).attachment.id, inherited.id);
    // The source's messages after the fork point are not part of the fork.
    assert.equal(
      (yield* Effect.flip(guestShares.attachment(token, later.id))).reason,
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
    const token = tokenOf(url);

    // The agent shows another screenshot in the fork itself.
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
      ],
    });

    for (const [itemId, path] of [
      ["item:agent-images", shot],
      ["item:agent-images", fileUrl],
      ["item:later-image", later],
    ] as const) {
      assert.deepStrictEqual(yield* guestShares.media(token, itemId, path), {
        path,
        mimeType: "image/png",
      });
    }
    for (const [itemId, path] of [
      ["item:agent-images", page],
      ["item:agent-images", unnamed],
      ["item:agent-images", later],
      ["item:guest-image", fromUser],
      ["item:missing", shot],
    ] as const) {
      assert.equal(
        (yield* Effect.flip(guestShares.media(token, itemId, path))).reason,
        "unavailable",
      );
    }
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
  const token = tokenOf(url);
  return { orchestrator, guestShares, token };
});

it.effect("runs each message a guest sends once, marked as a guest's for the agent", () =>
  Effect.gen(function* () {
    const sendThreadId = ThreadId.make("thread:guest-send");
    const { orchestrator, guestShares, token } = yield* sendingGuest(sendThreadId);
    const send = { submissionId: submissionId(), text: "Run the tests" };
    yield* guestShares.submit(token, send, []);
    // The same send again, after a reply that never arrived, starts nothing new.
    yield* guestShares.submit(token, send, []);

    const { messages, runs } = yield* orchestrator.getThreadRecords(sendThreadId, [
      "messages",
      "runs",
    ]);
    assert.lengthOf(runs, 1);
    const sent = messages.filter((message) => message.role === "user");
    assert.deepEqual(
      sent.map((message) => message.text),
      ["Sent through this thread's link:\n\nRun the tests"],
    );
    assert.deepInclude(sent[0]?.context?.guest, {
      guestMessageId: GuestMessageId.make(`${token.split(".")[0]}:${send.submissionId}`),
      name: "Share link",
      text: "Run the tests",
      direct: true,
    });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect.each([
  { started: "approval-required", steers: true },
  // The owner lowered the thread's mode while this turn ran.
  { started: "full-access", steers: false },
] as const)(
  "steers a turn that started in $started only when the thread still allows that",
  ({ started, steers }) =>
    Effect.gen(function* () {
      const steerThreadId = ThreadId.make(`thread:guest-steer-${started}`);
      const { orchestrator, guestShares, token } = yield* sendingGuest(steerThreadId);
      yield* guestShares.submit(token, { submissionId: submissionId(), text: "First" }, []);
      const { runs, attempts, providerThreads } =
        yield* orchestrator.getThreadProjection(steerThreadId);
      const [run, attempt, providerThread] = [runs[0]!, attempts[0]!, providerThreads[0]!];
      const now = yield* DateTime.now;
      const providerSessionId = ProviderSessionId.make(`session:guest-steer-${started}`);
      const base = { threadId: steerThreadId, occurredAt: now };
      const eventSink = yield* EventSink.EventSinkV2;
      yield* eventSink.write({
        events: [
          {
            ...base,
            id: EventId.make(`session:${started}`),
            type: "provider-session.attached",
            payload: {
              id: providerSessionId,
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
          },
          {
            ...base,
            id: EventId.make(`provider-thread:${started}`),
            type: "provider-thread.updated",
            payload: { ...providerThread, providerSessionId },
          },
          {
            ...base,
            id: EventId.make(`run:${started}`),
            type: "run.updated",
            payload: { ...run, status: "running", startedAt: now },
          },
          {
            ...base,
            id: EventId.make(`attempt:${started}`),
            type: "run-attempt.updated",
            payload: {
              ...attempt,
              status: "running",
              startedAt: now,
              startedModes: { runtimeMode: started },
            },
          },
          {
            ...base,
            id: EventId.make(`turn:${started}`),
            type: "provider-turn.updated",
            payload: {
              id: ProviderTurnId.make(`turn:guest-steer-${started}`),
              providerThreadId: providerThread.id,
              nodeId: run.rootNodeId!,
              runAttemptId: attempt.id,
              nativeTurnRef: null,
              ordinal: 1,
              status: "running",
              startedAt: now,
              completedAt: null,
            },
          },
        ],
      });
      const second = yield* Effect.exit(
        guestShares.submit(token, { submissionId: submissionId(), text: "Second" }, []),
      );
      // No provider process runs here, so a steer fails where a waiting message is taken.
      assert.equal(Exit.isFailure(second), steers);
      const after = yield* orchestrator.getThreadRecords(steerThreadId, ["runs"]);
      assert.deepEqual(
        after.runs.map(({ status }) => status),
        steers ? ["running"] : ["running", "queued"],
      );
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("keeps a steer the agent did not take the guest's when it is sent again", () =>
  Effect.gen(function* () {
    const steerThreadId = ThreadId.make("thread:guest-steer-again");
    const { orchestrator, guestShares, token } = yield* sendingGuest(steerThreadId);
    yield* guestShares.submit(token, { submissionId: submissionId(), text: "$review this" }, []);
    const read = orchestrator.getThreadRecords(steerThreadId, ["messages", "runs"]);
    const { messages, runs } = yield* read;
    const [message] = messages;
    const [run] = runs;
    if (message?.context?.guest === undefined || run === undefined) {
      return assert.fail("Expected the guest's message and its run.");
    }
    const { guest } = message.context;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("command:steer-again"),
      threadId: steerThreadId,
      messageId: message.id,
      steerFollowUpOfRunId: run.id,
      text: message.text,
      context: { version: 1, records: [], guest: { ...guest, text: "Forged" } },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
    });
    const again = yield* read;
    assert.deepEqual(again.messages.find(({ id }) => id === message.id)?.context?.guest, guest);
    // Still the link's, so ending the link still withdraws it.
    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-steer-again"),
      threadId: steerThreadId,
    });
    assert.equal((yield* read).runs.at(-1)?.status, "cancelled");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("ends a link that lets its guest send when the thread's permission mode rises", () =>
  Effect.gen(function* () {
    const raisedThreadId = ThreadId.make("thread:guest-send-raised");
    const { orchestrator, guestShares, token } = yield* sendingGuest(raisedThreadId);
    const events = yield* guestShares.stream(token);
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("raise-mode"),
      threadId: raisedThreadId,
      runtimeMode: "full-access",
    });
    // The guest's open page ends with the link, not at its next access check.
    assert.equal(Array.from(yield* Stream.runCollect(events)).at(-1)?.type, "ended");
    assert.isNull((yield* orchestrator.getThreadRecords(raisedThreadId, [])).thread.guestShare);
    assert.equal((yield* Effect.flip(guestShares.checkSender(token))).reason, "inactive");

    const loweredThreadId = ThreadId.make("thread:guest-send-lowered");
    const lowered = yield* sendingGuest(loweredThreadId, "full-access");
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("lower-mode"),
      threadId: loweredThreadId,
      runtimeMode: "approval-required",
    });
    yield* guestShares.checkSender(lowered.token);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("cancels a guest's waiting messages when its link ends and leaves running work", () =>
  Effect.gen(function* () {
    const endedThreadId = ThreadId.make("thread:guest-send-ended");
    const { orchestrator, guestShares, token } = yield* sendingGuest(endedThreadId);
    yield* guestShares.submit(token, { submissionId: submissionId(), text: "First" }, []);
    yield* guestShares.submit(token, { submissionId: submissionId(), text: "Second" }, []);
    const runStatuses = orchestrator
      .getThreadRecords(endedThreadId, ["runs"])
      .pipe(Effect.map(({ runs }) => runs.map((run) => run.status)));
    const [running, waiting] = yield* runStatuses;
    assert.equal(waiting, "queued");
    assert.notEqual(running, "queued");

    // Only by its own link: another link's token leaves the message waiting.
    const withdrawn = submissionId();
    yield* guestShares.submit(token, { submissionId: withdrawn, text: "Third" }, []);
    const request = { messageId: GuestMessageId.make(`${token.split(".")[0]}:${withdrawn}`) };
    const other = yield* sendingGuest(ThreadId.make("thread:guest-send-other"));
    yield* guestShares.cancel(other.token, request);
    assert.deepEqual(yield* runStatuses, [running, "queued", "queued"]);
    yield* guestShares.cancel(token, request);
    assert.deepEqual(yield* runStatuses, [running, "queued", "cancelled"]);

    yield* orchestrator.dispatch({
      type: "thread.guest-share.close",
      commandId: CommandId.make("close-sending-share"),
      threadId: endedThreadId,
    });
    assert.deepEqual(yield* runStatuses, [running, "cancelled", "cancelled"]);

    // A link that runs out changes no record, so its waiting message is dropped when its turn comes.
    const expiredThreadId = ThreadId.make("thread:guest-send-expired");
    const expired = yield* sendingGuest(expiredThreadId);
    yield* expired.guestShares.submit(
      expired.token,
      { submissionId: submissionId(), text: "A" },
      [],
    );
    yield* expired.guestShares.submit(
      expired.token,
      { submissionId: submissionId(), text: "B" },
      [],
    );
    const { runs } = yield* orchestrator.getThreadRecords(expiredThreadId, ["runs"]);
    const [first, second] = runs;
    if (first === undefined || second === undefined) return assert.fail("Expected two runs.");
    yield* TestClock.adjust(GUEST_SHARE_TTL_MS.day + 1);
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
    const { orchestrator, token } = yield* joinedGuest;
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
          shareId: GuestShareId.make(token.split(".")[0]!),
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
    const { orchestrator, guestShares, token } = yield* sendingGuest(actionsThreadId);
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
      guestShares.respond(token, { requestId: RuntimeRequestId.make(name), ...body });

    // A subagent's approval, and an approval answered as if it were a question, stay the owner's.
    assert.equal(
      (yield* Effect.flip(answer("inside", { decision: "accept" }))).reason,
      "unavailable",
    );
    assert.equal((yield* Effect.flip(answer("own", { answers: {} }))).reason, "unavailable");
    assert.equal((yield* request("own"))?.status, "pending");
    yield* answer("own", { decision: "accept" });
    assert.deepInclude(yield* request("own"), { status: "resolved", decision: "accept" });

    yield* guestShares.submit(token, { submissionId: submissionId(), text: "Run the tests" }, []);
    const { runs } = yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"]);
    const run = runs[0];
    if (run === undefined) return assert.fail("Expected the guest's run.");
    yield* guestShares.stop(token, { runId: run.id });
    const stopped = (yield* orchestrator.getThreadRecords(actionsThreadId, ["runs"])).runs[0];
    assert.notInclude(["queued", "preparing", "running"], stopped?.status);
    // The page can ask again after the run ended.
    yield* guestShares.stop(token, { runId: run.id });

    // A guest who may only view gets none of it.
    const viewing = yield* joinedGuest;
    for (const refused of [
      viewing.guestShares.submit(
        viewing.token,
        { submissionId: submissionId(), text: "Run it" },
        [],
      ),
      viewing.guestShares.stop(viewing.token, { runId: run.id }),
      viewing.guestShares.respond(viewing.token, {
        requestId: RuntimeRequestId.make("inside"),
        decision: "accept",
      }),
      viewing.guestShares.holdQuestion(viewing.token, {
        requestId: RuntimeRequestId.make("inside"),
      }),
      viewing.guestShares.cancel(viewing.token, { messageId: GuestMessageId.make("any") }),
      viewing.guestShares.skills(viewing.token),
    ]) {
      assert.equal((yield* Effect.flip(refused)).reason, "unavailable");
    }
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("slows a guest who acts faster than a person would, and only that guest", () =>
  Effect.gen(function* () {
    const { guestShares, token } = yield* sendingGuest(ThreadId.make("thread:guest-pace"));
    const as = (id: string) =>
      guestShares.stop(token, { runId: RunId.make("run:none") }).pipe(
        Effect.catch((error) => Effect.succeed(error.reason)),
        Effect.map((reason) => (reason === "too_fast" ? reason : "admitted")),
        Effect.provideService(GuestCaller, id),
      );
    const outcomes = yield* Effect.forEach(Array.from({ length: 7 }), () => as("one"));
    assert.deepEqual(outcomes, [...Array.from({ length: 6 }, () => "admitted"), "too_fast"]);
    assert.equal(yield* as("two"), "admitted");
    yield* TestClock.adjust("10 seconds");
    assert.equal(yield* as("one"), "admitted");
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
      makeLayerTest({
        organization: "Example",
        lockedSettings: [],
        limits: { clients: ["desktop", "local-browser"] },
      }),
    ),
  ),
);
