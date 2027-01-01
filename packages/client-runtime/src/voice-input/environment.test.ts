import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentSpeechModel,
} from "@supaterm/contracts/speech";
import { encodeSpeechPcmRequest, speechPcm16ToFloat32 } from "@supaterm/shared/speech";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { BearerConnectionTarget, type PreparedConnection } from "../connection/model.ts";
import { errorI18nMessage } from "../errors/translatable.ts";
import * as RpcHttp from "../rpc/http.ts";
import { shouldRetryVoiceTranscription } from "../threadOutboxPolicy.ts";
import {
  finishOpenRouterSignIn,
  startOpenRouterSignIn,
  getCloudSpeechKeys,
  linkEnvironmentSpeechModels,
  requireCloudSpeechKey,
  installEnvironmentSpeechModel,
  speechModelDownloadErrorDetail,
  transcribeEnvironmentPcm,
} from "./environment.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const PREPARED: PreparedConnection = {
  environmentId: ENVIRONMENT_ID,
  label: "Remote environment",
  httpBaseUrl: "https://remote.example.test",
  socketUrl: "wss://remote.example.test/ws",
  httpAuthorization: { _tag: "Bearer", token: "token" },
  target: new BearerConnectionTarget({
    environmentId: ENVIRONMENT_ID,
    label: "Remote environment",
    connectionId: "connection-1",
  }),
};

const model = (
  state: EnvironmentSpeechModel["state"],
  active: boolean,
): EnvironmentSpeechModel => ({
  id: "voxtral-mini",
  name: "Voxtral Mini",
  description: "",
  size: 1,
  languages: ["en"],
  accuracy: 1,
  speed: 1,
  recommended: false,
  supportsStreaming: false,
  supportsLanguageDetection: false,
  supportsTranslation: false,
  active,
  state,
});

describe("installEnvironmentSpeechModel", () => {
  it.effect.each([
    {
      name: "selects the model once its download finishes",
      downloaded: model("installed", false),
      selects: true,
    },
  ])("$name", ({ downloaded, selects }) =>
    Effect.gen(function* () {
      const paths: string[] = [];
      const client = HttpClient.make((request) => {
        const path = new URL(request.url).pathname;
        paths.push(path);
        const answer = path.endsWith("/select") ? model("installed", true) : downloaded;
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, Response.json({ models: [answer] })),
        );
      });

      const { models } = yield* installEnvironmentSpeechModel(PREPARED, downloaded.id).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );

      expect(paths).toEqual([
        "/api/voice/models/download",
        ...(selects ? ["/api/voice/models/select"] : []),
      ]);
      expect(models[0]?.active).toBe(selects || downloaded.active);
    }),
  );
});

describe("linkEnvironmentSpeechModels", () => {
  it.effect("says when no file at the path matches a supported model", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        linkEnvironmentSpeechModels(PREPARED, "/models/other.gguf").pipe(
          Effect.provide(
            RpcHttp.layerRemoteHttpClient(() =>
              Promise.resolve(
                Response.json(
                  {
                    _tag: "EnvironmentRequestInvalidError",
                    code: "invalid_request",
                    reason: "speech_model_unmatched",
                    traceId: "trace-1",
                  },
                  { status: 400 },
                ),
              ),
            ),
          ),
        ),
      );
      expect(errorI18nMessage(error)).toEqual([
        "No file at that path matches a supported model variant that is not installed yet.",
      ]);
    }),
  );
});

describe("transcribeEnvironmentPcm", () => {
  const s16le = new Uint8Array(new Int16Array([16384, -32768]).buffer);
  it.effect.each([
    { name: "uploads 16-bit PCM as recorded to a server that reads it", voicePcm16: true },
    { name: "widens 16-bit PCM to Float32 for an older server", voicePcm16: false },
  ])("$name", ({ voicePcm16 }) =>
    Effect.gen(function* () {
      let body: ArrayBuffer | undefined;
      yield* transcribeEnvironmentPcm(
        {
          ...PREPARED,
          descriptor: {
            environmentId: ENVIRONMENT_ID,
            label: PREPARED.label,
            platform: { os: "linux", arch: "x64" },
            serverVersion: "1.0.0",
            orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
            capabilities: { voicePcm16 },
          },
        },
        { s16le },
        DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
        () => true,
      ).pipe(
        Effect.provide(
          RpcHttp.layerRemoteHttpClient(async (input, init) => {
            body = await new Request(input, init).arrayBuffer();
            return Response.json({ text: "hello" });
          }),
        ),
      );
      expect(new Uint8Array(body!)).toEqual(
        encodeSpeechPcmRequest(
          voicePcm16 ? { s16le } : speechPcm16ToFloat32(s16le),
          DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
        ),
      );
    }),
  );
});

