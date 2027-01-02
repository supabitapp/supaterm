import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  AuthSessionId,
  RpcClientId,
  EventId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  TurnItemId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { MilestoneId } from "@supaterm/contracts/milestones";
import type { ClientActivityReportInput } from "@supaterm/contracts/background";
import type { OrchestrationV2DomainEvent } from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerConfig from "../config.ts";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { decrypt, openCompletion, openGroupedActivity } from "./testing/crypto.ts";
import { layerFromEvents, MobilePush } from "./MobilePush.ts";
import { makeRegistrations, type Registration } from "./registrations.ts";

const makeBackground = BackgroundPolicy.make().pipe(
  Effect.provideServiceEffect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make()),
);

// Start the lease sweep after the scene has advanced the clock from 1970.
const pushWithoutActivity = (events: Stream.Stream<OrchestrationV2DomainEvent>) =>
  layerFromEvents(events).pipe(
    Layer.provide(Layer.effect(BackgroundPolicy.BackgroundPolicy, makeBackground)),
  );

const dependencies = Layer.mergeAll(
  MilestoneHub.layer,
  ProjectionStore.layer,
  ProjectStore.layer,
  SessionStore.layer,
).pipe(
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(
    Layer.succeed(ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(EnvironmentId.make("test-environment")),
    }),
  ),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-push-test-" })),
  Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

it.effect(
  "binds the encrypted test alert to the paired session and stops when it loses access",
  () => {
    const phone = new Uint8Array(32).fill(3);
    const installation = "ab".repeat(32);
    const sent: Request[] = [];
    return Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const { sessionId } = yield* sessions.issue({ subject: "paired mobile" });
      const service = yield* MobilePush;
      const status = yield* service.configure(sessionId, { action: "status" });
      const keys = pushKeys(phone, status.publicKey, installation);
      yield* service.configure(sessionId, {
        action: "enable",
        installation,
        gateway: "preview",
        publicKey: pushPublicKey(phone),
      });
      const filtered = yield* service.configure(sessionId, {
        action: "enable",
        gateway: "preview",
        installation,
        publicKey: pushPublicKey(phone),
        onlyWhenNeeded: true,
      });
      assert.isTrue(filtered.onlyWhenNeeded);
      assert.isTrue((yield* service.configure(sessionId, { action: "status" })).onlyWhenNeeded);
      const registration = { action: "enable", gateway: "preview", installation } as const;
      const quiet = { ...registration, publicKey: pushPublicKey(phone), alerts: false };
      assert.isFalse((yield* service.configure(sessionId, quiet)).alerts);
      const rolledBack = { ...registration, publicKey: pushPublicKey(phone), clientRevision: 2 };
      assert.isTrue((yield* service.configure(sessionId, rolledBack)).alerts);
      yield* service.configure(AuthSessionId.make("another"), { action: "test" }).pipe(Effect.flip);
      yield* service.configure(sessionId, { action: "test" });
      assert.strictEqual(sent.length, 1);
      const request = sent[0]!;
      assert.strictEqual(request.url, "https://push-staging.supaterm.com/v1/send");
      assert.strictEqual(request.headers.get("Authorization"), "Bearer " + keys.sender);
      const body = yield* Effect.promise(() => request.json());
      assert.deepStrictEqual(Object.keys(body).sort(), [
        "ciphertext",
        "eventId",
        "expiresAt",
        "installation",
      ]);
      assert.strictEqual((yield* Effect.promise(() => decrypt(keys, body))).kind, "test");
      const channel = "a".repeat(43);
      const bind = service.configure(sessionId, {
        action: "activity",
        publicKey: pushPublicKey(phone),
        channel,
        activityFormat: "grouped-v2",
      });
      yield* bind;
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(sent.length, 2);
      const ending = sent[1]!;
      assert.strictEqual(ending.url, "https://push-staging.supaterm.com/v1/live");
      const snapshot = yield* Effect.promise(() => ending.json());
      assert.strictEqual(snapshot.channel, channel);
      assert.strictEqual(snapshot.phase, "end");
      assert.notStrictEqual(snapshot.ciphertext, body.ciphertext);
      const decoded = yield* Effect.promise(() => openGroupedActivity(keys, channel, snapshot));
      assert.strictEqual(decoded.kind, "end");
      yield* bind;
      yield* TestClock.adjust("7 seconds");
      assert.strictEqual(sent.length, 2);
      yield* TestClock.adjust("6 seconds");
      assert.strictEqual(sent.length, 3);
      assert.strictEqual(sent[2]!.url, ending.url);
      yield* bind;
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(sent.length, 3);
      yield* service.configure(sessionId, {
        action: "activity",
        publicKey: pushPublicKey(phone),
        channel: null,
      });
      yield* bind;
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(sent.length, 4);
      const replacement = yield* sessions.issue({ subject: "paired again" });
      yield* service.configure(replacement.sessionId, {
        action: "enable",
        installation,
        gateway: "preview",
        publicKey: pushPublicKey(phone),
      });
      assert.isFalse((yield* service.configure(sessionId, { action: "status" })).enabled);
      yield* sessions.revoke(replacement.sessionId);
      yield* service.configure(replacement.sessionId, { action: "test" }).pipe(Effect.flip);
      assert.strictEqual(sent.length, 4);
      assert.isFalse(
        (yield* service.configure(replacement.sessionId, { action: "status" })).enabled,
      );
    }).pipe(
      Effect.provide(pushWithoutActivity(Stream.empty).pipe(Layer.provideMerge(dependencies))),
      Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return new Response(null, { status: sent.length === 2 ? 503 : 204 });
      }),
    );
  },
);

