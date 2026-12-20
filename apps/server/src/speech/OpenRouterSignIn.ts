import {
  CloudSpeechApiKey,
  OpenRouterSignInError,
  type OpenRouterSignIn as SignIn,
  type OpenRouterSignInStatus,
} from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as CloudSpeech from "./CloudSpeech.ts";

const AUTHORIZE_URL = "https://openrouter.ai/auth";
const EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const SIGN_IN_LIFETIME = Duration.minutes(10);
const MAX_PENDING = 16;

const ExchangedKey = Schema.Struct({ key: CloudSpeechApiKey });

export class OpenRouterSignIn extends Context.Service<
  OpenRouterSignIn,
  {
    readonly start: (input: {
      readonly callbackUrl: string | null;
      readonly label: string;
    }) => Effect.Effect<SignIn>;
    readonly finish: (state: string, code: string) => Effect.Effect<void, OpenRouterSignInError>;
    readonly status: (state: string) => Effect.Effect<OpenRouterSignInStatus["status"]>;
  }
>()("supaterm/speech/OpenRouterSignIn") {}

const make = Effect.gen(function* () {
  const cloud = yield* CloudSpeech.CloudSpeech;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const attempts = new Map<
    string,
    {
      readonly expiresAt: number;
      readonly status: OpenRouterSignInStatus["status"];
      readonly verifier?: string;
    }
  >();
  const token = (size: number) => random.randomBytes(size).pipe(Effect.map(Base64Url.encode));

  const start = Effect.fn("OpenRouterSignIn.start")(function* (input: {
    readonly callbackUrl: string | null;
    readonly label: string;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const state = yield* token(32);
    const verifier = yield* token(64);
    const challenge = Base64Url.encode(
      yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)),
    );
    for (const [id, entry] of attempts) if (entry.expiresAt <= now) attempts.delete(id);
    while (attempts.size >= MAX_PENDING) attempts.delete(attempts.keys().next().value!);
    attempts.set(state, {
      status: "pending",
      verifier,
      expiresAt: now + Duration.toMillis(SIGN_IN_LIFETIME),
    });
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
      code_challenge: challenge,
      code_challenge_method: "S256",
      key_label: input.label,
      state,
    }).toString();
    return { authorizationUrl: url.toString(), state };
  });

  const exchange = Effect.fnUntraced(function* (verifier: string, code: string) {
    const response = yield* http
      .execute(
        HttpClientRequest.post(EXCHANGE_URL).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            code,
            code_verifier: verifier,
            code_challenge_method: "S256",
          }),
        ),
      )
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.mapError((cause) => new OpenRouterSignInError({ reason: "unavailable", cause })),
      );
    if (response.status === 400 || response.status === 403)
      return yield* new OpenRouterSignInError({ reason: "rejected" });
    if (response.status < 200 || response.status >= 300)
      return yield* new OpenRouterSignInError({ reason: "unavailable" });
    const { key } = yield* HttpClientResponse.schemaBodyJson(ExchangedKey)(response).pipe(
      Effect.mapError((cause) => new OpenRouterSignInError({ reason: "unavailable", cause })),
    );
    yield* cloud
      .setKey("openrouter", Redacted.make(key))
      .pipe(
        Effect.mapError((cause) => new OpenRouterSignInError({ reason: "unavailable", cause })),
      );
  });

  const finish = Effect.fn("OpenRouterSignIn.finish")(function* (state: string, code: string) {
    const now = yield* Clock.currentTimeMillis;
    const entry = attempts.get(state);
    if (!entry?.verifier || entry.expiresAt <= now)
      return yield* new OpenRouterSignInError({ reason: "expired" });
    const exchanging = { status: "pending", expiresAt: entry.expiresAt } as const;
    attempts.set(state, exchanging);
    const result = yield* exchange(entry.verifier, code).pipe(
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.fail(new OpenRouterSignInError({ reason: "unavailable" })),
      }),
      Effect.result,
    );
    const finished = yield* Clock.currentTimeMillis;
    if (attempts.get(state) === exchanging)
      attempts.set(state, {
        status: result._tag === "Success" ? "signed-in" : result.failure.reason,
        expiresAt: finished + Duration.toMillis(SIGN_IN_LIFETIME),
      });
    if (result._tag === "Failure") return yield* result.failure;
  });

  const status = Effect.fn("OpenRouterSignIn.status")(function* (state: string) {
    const now = yield* Clock.currentTimeMillis;
    const entry = attempts.get(state);
    return entry && entry.expiresAt > now ? entry.status : ("expired" as const);
  });

  return OpenRouterSignIn.of({ start, finish, status });
});

export const layer = Layer.effect(OpenRouterSignIn, make);