it.effect.each([
  { method: "direct", origin: "https://remote.example.test", paste: false },
  { method: "direct", origin: "http://localhost:1234", paste: false },
  { method: "direct", origin: "http://192.0.2.1", paste: true },
  { method: "relay", origin: "https://example.relay.supaterm.alt", paste: true },
  {
    method: "unknown",
    origin: `https://${"ab".repeat(16)}.${"cd".repeat(16)}.relay.supaterm.alt`,
    paste: true,
  },
  { method: "direct-tunnel", origin: "https://example.com", paste: true },
  { method: "ssh", origin: "http://localhost:1234", paste: true },
] as const)(
  "chooses the OpenRouter return route for $method on $origin",
  ({ method, origin, paste }) =>
    Effect.gen(function* () {
      const signIn = yield* startOpenRouterSignIn({
        ...PREPARED,
        httpBaseUrl: origin,
        connectionMethod: method,
      }).pipe(
        Effect.provide(
          RpcHttp.layerRemoteHttpClient(async (input, init) => {
            const body = await new Request(input, init).json();
            expect(body).toEqual({
              callbackUrl: paste ? null : origin + "/api/voice/cloud/openrouter/callback",
            });
            return Response.json({ authorizationUrl: "https://openrouter.ai/auth", state: "test" });
          }),
        ),
      );
      expect(signIn.pasteCode).toBe(paste);
    }),
);

describe("finishOpenRouterSignIn", () => {
  it.effect("fails with the environment's sign-in error instead of a fetch failure", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        finishOpenRouterSignIn(PREPARED, "state", "code").pipe(
          Effect.provide(
            RpcHttp.layerRemoteHttpClient(() =>
              Promise.resolve(
                Response.json(
                  { _tag: "OpenRouterSignInError", reason: "rejected" },
                  { status: 422 },
                ),
              ),
            ),
          ),
        ),
      );
      expect(error._tag).toBe("OpenRouterSignInError");
      expect(error.message).toBe("OpenRouter didn’t accept this sign-in. Sign in again.");
    }),
  );
});

describe("requireCloudSpeechKey", () => {
  it.effect("asks the server to warm the OpenRouter catalog only when starting OpenRouter", () =>
    Effect.gen(function* () {
      const urls: string[] = [];
      const httpLayer = RpcHttp.layerRemoteHttpClient((input) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        urls.push(`${url.pathname}${url.search}`);
        return Promise.resolve(Response.json({ openai: true, xai: false, openrouter: true }));
      });

      yield* getCloudSpeechKeys(PREPARED).pipe(Effect.provide(httpLayer));
      yield* requireCloudSpeechKey(PREPARED, "openai").pipe(Effect.provide(httpLayer));
      yield* requireCloudSpeechKey(PREPARED, "openrouter").pipe(Effect.provide(httpLayer));

      expect(urls).toEqual([
        "/api/voice/cloud/keys",
        "/api/voice/cloud/keys",
        "/api/voice/cloud/keys?warm=openrouter",
      ]);
    }),
  );
});

describe("speechModelDownloadErrorDetail", () => {
  it.effect("reads the server-supplied detail from an EnvironmentInternalError", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        installEnvironmentSpeechModel(PREPARED, "model").pipe(
          Effect.provide(
            RpcHttp.layerRemoteHttpClient(() =>
              Promise.resolve(
                Response.json(
                  {
                    _tag: "EnvironmentInternalError",
                    code: "internal_error",
                    reason: "internal_error",
                    detail: "The model download server answered with HTTP 503.",
                    traceId: "trace-1",
                  },
                  { status: 500 },
                ),
              ),
            ),
          ),
        ),
      );
      expect(speechModelDownloadErrorDetail(error)).toBe(
        "The model download server answered with HTTP 503.",
      );
      expect(error.message).toBe("The model download server answered with HTTP 503.");
    }),
  );
});

describe("retrying a queued recording", () => {
  const invalidRequest = (reason: string) =>
    Response.json(
      { _tag: "EnvironmentRequestInvalidError", code: "invalid_request", reason, traceId: "trace" },
      { status: 400 },
    );
  it.effect.each([
    {
      name: "the relay reports the host offline",
      answer: () =>
        new Response(null, {
          status: 503,
          headers: { "x-supaterm-relay-error": "host-offline" },
        }),
      retries: true,
    },
    {
      name: "the host drops the request to restart",
      answer: () => new Response(null, { status: 503 }),
      retries: true,
    },
    {
      name: "the connection drops during the answer",
      answer: () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.error(new TypeError("Network request failed")),
          }),
        ),
      retries: true,
    },
    {
      name: "the host is still on the copy a dropped upload left behind",
      answer: () => invalidRequest("speech_busy"),
      retries: true,
    },
    {
      name: "the host refuses the recording",
      answer: () => invalidRequest("invalid_audio"),
      retries: false,
    },
    {
      name: "the answer is not JSON",
      answer: () => new Response("<html>"),
      retries: false,
    },
  ])("retries: $retries when $name", ({ answer, retries }) =>
    Effect.gen(function* () {
      const error = yield* transcribeEnvironmentPcm(
        PREPARED,
        new Uint8Array(4),
        DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
        () => true,
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, answer())),
          ),
        ),
        Effect.flip,
      );
      expect(shouldRetryVoiceTranscription(error)).toBe(retries);
    }),
  );
});