// Alert bookkeeping writes secrets mid-pass, and the test clock does not wait for a real disk.
function makeMemorySecrets(failFirstHold = false): ServerSecretStore.ServerSecretStore["Service"] {
  const stored = new Map<string, Uint8Array>();
  const set = (name: string, value: Uint8Array) =>
    Effect.suspend(() => {
      if (failFirstHold && name === "mobile-push-held-v1") {
        failFirstHold = false;
        return Effect.fail(
          new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "disk busy" }),
        );
      }
      return Effect.sync(() => void stored.set(name, value));
    });
  return {
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(stored.get(name))),
    set,
    create: set,
    getOrCreateRandom: (name, bytes) =>
      Effect.sync(() => {
        const value = stored.get(name) ?? new Uint8Array(bytes).fill(9);
        stored.set(name, value);
        return value;
      }),
    remove: (name) => Effect.sync(() => void stored.delete(name)),
  };
}

const memorySecrets = Layer.sync(ServerSecretStore.ServerSecretStore, makeMemorySecrets);

const seedWatchedRun = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  const at = DateTime.formatIso(now);
  const projectId = ProjectId.make("project:push");
  const threadId = ThreadId.make("thread:push");
  const runId = RunId.make("run:push");
  const providerInstanceId = ProviderInstanceId.make("codex");
  const modelSelection = { instanceId: providerInstanceId, model: "test" };
  yield* projects.apply({
    type: "project.created",
    aggregateKind: "project",
    aggregateId: projectId,
    sequence: 1,
    eventId: EventId.make("project"),
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    payload: {
      projectId,
      title: "App",
      workspaceRoot: "/app",
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
  const link = {
    host: "github.com",
    repository: "example/app",
    number: 7,
    url: "https://github.com/example/app/pull/7",
    source: "agent",
    linkedAt: at,
    snapshot: null,
    stack: null,
    watch: {
      startedAt: at,
      headSha: null,
      failedChecks: [],
      passed: false,
      passedChecks: [],
      remarksThrough: at,
      remarkIds: [],
      conflicting: false,
      wakes: 0,
      checksPending: true,
    },
  } as const;
  yield* store.apply({
    type: "thread.created",
    id: EventId.make("create"),
    threadId,
    occurredAt: now,
    payload: {
      id: threadId,
      projectId,
      createdBy: "user",
      creationSource: "web",
      title: "Watch checks",
      providerInstanceId,
      modelSelection,
      runtimeMode: "full-access",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      doneOverride: null,
      doneAt: null,
      lastVisitedAt: null,
      deletedAt: null,
      pullRequests: [link],
    },
  });
  const run = {
    type: "run.created",
    id: EventId.make("run"),
    threadId,
    runId,
    occurredAt: now,
    payload: {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make("message"),
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: now,
      startedAt: now,
      completedAt: now,
      checkpointId: null,
      contextHandoffId: null,
    },
  } satisfies OrchestrationV2DomainEvent;
  yield* store.apply(run);
  return { store, at, threadId, projectId, runId, link, run };
});

it.effect.each([
  { afterChecks: "ready", completions: 1, muted: false },
  { afterChecks: "ready", completions: 1, muted: true },
  { afterChecks: "resumed", completions: 0, muted: false },
  { afterChecks: "resumed and finished", completions: 1, muted: false },
  { afterChecks: "resumed after fast checks", completions: 0, muted: false },
] as const)(
  "keeps a watched PR live with $completions completions when $afterChecks (alerts muted: $muted)",
  ({ afterChecks, completions, muted }) =>
    Effect.gen(function* () {
      const events = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
      const sent: Request[] = [];
      yield* Effect.gen(function* () {
        const hub = yield* MilestoneHub.MilestoneHub;
        const service = yield* MobilePush;
        const { sessionId } = yield* (yield* SessionStore.SessionStore).issue({
          subject: "paired mobile",
        });
        const { store, at, threadId, projectId, runId, link, run } = yield* seedWatchedRun;
        const phone = new Uint8Array(32).fill(2);
        const publicKey = pushPublicKey(phone);
        const installation = "cd".repeat(32);
        const channel = "a".repeat(43);
        const enabled = yield* service.configure(sessionId, {
          action: "enable",
          publicKey,
          gateway: "preview",
          installation,
        });
        assert.isTrue(enabled.alerts);
        const keys = pushKeys(phone, enabled.publicKey, installation);
        yield* service.configure(sessionId, {
          action: "activity",
          publicKey,
          channel,
          activityFormat: "grouped-v2",
        });
        if (muted) {
          const quiet = yield* service.configure(sessionId, {
            action: "enable",
            publicKey,
            gateway: "preview",
            installation,
            alerts: false,
          });
          assert.isFalse(quiet.alerts);
        }
        const alerts = muted ? 0 : completions;
        const settled = {
          id: MilestoneId.make("completed"),
          type: "thread.run_settled",
          occurredAt: at,
          projectId,
          threadId,
          parentThreadId: null,
          actor: { type: "agent" },
          isSubagentChild: false,
          runId,
          outcome: "completed",
        } as const;
        yield* hub.publish(settled);
        yield* TestClock.adjust(
          afterChecks === "resumed after fast checks" ? "3 seconds" : "8 seconds",
        );
        const pushes = () => sent.filter((r) => r.url.endsWith("/send"));
        assert.lengthOf(pushes(), 0);
        const latestActivity = Effect.promise(async () => {
          const live = sent.findLast((r) => r.url.endsWith("/live"))!;
          const body = await live.clone().json();
          const activity = await openGroupedActivity(keys, channel, body);
          return { kind: activity.kind, status: activity.rows?.[0][3], urgent: body.urgent };
        });
        const initial = yield* latestActivity;
        assert.strictEqual(initial.status, "working");
        assert.isUndefined(initial.urgent);
        if (afterChecks === "ready") yield* TestClock.adjust("4 minutes");
        const released = {
          type: "thread.pull-request-link-updated",
          id: EventId.make("checks-finished"),
          threadId,
          occurredAt: yield* DateTime.now,
          payload: { ...link, watch: { ...link.watch, checksPending: false, passed: true } },
        } satisfies OrchestrationV2DomainEvent;
        yield* store.apply(released);
        yield* PubSub.publish(events, released);
        yield* TestClock.adjust(
          afterChecks === "resumed and finished" ? "500 millis" : "4 seconds",
        );
        assert.lengthOf(pushes(), 0);
        assert.strictEqual((yield* latestActivity).status, "working");
        if (afterChecks !== "ready") {
          const nextId = RunId.make("run:resumed");
          const startedAt = yield* DateTime.now;
          const resumed = {
            ...run,
            id: EventId.make("resumed"),
            runId: nextId,
            occurredAt: startedAt,
            payload: {
              ...run.payload,
              id: nextId,
              ordinal: 2,
              status: "running",
              requestedAt: startedAt,
              startedAt,
              completedAt: null,
            },
          } satisfies OrchestrationV2DomainEvent;
          yield* store.apply(resumed);
          yield* PubSub.publish(events, resumed);
          if (afterChecks === "resumed and finished") {
            for (let i = 0; i < 3; i++) {
              yield* TestClock.adjust("400 millis");
              yield* PubSub.publish(events, { ...resumed, type: "run.updated" });
            }
            yield* TestClock.adjust("400 millis");
            const completedAt = yield* DateTime.now;
            const finished = {
              ...resumed,
              type: "run.updated",
              id: EventId.make("finished"),
              occurredAt: completedAt,
              payload: { ...resumed.payload, status: "completed", completedAt },
            } satisfies OrchestrationV2DomainEvent;
            yield* store.apply(finished);
            yield* PubSub.publish(events, finished);
            yield* hub.publish({
              ...settled,
              id: MilestoneId.make("finished"),
              runId: nextId,
              occurredAt: DateTime.formatIso(completedAt),
            });
          }
        }
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(pushes(), alerts);
        const result = yield* latestActivity;
        assert.strictEqual(result.status, completions ? "completed" : "working");
        assert.strictEqual(result.urgent, completions ? true : undefined);
        yield* PubSub.publish(events, released);
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(pushes(), alerts);
        if (alerts) {
          const alert = yield* Effect.promise(async () => decrypt(keys, await pushes()[0]!.json()));
          assert.strictEqual(alert.kind, "completed");
          assert.strictEqual(alert.threadId, threadId);
        }
        if (completions) {
          yield* TestClock.adjust("6 minutes");
          assert.isUndefined((yield* latestActivity).urgent);
          yield* TestClock.adjust("9 minutes");
          yield* TestClock.adjust("6 seconds");
          assert.strictEqual((yield* latestActivity).kind, "end");
        }
      }).pipe(
        Effect.provide(
          pushWithoutActivity(Stream.fromPubSub(events)).pipe(Layer.provideMerge(dependencies)),
        ),
        Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
          sent.push(new Request(url, init));
          return new Response(null, { status: 204 });
        }),
      );
    }),
);

