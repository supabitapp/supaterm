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
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { layer, MobilePush } from "./MobilePush.ts";
import { makeRegistrations } from "./registrations.ts";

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
      assert.strictEqual(sent.length, 1);
      assert.isFalse(
        (yield* service.configure(replacement.sessionId, { action: "status" })).enabled,
      );
    }).pipe(
      Effect.provide(layer.pipe(Layer.provideMerge(dependencies))),
      Effect.provideService(FetchHttpClient.Fetch, async (url, init) => {
        sent.push(new Request(url, init));
        return new Response(null, { status: 204 });
      }),
    );
  },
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
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-push-retry-" })),
        Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);
