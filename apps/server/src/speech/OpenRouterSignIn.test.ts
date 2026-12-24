import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { expect } from "vite-plus/test";

import * as SecretResolverLayer from "../secrets/SecretResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CloudSpeech from "./CloudSpeech.ts";
import * as OpenRouterSignIn from "./OpenRouterSignIn.ts";

const setup = (
  respond: (body: Record<string, string>) => Response,
  beforeResponse: Effect.Effect<void> = Effect.void,
) => {
  const exchanges: Array<{ url: string; body: Record<string, string> }> = [];
  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const body =
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : {};
        exchanges.push({ url: request.url, body });
        return beforeResponse.pipe(Effect.as(HttpClientResponse.fromWeb(request, respond(body))));
      }).pipe(Effect.flatten),
    ),
  );
  const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
  const cloudLayer = CloudSpeech.layer.pipe(
    Layer.provide(SecretResolverLayer.layer),
    Layer.provide(httpLayer),
    Layer.provideMerge(settingsLayer),
    Layer.provide(NodeCrypto.layer),
    Layer.provide(NodeServices.layer),
  );
  const layer = OpenRouterSignIn.layer.pipe(
    Layer.provideMerge(cloudLayer),
    Layer.provide(httpLayer),
    Layer.provideMerge(NodeCrypto.layer),
  );
  return { exchanges, layer };
};

it.effect("saves the key OpenRouter returns for a started sign-in, once", () => {
  const fake = setup(() => Response.json({ key: "sk-or-v1-signed-in" }));
  return Effect.gen(function* () {
    const signIn = yield* OpenRouterSignIn.OpenRouterSignIn;
    const { authorizationUrl, state } = yield* signIn.start({
      callbackUrl: "http://localhost:7243/api/voice/cloud/openrouter/callback",
      label: "Supaterm (Laptop)",
    });
    const url = new URL(authorizationUrl);
    expect(url.origin + url.pathname).toBe("https://openrouter.ai/auth");
    expect(url.searchParams.get("callback_url")).toBe(
      "http://localhost:7243/api/voice/cloud/openrouter/callback",
    );
    expect(url.searchParams.get("state")).toBe(state);
    expect(url.searchParams.get("key_label")).toBe("Supaterm (Laptop)");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(yield* signIn.status(state)).toBe("pending");

    yield* signIn.finish(state, "returned-code");
    expect(yield* signIn.status(state)).toBe("signed-in");
    const [exchange] = fake.exchanges;
    expect(exchange?.url).toBe("https://openrouter.ai/api/v1/auth/keys");
    expect(exchange?.body).toMatchObject({ code: "returned-code", code_challenge_method: "S256" });
    const digest = yield* Digest.Digest;
    const challenge = Base64Url.encode(
      yield* digest.digest(Digest.sha256, new TextEncoder().encode(exchange!.body.code_verifier)),
    );
    expect(url.searchParams.get("code_challenge")).toBe(challenge);
    const settings = yield* ServerSettings.ServerSettingsService;
    const cloud = yield* CloudSpeech.CloudSpeech;
    expect(yield* cloud.configured()).toMatchObject({ openrouter: true });
    expect((yield* settings.getSettings).cloudSpeechCredentials.openrouter).toBe(
      "sk-or-v1-signed-in",
    );

    const replay = yield* signIn.finish(state, "returned-code").pipe(Effect.flip);
    expect(replay.reason).toBe("expired");
    expect(fake.exchanges).toHaveLength(1);
    expect(yield* signIn.status(state)).toBe("signed-in");
  }).pipe(Effect.provide(fake.layer));
});

it.effect("asks for a code to paste without a callback, and reports a refused code", () => {
  const fake = setup(() => new Response("Invalid code or code_verifier", { status: 403 }));
  return Effect.gen(function* () {
    const signIn = yield* OpenRouterSignIn.OpenRouterSignIn;
    const { authorizationUrl, state } = yield* signIn.start({
      callbackUrl: null,
      label: "Supaterm",
    });
    expect(new URL(authorizationUrl).searchParams.has("callback_url")).toBe(false);
    const refused = yield* signIn.finish(state, "typo").pipe(Effect.flip);
    expect(refused.reason).toBe("rejected");
    expect(yield* signIn.status(state)).toBe("rejected");
    expect(yield* signIn.status("never-started")).toBe("expired");
    const cloud = yield* CloudSpeech.CloudSpeech;
    expect((yield* cloud.configured()).openrouter).toBe(false);
    expect((yield* signIn.finish("never-started", "code").pipe(Effect.flip)).reason).toBe(
      "expired",
    );
  }).pipe(Effect.provide(fake.layer));
});

it.effect(
  "does not replace a newer key or restore a removed key after browser authorization",
  () => {
    const fake = setup(() => Response.json({ key: "late-key" }));
    return Effect.gen(function* () {
      const signIn = yield* OpenRouterSignIn.OpenRouterSignIn;
      const settings = yield* ServerSettings.ServerSettingsService;
      for (const openrouter of ["manual-key", ""]) {
        const { state } = yield* signIn.start({ callbackUrl: null, label: "Supaterm" });
        yield* settings.updateSettings({ cloudSpeechCredentials: { openrouter } });
        expect((yield* signIn.finish(state, "code").pipe(Effect.flip)).reason).toBe("expired");
        expect((yield* settings.getSettings).cloudSpeechCredentials.openrouter).toBe(openrouter);
      }
    }).pipe(Effect.provide(fake.layer));
  },
);

it.effect.each(["restart", "interrupt"] as const)("retires an in-flight exchange on %s", (action) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const fake = setup(
      () => Response.json({ key: "late-key" }),
      Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
    );
    yield* Effect.gen(function* () {
      const signIn = yield* OpenRouterSignIn.OpenRouterSignIn;
      const input = { callbackUrl: null, label: "Supaterm" };
      const { state } = yield* signIn.start(input);
      const finishing = yield* signIn.finish(state, "code").pipe(Effect.flip, Effect.forkChild);
      yield* Deferred.await(started);
      if (action === "restart") {
        const next = yield* signIn.start(input);
        yield* Deferred.succeed(release, undefined);
        expect((yield* Fiber.join(finishing)).reason).toBe("expired");
        expect(yield* signIn.status(next.state)).toBe("pending");
      } else {
        yield* Fiber.interrupt(finishing);
      }
      expect(yield* signIn.status(state)).toBe("expired");
      const cloud = yield* CloudSpeech.CloudSpeech;
      expect((yield* cloud.configured()).openrouter).toBe(false);
    }).pipe(Effect.provide(fake.layer));
  }),
);