const registrationLayer = ServerSecretStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-push-retry-" })),
  Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

it.effect("retries unreadable push registrations before committing a new phone", () =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const first = {
      sessionId: AuthSessionId.make("first"),
      gateway: "preview",
      installation: "ab".repeat(32),
      publicKey: pushPublicKey(new Uint8Array(32).fill(1)),
    } as const;
    const second = {
      ...first,
      sessionId: AuthSessionId.make("second"),
      installation: "cd".repeat(32),
    };
    const initial = yield* makeRegistrations;
    yield* initial.put(first);
    let unreadable = true;
    const restarted = yield* makeRegistrations.pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, {
        ...secrets,
        get: (name) =>
          unreadable
            ? Effect.fail(
                new ServerSecretStore.SecretStoreReadError({ resource: name, cause: "offline" }),
              )
            : secrets.get(name),
      }),
    );
    assert.strictEqual((yield* Effect.flip(restarted.put(second))).reason, "unavailable");
    unreadable = false;
    yield* restarted.put(second);
    const reloaded = yield* makeRegistrations;
    assert.deepStrictEqual(Array.from((yield* reloaded.all).values()), [first, second]);
  }).pipe(Effect.provide(registrationLayer)),
);

it.effect("preserves corrupt push data and lets phones renew without losing valid rows", () =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const phone = {
      sessionId: AuthSessionId.make("paired"),
      gateway: "preview",
      installation: "ab".repeat(32),
      publicKey: pushPublicKey(new Uint8Array(32).fill(1)),
    } as const;
    const cases: Array<[string, Registration[]]> = [
      ["[", []],
      [JSON.stringify([phone, { sessionId: "broken" }]), [phone]],
    ];
    for (const [contents, expected] of cases) {
      const raw = new TextEncoder().encode(contents);
      yield* secrets.set("mobile-push-v1", raw);
      const registrations = yield* makeRegistrations;
      const current = yield* registrations.all;
      assert.deepStrictEqual([...current.values()], expected);
      assert.deepStrictEqual(yield* secrets.get("mobile-push-v1-corrupt"), Option.some(raw));
      const repaired = Option.getOrThrow(yield* secrets.get("mobile-push-v1"));
      assert.deepStrictEqual(JSON.parse(new TextDecoder().decode(repaired)), expected);
      yield* registrations.put(phone);
      const restarted = yield* makeRegistrations;
      assert.deepStrictEqual([...(yield* restarted.all).values()], [phone]);
      yield* restarted.remove(phone.sessionId);
      assert.strictEqual((yield* restarted.all).size, 0);
    }
  }).pipe(Effect.provide(registrationLayer)),
);

