import { assert, it } from "@effect/vitest";
import { EnvironmentId, AuthSessionId } from "@supaterm/contracts";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerConfig from "../config.ts";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import * as Effect from "effect/Effect";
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
import { sealActivity } from "./delivery.ts";
import { layerFromEvents, MobilePush } from "./MobilePush.ts";
import { makeRegistrations, type Registration } from "./registrations.ts";

it.effect(
  "binds the encrypted test alert to the paired session and stops when it loses access",
  () => {
    const phone = new Uint8Array(32).fill(3);
    const installation = "ab".repeat(32);
    const sent: Request[] = [];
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
      assert.strictEqual(request.url, "https://supaterm-push-staging.pino.workers.dev/v1/send");
      assert.strictEqual(request.headers.get("Authorization"), "Bearer " + keys.sender);
      const body = yield* Effect.promise(() => request.json());
      assert.deepStrictEqual(Object.keys(body).sort(), [
        "ciphertext",
        "eventId",
        "expiresAt",
        "installation",
      ]);
      const raw = Buffer.from(body.ciphertext, "base64url");
      assert.deepStrictEqual(new Uint8Array(raw.subarray(0, 16)), keys.keyId);
      const key = yield* Effect.promise(() =>
        crypto.subtle.importKey("raw", new Uint8Array(keys.key), "AES-GCM", false, ["decrypt"]),
      );
      const plaintext = yield* Effect.promise(() =>
        crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: raw.subarray(16, 28),
            additionalData: new TextEncoder().encode("supaterm-push-v1:" + body.eventId),
          },
          key,
          raw.subarray(28),
        ),
      );
      assert.include(new TextDecoder().decode(plaintext), '"kind":"test"');
      const channel = "a".repeat(43);
      const bind = service.configure(sessionId, {
        action: "activity",
        publicKey: pushPublicKey(phone),
        channel,
      });
      yield* bind;
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(sent.length, 2);
      const ending = sent[1]!;
      assert.strictEqual(ending.url, "https://supaterm-push-staging.pino.workers.dev/v1/live");
      const snapshot = yield* Effect.promise(() => ending.json());
      assert.strictEqual(snapshot.channel, channel);
      assert.strictEqual(snapshot.phase, "end");
      assert.notStrictEqual(snapshot.ciphertext, body.ciphertext);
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

it("bounds multi-thread activity without truncating the primary request or expiring active work early", async () => {
  const keys = pushKeys(
    new Uint8Array(32).fill(1),
    pushPublicKey(new Uint8Array(32).fill(2)),
    "ab".repeat(32),
  );
  const channel = "b".repeat(43);
  const title = "🔒".repeat(80);
  const row = { threadId: "first", project: title, thread: title, status: "approval" } as const;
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
  const raw = Buffer.from(message.ciphertext, "base64url");
  assert.strictEqual(raw.length, 2092);
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keys.key), "AES-GCM", false, [
    "decrypt",
  ]);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: raw.subarray(16, 28),
      additionalData: new TextEncoder().encode(
        "supaterm-live-v1:" + channel + ":" + message.eventId,
      ),
    },
    key,
    raw.subarray(28),
  );
  const decoded = JSON.parse(new TextDecoder().decode(plaintext));
  assert.strictEqual(decoded.thread, title);
  assert.deepStrictEqual(decoded.others, snapshot.others.slice(0, 1));
  assert.strictEqual(decoded.expiresAt, 601);
  const final = sealActivity(
    keys,
    { ...snapshot, status: "failed", working: 0, waiting: 0 },
    channel,
    1000,
  );
  assert.strictEqual(final.expiresAt, 61);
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
