import * as NodeZlib from "node:zlib";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  AuthSessionId,
  EventId,
  MessageId,
  MilestoneId,
  NodeId,
  RuntimeRequestId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@supaterm/contracts";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerConfig from "../config.ts";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { type LiveRow, sealActivity } from "./delivery.ts";
import { type LiveDelivery, planLive } from "./liveUpdates.ts";
import { layerFromEvents, MobilePush } from "./MobilePush.ts";
import { makeRegistrations, type Registration } from "./registrations.ts";

async function decrypt(
  keys: ReturnType<typeof pushKeys>,
  message: { ciphertext: string; eventId: string },
  channel?: string,
) {
  const raw = Buffer.from(message.ciphertext, "base64url");
  assert.strictEqual(raw.length, 2092);
  assert.deepStrictEqual(new Uint8Array(raw.subarray(0, 16)), keys.keyId);
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keys.key), "AES-GCM", false, [
    "decrypt",
  ]);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: raw.subarray(16, 28),
      additionalData: new TextEncoder().encode(
        (channel ? "supaterm-live-v1:" + channel + ":" : "supaterm-push-v1:") + message.eventId,
      ),
    },
    key,
    raw.subarray(28),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

const dependencies = Layer.mergeAll(
  MilestoneHub.layer,
  ProjectionStore.layer,
  ProjectStore.layer,
  SessionStore.layer,
).pipe(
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

async function openGroupedActivity(
  keys: ReturnType<typeof pushKeys>,
  channel: string,
  snapshot: { eventId: string; ciphertext: string },
) {
  const live = Buffer.from(snapshot.ciphertext, "base64url");

  const secret = await crypto.subtle.importKey("raw", new Uint8Array(keys.key), "HKDF", false, [
    "deriveKey",
  ]);
  const liveKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(channel),
      info: new TextEncoder().encode("supaterm-live-v2"),
    },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: live.subarray(16, 28),
      additionalData: new TextEncoder().encode(
        "supaterm-live-v2:" + channel + ":" + snapshot.eventId,
      ),
    },
    liveKey,
    live.subarray(28),
  );

  return JSON.parse(NodeZlib.inflateRawSync(new Uint8Array(decrypted)).toString());
}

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
      assert.strictEqual(sent.length, 3);
      assert.isFalse(
        (yield* service.configure(replacement.sessionId, { action: "status" })).enabled,
      );
    }).pipe(
      Effect.provide(layerFromEvents(Stream.empty).pipe(Layer.provideMerge(dependencies))),
      Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return new Response(null, { status: sent.length === 2 ? 503 : 204 });
      }),
    );
  },
);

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
      interactionMode: "default",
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
  { afterChecks: "ready", alerts: 1 },
  { afterChecks: "resumed", alerts: 0 },
  { afterChecks: "resumed and finished", alerts: 1 },
  { afterChecks: "resumed after fast checks", alerts: 0 },
] as const)(
  "keeps a watched PR live and sends $alerts completion alerts when $afterChecks",
  ({ afterChecks, alerts }) =>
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
        const keys = pushKeys(phone, enabled.publicKey, installation);
        yield* service.configure(sessionId, {
          action: "activity",
          publicKey,
          channel,
          activityFormat: "grouped-v2",
        });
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
        assert.strictEqual(result.status, alerts ? "completed" : "working");
        assert.strictEqual(result.urgent, alerts ? true : undefined);
        yield* PubSub.publish(events, released);
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(pushes(), alerts);
        if (alerts) {
          const alert = yield* Effect.promise(async () => decrypt(keys, await pushes()[0]!.json()));
          assert.strictEqual(alert.kind, "completed");
          assert.strictEqual(alert.threadId, threadId);
          yield* TestClock.adjust("6 minutes");
          assert.isUndefined((yield* latestActivity).urgent);
          yield* TestClock.adjust("9 minutes");
          yield* TestClock.adjust("6 seconds");
          assert.strictEqual((yield* latestActivity).kind, "end");
        }
      }).pipe(
        Effect.provide(
          layerFromEvents(Stream.fromPubSub(events)).pipe(Layer.provideMerge(dependencies)),
        ),
        Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
          sent.push(new Request(url, init));
          return new Response(null, { status: 204 });
        }),
      );
    }),
);