type Scene = {
  readonly publish: (
    event: OrchestrationV2DomainEvent,
  ) => Effect.Effect<void, ProjectionStore.ProjectionStoreV2Error>;
  readonly thread: (
    key: string,
    lineage?: { parent: ThreadId; creationSource: "mcp" | "provider"; sideChat?: boolean },
    captain?: true,
  ) => Effect.Effect<ThreadId, ProjectionStore.ProjectionStoreV2Error>;
  readonly run: (
    threadId: ThreadId,
    key: string,
    status: "running" | "completed" | "failed",
    started?: boolean,
    ordinal?: number,
  ) => Effect.Effect<void, ProjectionStore.ProjectionStoreV2Error>;
  readonly done: (
    threadId: ThreadId,
  ) => Effect.Effect<void, ProjectionStore.ProjectionStoreV2Error>;
};

const scene = Effect.gen(function* () {
  yield* TestClock.setTime(1_800_000_000_000);
  const events = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
  const projects = yield* ProjectStore.ProjectStoreV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const at = DateTime.formatIso(yield* DateTime.now);
  const projectId = ProjectId.make("project:scene");
  yield* projects.apply({
    type: "project.created",
    aggregateKind: "project",
    aggregateId: projectId,
    sequence: 1,
    eventId: EventId.make("project:scene"),
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    payload: {
      projectId,
      title: "App",
      workspaceRoot: "/app",
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
  const providerInstanceId = ProviderInstanceId.make("codex");
  const modelSelection = { instanceId: providerInstanceId, model: "test" };
  const created = new Map<
    ThreadId,
    Extract<OrchestrationV2DomainEvent, { type: "thread.created" }>["payload"]
  >();
  const publish: Scene["publish"] = (event) =>
    store.apply(event).pipe(Effect.andThen(PubSub.publish(events, event)), Effect.asVoid);
  const thread: Scene["thread"] = (key, lineage, captain) =>
    Effect.gen(function* () {
      const threadId = ThreadId.make(`thread:${key}`);
      const now = yield* DateTime.now;
      const payload = {
        id: threadId,
        projectId,
        createdBy: lineage ? ("agent" as const) : ("user" as const),
        creationSource: lineage?.creationSource ?? ("web" as const),
        title: key,
        providerInstanceId,
        modelSelection,
        runtimeMode: "full-access" as const,
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: lineage
          ? {
              rootThreadId: lineage.parent,
              parentThreadId: lineage.parent,
              relationshipToParent: lineage.sideChat ? null : ("subagent" as const),
              ...(lineage.sideChat ? { sideChat: true } : {}),
            }
          : { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        doneOverride: null,
        doneAt: null,
        lastVisitedAt: null,
        deletedAt: null,
        ...(captain ? { captain: { promotedAt: DateTime.formatIso(now) } } : {}),
      };
      created.set(threadId, payload);
      yield* publish({
        type: "thread.created",
        id: EventId.make(`create:${key}`),
        threadId,
        occurredAt: now,
        payload,
      });
      return threadId;
    });
  const run: Scene["run"] = (threadId, key, status, started = true, ordinal = 1) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const runId = RunId.make(`run:${key}`);
      yield* publish({
        type: status === "running" ? "run.created" : "run.updated",
        id: EventId.make(`run:${key}:${status}`),
        threadId,
        runId,
        occurredAt: now,
        payload: {
          id: runId,
          threadId,
          ordinal,
          providerInstanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make(`message:${key}`),
          rootNodeId: null,
          activeAttemptId: null,
          status,
          requestedAt: now,
          startedAt: started ? now : null,
          completedAt: status === "running" ? null : now,
          checkpointId: null,
          contextHandoffId: null,
        },
      });
    });
  const done: Scene["done"] = (threadId) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      yield* publish({
        type: "thread.marked-done",
        id: EventId.make(`done:${threadId}`),
        threadId,
        occurredAt: now,
        payload: { ...created.get(threadId)!, doneOverride: "done", doneAt: now, updatedAt: now },
      });
    });
  return { events, scene: { publish, thread, run, done } satisfies Scene };
});

