import type { ServerSettingsError } from "@supaterm/contracts/settings";
import { SettingsSecretValue } from "@supaterm/contracts/settingsSecretValue";
import {
  CloudSpeechApiKey,
  OpenRouterSignInError,
  type OpenRouterSignIn as SignIn,
  type OpenRouterSignInStatus,
} from "@supaterm/contracts/speech";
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
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ServerSettingsService } from "../serverSettings.ts";

const AUTHORIZE_URL = "https://openrouter.ai/auth";
const EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const SIGN_IN_LIFETIME = Duration.minutes(10);
const MAX_ATTEMPTS = 16;
const signInError = (cause: OpenRouterSignInError | ServerSettingsError) =>
  cause._tag === "OpenRouterSignInError"
    ? cause
    : new OpenRouterSignInError({ reason: "unavailable", cause });
const sameCredential = Schema.toEquivalence(SettingsSecretValue);

const ExchangedKey = Schema.Struct({ key: CloudSpeechApiKey });

export class OpenRouterSignIn extends Context.Service<
  OpenRouterSignIn,
  {
    readonly start: (input: {
      readonly callbackUrl: string | null;
      readonly label: string;
    }) => Effect.Effect<SignIn, ServerSettingsError>;
    readonly finish: (state: string, code: string) => Effect.Effect<void, OpenRouterSignInError>;
    readonly invalidatePending: Effect.Effect<void>;
    readonly status: (state: string) => Effect.Effect<OpenRouterSignInStatus["status"]>;
  }
>()("supaterm/speech/OpenRouterSignIn") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  const currentKey = settings.getSettings.pipe(
    Effect.map((s) => s.cloudSpeechCredentials.openrouter),
  );
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const attempts = new Map<
    string,
    {
      readonly expiresAt: number;
      readonly status: OpenRouterSignInStatus["status"];
      readonly pending?: {
        readonly verifier: string;
        readonly previousKey: Redacted.Redacted<SettingsSecretValue>;
      };
    }
  >();
  const token = (size: number) => random.randomBytes(size).pipe(Effect.map(Base64Url.encode));

  const invalidatePending = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, entry] of attempts)
      if (entry.expiresAt <= now || entry.status === "pending") attempts.delete(id);
  });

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
    yield* settings.withSettingsSnapshot(({ cloudSpeechCredentials }) =>
      Effect.gen(function* () {
        yield* invalidatePending;
        while (attempts.size >= MAX_ATTEMPTS) attempts.delete(attempts.keys().next().value!);
        attempts.set(state, {
          status: "pending",
          pending: { verifier, previousKey: Redacted.make(cloudSpeechCredentials.openrouter) },
          expiresAt: now + Duration.toMillis(SIGN_IN_LIFETIME),
        });
      }),
    );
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
    return Redacted.make(key);
  });

  const finish = Effect.fn("OpenRouterSignIn.finish")(function* (state: string, code: string) {
    const now = yield* Clock.currentTimeMillis;
    const entry = attempts.get(state);
    if (!entry?.pending || entry.expiresAt <= now)
      return yield* new OpenRouterSignInError({ reason: "expired" });
    if (!code.trim() || code.length > 4096) {
      attempts.set(state, { status: "rejected", expiresAt: entry.expiresAt });
      return yield* new OpenRouterSignInError({ reason: "rejected" });
    }
    const { verifier, previousKey } = entry.pending;
    const exchanging = { status: "pending", expiresAt: entry.expiresAt } as const;
    const checkCurrent = Effect.gen(function* () {
      const current = yield* currentKey;
      if (
        attempts.get(state) !== exchanging ||
        !sameCredential(current, Redacted.value(previousKey)) ||
        (yield* Clock.currentTimeMillis) >= entry.expiresAt
      )
        return yield* new OpenRouterSignInError({ reason: "expired" });
    });
    const save = (key: Redacted.Redacted<string>) =>
      settings.updateSettings<ServerSettingsError | OpenRouterSignInError>(
        { cloudSpeechCredentials: { openrouter: Redacted.value(key) } },
        () => checkCurrent,
      );
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (attempts.get(state) !== entry)
          return yield* new OpenRouterSignInError({ reason: "expired" });
        attempts.set(state, exchanging);
        const result = yield* restore(
          exchange(verifier, code).pipe(
            Effect.timeoutOrElse({
              duration: "25 seconds",
              orElse: () => Effect.fail(new OpenRouterSignInError({ reason: "unavailable" })),
            }),
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                attempts.delete(state);
              }),
            ),
          ),
        ).pipe(Effect.flatMap(save), Effect.result);
        const error = result._tag === "Success" ? null : signInError(result.failure);
        if (attempts.get(state) === exchanging)
          attempts.set(state, {
            status: error?.reason ?? "signed-in",
            expiresAt: (yield* Clock.currentTimeMillis) + Duration.toMillis(SIGN_IN_LIFETIME),
          });
        if (error) return yield* error;
      }),
    );
  });

  const status = Effect.fn("OpenRouterSignIn.status")(function* (state: string) {
    const now = yield* Clock.currentTimeMillis;
    const entry = attempts.get(state);
    return entry && entry.expiresAt > now ? entry.status : ("expired" as const);
  });

  return OpenRouterSignIn.of({ start, finish, status, invalidatePending });
});

export const layer = Layer.effect(OpenRouterSignIn, make);