it("sends a new request at once but spaces routine changes and confirms an empty card", () => {
  const row = (status: LiveRow["status"]) => ({
    threadId: "first",
    project: "App",
    thread: "First",
    status,
    at: 0,
  });
  const card = (status: LiveRow["status"], thread = "First") => ({
    kind: "update" as const,
    ...row(status),
    thread,
    model: "model",
    run: "run",
    working: Number(status === "working"),
    waiting: Number(status === "approval"),
    others: [],
  });
  const accepted = (snapshot: ReturnType<typeof card>, ids: string[] = []): LiveDelivery => ({
    _tag: "Accepted",
    accepted: { snapshot, identities: new Set(ids) },
    sentAt: 0,
  });
  const none = new Set<string>();
  const ask = new Set(["wait|first|request"]);
  assert.deepStrictEqual(planLive(undefined, card("working"), none, undefined, 0), {
    _tag: "Send",
    urgent: false,
  });
  assert.deepStrictEqual(planLive(accepted(card("working")), card("working"), none, undefined, 1), {
    _tag: "Wait",
    until: 300_000,
  });
  assert.deepStrictEqual(planLive(accepted(card("working")), card("approval"), ask, undefined, 1), {
    _tag: "Send",
    urgent: true,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("approval"), [...ask]), card("approval"), ask, undefined, 1)._tag,
    "Wait",
  );
  assert.deepStrictEqual(planLive(accepted(card("working")), card("failed"), none, undefined, 1), {
    _tag: "Wait",
    until: 5_000,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("working")), card("working", "Renamed"), none, undefined, 6_000),
    { _tag: "Wait", until: 15_000 },
  );
  const backoff: LiveDelivery = {
    _tag: "Backoff",
    accepted: null,
    attempted: card("working"),
    retryAt: 60_000,
    delay: 60_000,
    sentAt: 0,
  };
  assert.deepStrictEqual(planLive(backoff, card("working"), none, undefined, 1), {
    _tag: "Wait",
    until: 60_000,
  });
  assert.deepStrictEqual(planLive(backoff, card("approval"), ask, undefined, 1), {
    _tag: "Send",
    urgent: true,
  });
  const urgentRetry: LiveDelivery = { ...backoff, attempted: card("approval"), retryAt: 10_000 };
  assert.deepStrictEqual(planLive(urgentRetry, card("approval"), ask, undefined, 10_000), {
    _tag: "Send",
    urgent: true,
  });
  const limited: LiveDelivery = {
    _tag: "RateLimited",
    accepted: null,
    retryAt: 30_000,
    delay: 30_000,
    sentAt: 0,
  };
  assert.deepStrictEqual(planLive(limited, card("approval"), ask, undefined, 1), {
    _tag: "Wait",
    until: 30_000,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("working")), { kind: "end" }, none, 10_000, 12_000),
    {
      _tag: "Wait",
      until: 15_000,
    },
  );
  assert.deepStrictEqual(
    planLive(accepted(card("working")), { kind: "end" }, none, 10_000, 15_000),
    {
      _tag: "Send",
      urgent: false,
    },
  );
});

it("bounds multi-thread activity without truncating the primary request or expiring active work early", async () => {
  const keys = pushKeys(
    new Uint8Array(32).fill(1),
    pushPublicKey(new Uint8Array(32).fill(2)),
    "ab".repeat(32),
  );
  const channel = "b".repeat(43);
  const title = "🔒".repeat(80);
  const row = {
    threadId: "first",
    project: title,
    thread: title,
    status: "approval",
    at: 1000,
  } as const;
  const snapshot = {
    ...row,
    kind: "update",
    working: 1,
    waiting: 1,
    model: "model",
    run: "run",
    resultUntil: 61_000,
    others: Array.from({ length: 4 }, (_, index) => ({
      ...row,
      threadId: String(index),
      status: "completed" as const,
    })),
  } as const;
  const message = sealActivity(keys, snapshot, channel, 1000);
  const decoded = await decrypt(keys, message, channel);
  assert.strictEqual(decoded.thread, title);
  assert.deepStrictEqual(decoded.others, snapshot.others.slice(0, 1));
  assert.strictEqual(decoded.expiresAt, 601);
  const grouped = sealActivity(keys, snapshot, channel, 1000, "grouped-v2");
  assert.strictEqual(grouped.ciphertext.length, 678);
  const activity = await openGroupedActivity(keys, channel, grouped);
  assert.strictEqual(activity.rows.length, 5);
  assert.deepStrictEqual(activity.rows[0], ["first", title, "🔒".repeat(40), "approval"]);
  assert.strictEqual(activity.waiting, 1);
  const final = sealActivity(
    keys,
    { ...snapshot, status: "failed", working: 0, waiting: 0 },
    channel,
    1000,
  );
  assert.strictEqual(final.expiresAt, 76);
});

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
  ) => Effect.Effect<ThreadId, ProjectionStore.ProjectionStoreV2Error>;
  readonly run: (
    threadId: ThreadId,
    key: string,
    status: "running" | "completed" | "failed",
    started?: boolean,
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
  const thread: Scene["thread"] = (key, lineage) =>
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
        interactionMode: "default" as const,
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
  const run: Scene["run"] = (threadId, key, status, started = true) =>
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
          ordinal: 1,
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
      if (name === "a coordinator-answerable subagent question") {
        const child = yield* s.thread("child", { parent, creationSource: "mcp" });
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
            kind: "user_input",
            status: "pending",
            responseCapability: { type: "message" },
            createdAt: now,
            resolvedAt: null,
          },
        });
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
            "a subagent failure": [],
            "Done set while a completion is confirming": ["completed"],
            "two failures at once on a current phone": ["batch"],
          }[name];
          assert.deepStrictEqual(kinds, expected);
        }),
      ),
      Effect.provide(layerFromEvents(Stream.fromPubSub(events))),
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
      assert.strictEqual(body.urgent, urgent);
      const legacy = yield* service.configure(sessionId, {
        action: "enable",
        publicKey,
        gateway: "preview",
        installation,
      });
      assert.isUndefined(legacy.clientRevision);
    }).pipe(
      Effect.provide(layerFromEvents(Stream.fromPubSub(events))),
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