it.effect.each([
  { name: "a link card on a phone without a Live Activity", alerts: ["user_input"] },
  { name: "a workspace setup failure", alerts: ["failed"] },
  { name: "a coordinator-answerable subagent question", alerts: [] },
  { name: "a question a captain leaves to the user over two turns", alerts: ["user_input"] },
  { name: "an approval in a thread that a working captain runs", alerts: ["approval"] },
  { name: "a subagent failure", alerts: [] },
  { name: "Done set while a completion is confirming", alerts: ["completed"] },
  { name: "two failures at once on a current phone", alerts: ["batch"] },
] as const)("alerts once for $name", ({ name }) =>
  Effect.gen(function* () {
    const { events, scene: s } = yield* scene;
    const sent: Request[] = [];
    yield* Effect.gen(function* () {
      const service = yield* MobilePush;
      const { sessionId } = yield* (yield* SessionStore.SessionStore).issue({
        subject: "paired mobile",
      });
      const phone = new Uint8Array(32).fill(4);
      const installation = "ef".repeat(32);
      const enabled = yield* service.configure(sessionId, {
        action: "enable",
        publicKey: pushPublicKey(phone),
        gateway: "preview",
        installation,
        clientRevision: 2,
      });
      assert.strictEqual(enabled.clientRevision, 2);
      const keys = pushKeys(phone, enabled.publicKey, installation);
      const parent = yield* s.thread("parent");
      yield* s.run(parent, "parent", "running");
      if (name === "a link card on a phone without a Live Activity") {
        const now = yield* DateTime.now;
        yield* s.publish({
          id: EventId.make("link"),
          type: "turn-item.updated",
          threadId: parent,
          occurredAt: now,
          payload: {
            id: TurnItemId.make("item:link"),
            threadId: parent,
            runId: null,
            nodeId: NodeId.make("node:link"),
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            type: "link_request",
            reason: "Pair a machine",
            linkStatus: "pending",
            status: "waiting",
            title: "Link",
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
        });
      }
      if (name === "a workspace setup failure") yield* s.run(parent, "parent", "failed", false);
      const leftByCaptain = name === "a question a captain leaves to the user over two turns";
      const approval = name === "an approval in a thread that a working captain runs";
      if (leftByCaptain || approval || name === "a coordinator-answerable subagent question") {
        const captain = leftByCaptain || approval;
        const asked = captain ? yield* s.thread("captain", undefined, true) : parent;
        if (captain) yield* s.run(asked, "captain", "running");
        const child = yield* s.thread("child", { parent: asked, creationSource: "mcp" });
        yield* s.run(child, "child", "running");
        const now = yield* DateTime.now;
        const nodeId = NodeId.make("node:child");
        yield* s.publish({
          id: EventId.make("child-question"),
          type: "runtime-request.updated",
          threadId: child,
          nodeId,
          occurredAt: now,
          payload: {
            id: RuntimeRequestId.make("request:child"),
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: approval ? "command" : "user_input",
            status: "pending",
            responseCapability: { type: "message" },
            createdAt: now,
            resolvedAt: null,
          },
        });
        if (leftByCaptain) {
          yield* TestClock.adjust("5 seconds");
          assert.lengthOf(sent, 0);
          yield* s.run(asked, "captain", "completed");
          yield* TestClock.adjust("10 seconds");
          yield* s.run(asked, "captain-again", "running", true, 2);
          yield* TestClock.adjust("10 seconds");
          yield* s.run(asked, "captain-again", "completed", true, 2);
        }
      }
      if (name === "a subagent failure") {
        const child = yield* s.thread("child", { parent, creationSource: "mcp" });
        yield* s.run(child, "child", "running");
        yield* TestClock.adjust("2 seconds");
        yield* s.run(child, "child", "failed");
      }
      if (name === "Done set while a completion is confirming") {
        yield* TestClock.adjust("2 seconds");
        yield* s.run(parent, "parent", "completed");
        yield* TestClock.adjust("2 seconds");
        yield* s.done(parent);
      }
      if (name === "two failures at once on a current phone") {
        const other = yield* s.thread("other");
        yield* s.run(other, "other", "running");
        yield* TestClock.adjust("2 seconds");
        yield* s.run(parent, "parent", "failed");
        yield* s.run(other, "other", "failed");
      }
      yield* TestClock.adjust("30 seconds");
      return yield* Effect.forEach(
        sent.flatMap((request) => (request.url.endsWith("/send") ? [request] : [])),
        (request) =>
          Effect.promise(async () => (await decrypt(keys, await request.clone().json())).kind),
      );
    }).pipe(
      Effect.tap((kinds) =>
        Effect.sync(() => {
          const expected = {
            "a link card on a phone without a Live Activity": ["user_input"],
            "a workspace setup failure": ["failed"],
            "a coordinator-answerable subagent question": [],
            "a question a captain leaves to the user over two turns": ["user_input"],
            "an approval in a thread that a working captain runs": ["approval"],
            "a subagent failure": [],
            "Done set while a completion is confirming": ["completed"],
            "two failures at once on a current phone": ["batch"],
          }[name];
          assert.deepStrictEqual(kinds, expected);
        }),
      ),
      Effect.provide(pushWithoutActivity(Stream.fromPubSub(events))),
      Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return new Response(null, { status: 204 });
      }),
    );
  }).pipe(Effect.provide(dependencies)),
);

it.effect.each([
  { name: "shows a run that finished before the first pass", status: "completed", urgent: true },
  {
    name: "sends a new approval while an earlier send backs off",
    status: "approval",
    urgent: true,
  },
] as const)("$name", ({ name, status, urgent }) =>
  Effect.gen(function* () {
    const { events, scene: s } = yield* scene;
    const sent: Request[] = [];
    yield* Effect.gen(function* () {
      const service = yield* MobilePush;
      const { sessionId } = yield* (yield* SessionStore.SessionStore).issue({
        subject: "paired mobile",
      });
      const phone = new Uint8Array(32).fill(5);
      const installation = "fa".repeat(32);
      const publicKey = pushPublicKey(phone);
      const channel = "c".repeat(43);
      const enabled = yield* service.configure(sessionId, {
        action: "enable",
        publicKey,
        gateway: "preview",
        installation,
        clientRevision: 2,
      });
      const keys = pushKeys(phone, enabled.publicKey, installation);
      yield* service.configure(sessionId, {
        action: "activity",
        publicKey,
        channel,
        activityFormat: "grouped-v2",
      });
      const thread = yield* s.thread("card");
      yield* s.run(thread, "card", "running");
      if (name === "shows a run that finished before the first pass") {
        yield* TestClock.adjust("300 millis");
        yield* s.run(thread, "card", "completed");
        yield* TestClock.adjust("2 seconds");
        yield* TestClock.adjust("10 seconds");
      } else {
        yield* TestClock.adjust("2 seconds");
        const failed = sent.length;
        assert.isAbove(failed, 0);
        const now = yield* DateTime.now;
        const nodeId = NodeId.make("node:card");
        yield* s.publish({
          id: EventId.make("approval"),
          type: "runtime-request.updated",
          threadId: thread,
          nodeId,
          occurredAt: now,
          payload: {
            id: RuntimeRequestId.make("request:card"),
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: { type: "message" },
            createdAt: now,
            resolvedAt: null,
          },
        });
        yield* TestClock.adjust("2 seconds");
        assert.isAbove(sent.length, failed);
      }
      const body = yield* Effect.promise(() =>
        sent
          .findLast((request) => request.url.endsWith("/live"))!
          .clone()
          .json(),
      );
      const activity = yield* Effect.promise(() => openGroupedActivity(keys, channel, body));
      assert.strictEqual(activity.rows[0][3], status);
      assert.strictEqual(activity.completed, Number(status === "completed"));
      assert.strictEqual(activity.failed, 0);
      assert.strictEqual(body.urgent, urgent);
      const legacy = yield* service.configure(sessionId, {
        action: "enable",
        publicKey,
        gateway: "preview",
        installation,
      });
      assert.isUndefined(legacy.clientRevision);
    }).pipe(
      Effect.provide(pushWithoutActivity(Stream.fromPubSub(events))),
      Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return new Response(null, {
          status:
            name !== "shows a run that finished before the first pass" && sent.length === 1
              ? 503
              : 204,
        });
      }),
    );
  }).pipe(Effect.provide(dependencies)),
);

it.effect("clears a phone's alerts once every thread they name is read", () =>
  Effect.gen(function* () {
    const { events, scene: s } = yield* scene;
    const sent: Request[] = [];
    const visit = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        yield* s.publish({
          type: "thread.visit-recorded",
          id: EventId.make(`visit:${threadId}:${DateTime.toEpochMillis(now)}`),
          threadId,
          occurredAt: now,
          payload: { lastVisitedAt: now },
        });
      });
    const push = pushWithoutActivity(Stream.fromPubSub(events)).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.Fetch, async (url, init) => {
          sent.push(new Request(url, init));
          return new Response(null, { status: 204 });
        }),
      ),
    );
    const phone = new Uint8Array(32).fill(6);
    const installation = "bc".repeat(32);
    const { sessionId } = yield* (yield* SessionStore.SessionStore).issue({
      subject: "paired mobile",
    });
    const enable = {
      action: "enable",
      publicKey: pushPublicKey(phone),
      gateway: "preview",
      installation,
      clientRevision: 4,
    } as const;
    const requests = (path: string) => sent.filter((request) => request.url.endsWith(path));
    yield* Effect.gen(function* () {
      const service = yield* MobilePush;
      const { publicKey } = yield* service.configure(sessionId, enable);
      const keys = pushKeys(phone, publicKey, installation);
      const open = (request: Request) =>
        Effect.promise(async () => {
          const body = await request.clone().json();
          return { eventId: body.eventId, alert: await decrypt(keys, body) };
        });
      const [first, second, watched] = [
        yield* s.thread("first"),
        yield* s.thread("second"),
        yield* s.thread("watched"),
      ];
      yield* TestClock.adjust("2 seconds");
      yield* s.run(first, "first", "failed");
      yield* s.run(second, "second", "failed");
      yield* s.run(watched, "watched", "completed");
      yield* TestClock.adjust("2 seconds");
      yield* visit(watched);
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(requests("/send"), 1);
      const batch = yield* open(requests("/send")[0]!);
      assert.strictEqual(batch.alert.count, 2);

      yield* visit(first);
      yield* TestClock.adjust("15 minutes");
      assert.lengthOf(requests("/clear"), 0);
      yield* visit(second);
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(requests("/clear"), 1);
      const clear = yield* open(requests("/clear")[0]!);
      assert.strictEqual(clear.alert.kind, "clear");
      assert.deepStrictEqual(clear.alert.events, [batch.eventId]);

      yield* s.run(first, "first", "failed");
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(requests("/send"), 2);
      assert.deepStrictEqual(
        (yield* service.configure(sessionId, { action: "status" })).readAlerts,
        [batch.eventId],
      );
    }).pipe(Effect.provide(push));

    yield* Effect.gen(function* () {
      const service = yield* MobilePush;
      yield* TestClock.adjust("2 seconds");
      yield* visit(ThreadId.make("thread:first"));
      yield* TestClock.adjust("20 seconds");
      const { readAlerts } = yield* service.configure(sessionId, { action: "status" });
      assert.lengthOf(readAlerts ?? [], 2);
      assert.lengthOf(requests("/clear"), 2);
    }).pipe(Effect.provide(push));
  }).pipe(Effect.provide(Layer.provideMerge(memorySecrets, dependencies))),
);

/** A paired phone, a thread at work, and someone at a computer. */
const atDesk = Effect.gen(function* () {
  const { events, scene: s } = yield* scene;
  const sent: Request[] = [];
  const refusals: Response[] = [];
  const phone = new Uint8Array(32).fill(7);
  const installation = "de".repeat(32);
  const { sessionId } = yield* (yield* SessionStore.SessionStore).issue({
    subject: "paired mobile",
  });
  const background = yield* makeBackground;
  const push = layerFromEvents(Stream.fromPubSub(events)).pipe(
    Layer.provide(Layer.succeed(BackgroundPolicy.BackgroundPolicy, background)),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return refusals.shift() ?? new Response(null, { status: 204 });
      }),
    ),
  );
  const report = (input: Partial<ClientActivityReportInput> = {}) =>
    DateTime.now.pipe(
      Effect.flatMap((observedAt) =>
        background.reportClientActivity(sessionId, RpcClientId.make(1), {
          observedAt,
          clientId: "client",
          clientKind: "web",
          visible: true,
          focused: true,
          recentlyInteracted: true,
          scopes: [],
          ttlMs: 120_000,
          ...input,
        }),
      ),
    );
  const enroll = Effect.fnUntraced(function* (clientRevision = 4) {
    const service = yield* MobilePush;
    const { publicKey } = yield* service.configure(sessionId, {
      action: "enable",
      publicKey: pushPublicKey(phone),
      gateway: "preview",
      installation,
      clientRevision,
    });
    return pushKeys(phone, publicKey, installation);
  });
  const visit = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      yield* s.publish({
        type: "thread.visit-recorded",
        id: EventId.make(`visit:${threadId}:${DateTime.toEpochMillis(now)}`),
        threadId,
        occurredAt: now,
        payload: { lastVisitedAt: now },
      });
    });
  const thread = yield* s.thread("held");
  return {
    s,
    push,
    report,
    enroll,
    visit,
    thread,
    sent,
    refusals,
    alerts: () => sent.filter((request) => request.url.endsWith("/send")),
  };
});

const refusal = (retryAfter: number) =>
  new Response(null, { status: 429, headers: { "retry-after": `${retryAfter}` } });

it.effect.each([
  { name: "a finished turn", revision: 5, outcomes: ["completed"], path: "completion" },
  {
    name: "turns that finish together",
    revision: 5,
    outcomes: ["completed", "completed"],
    path: "completion",
  },
  { name: "a failure", revision: 5, outcomes: ["failed"], path: "send" },
  {
    name: "a finished turn on an older phone",
    revision: 4,
    outcomes: ["completed"],
    path: "send",
  },
] as const)("repeats the same push when the gateway is ready for $name", (testCase) =>
  Effect.gen(function* () {
    const { revision, outcomes, path } = testCase;
    const desk = yield* atDesk;
    yield* Effect.gen(function* () {
      const keys = yield* desk.enroll(revision);
      desk.refusals.push(refusal(60));
      const threads = yield* Effect.forEach(outcomes, (_, index) => desk.s.thread(`${index}`));
      yield* Effect.forEach(threads, (id, index) => desk.s.run(id, `${index}`, "running"));
      yield* TestClock.adjust("2 seconds");
      yield* Effect.forEach(threads, (id, index) => desk.s.run(id, `${index}`, outcomes[index]!));
      yield* TestClock.adjust("8 seconds");
      assert.lengthOf(desk.sent, 1);
      yield* TestClock.adjust("50 seconds");
      assert.lengthOf(desk.sent, 1);
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(
        desk.sent.map((request) => new URL(request.url).pathname),
        [`/v1/${path}`, `/v1/${path}`],
      );
      const [first, second] = yield* Effect.forEach(desk.sent, (request) =>
        Effect.promise(() => request.json()),
      );
      assert.deepStrictEqual(second, first);
      const open = path === "completion" ? openCompletion : decrypt;
      const alert = yield* Effect.promise(() => open(keys, first));
      assert.strictEqual(alert.kind, outcomes.length > 1 ? "batch" : outcomes[0]);
      assert.strictEqual(alert.count, outcomes.length > 1 ? outcomes.length : undefined);
    }).pipe(Effect.provide(desk.push));
  }).pipe(Effect.provide(Layer.provideMerge(memorySecrets, dependencies))),
);

it.effect("sends other alerts while refused ones wait, and drops one that would expire", () =>
  Effect.gen(function* () {
    const desk = yield* atDesk;
    yield* Effect.gen(function* () {
      yield* desk.enroll(1);
      desk.refusals.push(...[60, 60, 60, 60, 600].map(refusal));
      const threads = yield* Effect.forEach([1, 2, 3, 4, 5], (key) => desk.s.thread(`${key}`));
      yield* Effect.forEach(threads, (id) => desk.s.run(id, id, "running"));
      yield* TestClock.adjust("2 seconds");
      yield* Effect.forEach(threads, (id) => desk.s.run(id, id, "failed"));
      yield* TestClock.adjust("5 seconds");
      yield* TestClock.adjust("5 seconds");
      const eventIds = () =>
        Effect.forEach(desk.alerts(), (request) =>
          Effect.promise(async () => (await request.clone().json()).eventId as string),
        );
      const attempted = yield* eventIds();
      assert.strictEqual(new Set(attempted).size, 5);
      yield* TestClock.adjust("60 seconds");
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual((yield* eventIds()).slice(5).sort(), attempted.slice(0, 4).sort());
    }).pipe(Effect.provide(desk.push));
  }).pipe(Effect.provide(Layer.provideMerge(memorySecrets, dependencies))),
);

it.effect.each([
  { name: "waits two minutes for an unread finished turn", held: true },
  { name: "skips a finished turn read while it waits", held: true },
  { name: "does not wait when the setting is off", held: false },
  { name: "does not wait while only a phone is in use", held: false },
  { name: "does not wait at a computer with no recent input", held: false },
  { name: "does not wait after a message from a phone", held: false },
  { name: "does not wait for a failure", held: false },
] as const)("$name", ({ name, held }) =>
  Effect.gen(function* () {
    const desk = yield* atDesk;
    const { s, thread, alerts } = desk;
    yield* Effect.gen(function* () {
      const keys = yield* desk.enroll();
      if (name === "does not wait when the setting is off")
        yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
          holdPhoneAlertsAtComputer: false,
        });
      yield* s.run(thread, "held", "running");
      yield* TestClock.adjust("2 seconds");
      if (name === "does not wait after a message from a phone") {
        const now = yield* DateTime.now;
        yield* s.publish({
          id: EventId.make("phone-message"),
          type: "turn-item.updated",
          threadId: thread,
          occurredAt: now,
          payload: {
            id: TurnItemId.make("item:phone-message"),
            threadId: thread,
            runId: RunId.make("run:held"),
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "user_message",
            messageId: MessageId.make("message:phone"),
            inputIntent: "turn_start",
            text: "Go",
            attachments: [],
            createdBy: "user",
            creationSource: "mobile",
          },
        });
        yield* TestClock.adjust("75 seconds");
      }
      yield* desk.report({
        ...(name === "does not wait while only a phone is in use" ? { clientKind: "mobile" } : {}),
        ...(name === "does not wait at a computer with no recent input"
          ? { recentlyInteracted: false }
          : {}),
      });
      yield* s.run(thread, "held", name === "does not wait for a failure" ? "failed" : "completed");
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(alerts(), held ? 0 : 1);
      if (!held) return;
      if (name === "skips a finished turn read while it waits") {
        yield* desk.visit(thread);
        yield* TestClock.adjust("10 minutes");
        assert.lengthOf(alerts(), 0);
        return;
      }
      yield* TestClock.adjust("99 seconds");
      assert.lengthOf(alerts(), 0);
      yield* TestClock.adjust("2 seconds");
      assert.lengthOf(alerts(), 1);
      const body = yield* Effect.promise(() => alerts()[0]!.clone().json());
      const alert = yield* Effect.promise(() => decrypt(keys, body));
      assert.strictEqual(alert.kind, "completed");
      const now = yield* DateTime.now;
      assert.isAtLeast(body.expiresAt * 1000 - DateTime.toEpochMillis(now), 170_000);
      yield* TestClock.adjust("10 minutes");
      assert.lengthOf(alerts(), 1);
    }).pipe(Effect.provide(desk.push));
  }).pipe(Effect.provide(Layer.provideMerge(memorySecrets, dependencies))),
);

it.effect("keeps a held alert through a next turn, which cannot postpone it", () =>
  Effect.gen(function* () {
    const desk = yield* atDesk;
    const { s, thread, alerts } = desk;
    yield* Effect.gen(function* () {
      const keys = yield* desk.enroll();
      yield* s.run(thread, "first", "running");
      yield* TestClock.adjust("2 seconds");
      yield* desk.report();
      yield* s.run(thread, "first", "completed");
      yield* TestClock.adjust("60 seconds");
      yield* s.run(thread, "second", "running", true, 2);
      yield* TestClock.adjust("30 seconds");
      yield* desk.report();
      yield* s.run(thread, "second", "completed", true, 2);
      yield* TestClock.adjust("29 seconds");
      assert.lengthOf(alerts(), 0);
      yield* TestClock.adjust("2 seconds");
      assert.lengthOf(alerts(), 1);

      yield* desk.report();
      yield* s.run(thread, "third", "running", true, 3);
      yield* TestClock.adjust("2 seconds");
      yield* s.run(thread, "third", "completed", true, 3);
      yield* TestClock.adjust("60 seconds");
      const now = yield* DateTime.now;
      yield* s.publish({
        id: EventId.make("scheduled-prompt"),
        type: "message.updated",
        threadId: thread,
        occurredAt: now,
        payload: {
          createdBy: "agent",
          creationSource: "server",
          id: MessageId.make("message:quiet"),
          threadId: thread,
          runId: RunId.make("run:quiet"),
          nodeId: null,
          role: "user",
          text: "Check",
          attachments: [],
          streaming: false,
          scheduledTaskId: ScheduledTaskId.make("task:check"),
          createdAt: now,
          updatedAt: now,
        },
      });
      yield* s.run(thread, "quiet", "running", true, 4);
      yield* TestClock.adjust("10 seconds");
      yield* s.run(thread, "quiet", "completed", true, 4);
      yield* TestClock.adjust("48 seconds");
      assert.lengthOf(alerts(), 1);
      desk.refusals.push(refusal(60), refusal(60));
      yield* TestClock.adjust("3 seconds");
      assert.lengthOf(alerts(), 2);
      yield* TestClock.adjust("65 seconds");
      yield* s.run(yield* s.thread("other"), "other", "running");
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.adjust("50 seconds");
      const runs = yield* Effect.forEach(alerts(), (request) =>
        Effect.promise(async () => (await decrypt(keys, await request.clone().json())).run),
      );
      assert.deepStrictEqual(runs, ["run:second", "run:third", "run:third", "run:third"]);
      yield* TestClock.adjust("10 minutes");
      assert.lengthOf(alerts(), 4);
    }).pipe(Effect.provide(desk.push));
  }).pipe(Effect.provide(Layer.provideMerge(memorySecrets, dependencies))),
);

const failFirstHold = Layer.sync(ServerSecretStore.ServerSecretStore, () =>
  makeMemorySecrets(true),
);

it.effect.each([
  { name: "sends a held alert a restart interrupted", read: false, elapsed: 60 },
  {
    name: "retries a failed hold save before restart",
    read: false,
    elapsed: 60,
    store: failFirstHold,
  },
  { name: "drops a held alert read before a restart finished", read: true, elapsed: 60 },
  { name: "keeps a held alert through a restart during confirmation", read: false, elapsed: 0.5 },
])("$name", ({ read, elapsed, store = memorySecrets }) =>
  Effect.gen(function* () {
    const desk = yield* atDesk;
    const { s, thread, alerts } = desk;
    yield* Effect.gen(function* () {
      yield* desk.enroll();
      yield* s.run(thread, "held", "running");
      yield* TestClock.adjust("2 seconds");
      yield* desk.report();
      yield* s.run(thread, "held", "completed");
      yield* TestClock.adjust(elapsed * 1_000);
      assert.lengthOf(alerts(), 0);
    }).pipe(Effect.provide(desk.push));
    if (read) yield* desk.visit(thread);
    yield* TestClock.adjust((150 - elapsed) * 1_000);
    yield* TestClock.adjust("10 seconds").pipe(Effect.provide(desk.push));
    assert.lengthOf(alerts(), read ? 0 : 1);
    yield* TestClock.adjust("10 minutes").pipe(Effect.provide(desk.push));
    assert.lengthOf(alerts(), read ? 0 : 1);
  }).pipe(Effect.provide(Layer.provideMerge(store, dependencies))),
);
