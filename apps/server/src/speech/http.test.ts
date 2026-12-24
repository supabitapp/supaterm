import { encodeSpeechPcmRequest } from "@supaterm/shared/speech";
// oxlint-disable effecttsgo/global-fetch-in-effect -- real HTTP streaming boundary test.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as OpenRouterSignIn from "./OpenRouterSignIn.ts";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@supaterm/contracts/auth";
import { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import {
  EnvironmentInternalError,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentVoiceHttpApi,
} from "@supaterm/contracts/environmentHttp";
import {
  CloudSpeechError,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentSpeechModel,
} from "@supaterm/contracts/speech";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as NetAddress from "effect/net/NetAddress";
import * as SpeechCleanupTagger from "./cleanup/CleanupTagger.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";
import * as SpeechService from "./SpeechService.ts";
import * as CloudSpeech from "./CloudSpeech.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { speechHttpApiLayer } from "./http.ts";

const decodeSessionId = Schema.decodeUnknownSync(AuthSessionId);
const decodeInternalError = Schema.decodeUnknownEffect(EnvironmentInternalError);

const principalWith = (scopes: ReadonlySet<AuthEnvironmentScope>) =>
  Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
    effect.pipe(
      Effect.provideService(EnvironmentAuthenticatedPrincipal, {
        sessionId: decodeSessionId("voice-test"),
        subject: "test",
        method: "bearer-access-token",
        scopes,
      }),
    ),
  );
const principal = (...scopes: AuthEnvironmentScope[]) => principalWith(new Set(scopes));

const makeCloudSpeech = (overrides: Partial<CloudSpeech.CloudSpeech["Service"]> = {}) =>
  Layer.succeed(
    CloudSpeech.CloudSpeech,
    CloudSpeech.CloudSpeech.of({
      configured: () => Effect.succeed({ openai: false, xai: false, openrouter: false }),
      models: Effect.succeed([]),
      setKey: () => Effect.void,
      transcribe: () => Effect.succeed(""),
      ...overrides,
    }),
  );

const makeSpeechService = (overrides: Partial<SpeechService.SpeechService["Service"]> = {}) =>
  Layer.succeed(
    SpeechService.SpeechService,
    SpeechService.SpeechService.of({
      status: Effect.succeed({ supported: false as const, reason: "test" }),
      prepareModel: Effect.void,
      unloadModel: () => Effect.void,
      models: () => Effect.succeed({ models: [] }),
      downloadModel: () => Effect.succeed({ models: [], cancelled: false }),
      linkModels: () => Effect.succeed({ models: [] }),
      selectModel: () => Effect.succeed({ models: [] }),
      cancelDownload: () => Effect.succeed({ models: [] }),
      updateAcceleration: () => Effect.succeed({ supported: false as const, reason: "test" }),
      updateModelUnloadTimeout: () => Effect.succeed({ supported: false as const, reason: "test" }),
      transcribe: () => Effect.succeed(""),
      startStream: () => Effect.die("not used"),
      removeModel: () => Effect.succeed({ models: [] }),
      ...overrides,
    }),
  );

const baseDependencies = Layer.mergeAll(
  ServerEnvironment.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ServerSettings.ServerSettingsService.layerTest()),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-speech-http-" })),
    Layer.provide(NodeServices.layer),
    Layer.provide(NodeCrypto.layer),
  ),
  ProviderRegistry.layerEmpty,
  Layer.succeed(
    TextGeneration.TextGeneration,
    TextGeneration.TextGeneration.of({
      generateCommitMessage: () => Effect.die("not used"),
      generatePrContent: () => Effect.die("not used"),
      generateBranchName: () => Effect.die("not used"),
      generateThreadTitle: () => Effect.die("not used"),
      generateReviewGuide: () => Effect.die("not used"),
      generateTranscriptionPostProcessing: () => Effect.die("not used"),
    }),
  ),
);

const makeVoiceRoutes = (options: {
  readonly auth: Layer.Layer<EnvironmentAuthenticatedAuth>;
  readonly lockedSettings?: ReadonlyArray<string>;
  readonly cloud?: Partial<CloudSpeech.CloudSpeech["Service"]>;
  readonly speech?: Partial<SpeechService.SpeechService["Service"]>;
  readonly speechLayer?: Layer.Layer<SpeechService.SpeechService>;
}) =>
  HttpApiBuilder.layer(HttpApi.make("environment").add(EnvironmentVoiceHttpApi)).pipe(
    Layer.provide(speechHttpApiLayer),
    Layer.provide(makeCloudSpeech(options.cloud)),
    Layer.provide(
      OpenRouterSignIn.layer.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(NodeCrypto.layer),
      ),
    ),
    Layer.provide(options.speechLayer ?? makeSpeechService(options.speech)),
    Layer.provide(options.auth),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest(
        {},
        options.lockedSettings && {
          organization: "Example Corp",
          lockedSettings: options.lockedSettings,
        },
      ),
    ),
    Layer.provide(baseDependencies),
  );

effectIt.effect("refuses OpenRouter authorization before creating a key under managed policy", () =>
  Effect.gen(function* () {
    const { handler, dispose } = HttpRouter.toWebHandler(
      makeVoiceRoutes({
        auth: principal(AuthSettingsWriteScope),
        lockedSettings: ["cloudSpeechCredentials"],
      }).pipe(Layer.provide(HttpServer.layerServices), Layer.provide(NodeServices.layer)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const context = yield* Layer.build(NodeServices.layer);
    const response = yield* Effect.promise(() =>
      handler(
        new Request("http://localhost/api/voice/cloud/openrouter/sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ callbackUrl: null }),
        }),
        context,
      ),
    );
    expect(response.status).toBe(403);
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      reason: "managed_policy_refused",
    });
  }).pipe(Effect.scoped),
);

effectIt.live("transcribes chunked audio longer than five minutes", () =>
  Effect.gen(function* () {
    const transcribe = vi.fn(() => Effect.succeed("transcript"));
    const routes = makeVoiceRoutes({
      auth: principal(AuthOrchestrationOperateScope),
      speech: {
        unloadModel: () => Effect.die("Settings write scope is required"),
        transcribe,
      },
    });
    yield* Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const server = yield* HttpServer.HttpServer;
      const address = server.address as NetAddress.InetAddress;
      const host = address._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
      const url = `http://${host}:${address.port}/api/voice/transcribe`;
      const select = yield* Effect.promise(() =>
        fetch(new URL("models/select", url), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ modelId: "test" }),
        }),
      );
      expect(select.status).toBe(403);
      const unload = yield* Effect.promise(() =>
        fetch(new URL("models/unload", url), { method: "POST" }),
      );
      expect(unload.status).toBe(403);
      const changeKey = yield* Effect.promise(() =>
        fetch(new URL("cloud/xai/key", url), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ key: "fixture" }),
        }),
      );
      expect(changeKey.status).toBe(403);
      const pcm = new Uint8Array(new Float32Array(16_000 * 6 * 60).buffer);
      const body = encodeSpeechPcmRequest(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
      const response = yield* Effect.promise(() =>
        fetch(url, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(body.subarray(0, body.length / 2));
              controller.enqueue(body.subarray(body.length / 2));
              controller.close();
            },
          }),
          duplex: "half",
        } as RequestInit),
      );
      expect(response.status).toBe(200);
      expect(transcribe).toHaveBeenCalledWith(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, "float32");
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest));
  }),
);

effectIt.effect(
  "keeps keys write-only and returns provider failures without an auth challenge",
  () =>
    Effect.gen(function* () {
      let stored = false;
      const reference = { provider: "work", reference: "op://Work/Voice/key" };
      const scopes = new Set<AuthEnvironmentScope>([
        AuthOrchestrationOperateScope,
        AuthSettingsWriteScope,
      ]);
      const configured = vi.fn();
      const save = vi.fn();
      const transcribe = vi.fn();
      const linkedModel: EnvironmentSpeechModel = {
        id: "fixture/model",
        name: "Fixture",
        description: "",
        size: 1,
        languages: ["en"],
        accuracy: 0,
        speed: 0,
        recommended: false,
        supportsStreaming: false,
        supportsLanguageDetection: false,
        supportsTranslation: false,
        active: true,
        state: "installed",
        linkedFrom: "/home/someone/models/fixture.gguf",
      };
      const { handler, dispose } = HttpRouter.toWebHandler(
        makeVoiceRoutes({
          auth: principalWith(scopes),
          cloud: {
            configured: (warm) =>
              Effect.sync(() => {
                configured(warm);
                return { openai: stored, xai: false };
              }),
            models: Effect.succeed([{ id: "acme/transcribe-1", name: "Acme Transcribe" }]),
            setKey: (provider, key) =>
              Effect.sync(() => {
                save(provider, key);
                stored =
                  provider === "openai" &&
                  Redacted.isRedacted(key) &&
                  Redacted.value(key) === "fixture";
              }),
            transcribe: (provider, bytes, _options, model, encoding) => {
              transcribe(provider, model, encoding, bytes);
              return Effect.fail(new CloudSpeechError({ provider, reason: "rejected-key" }));
            },
          },
          speech: {
            models: () => Effect.succeed({ models: [linkedModel] }),
            downloadModel: () => Effect.succeed({ models: [linkedModel], cancelled: true }),
          },
        }).pipe(Layer.provide(HttpServer.layerServices), Layer.provide(NodeServices.layer)),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const context = yield* Layer.build(NodeServices.layer);
      const call = (path: string, init?: RequestInit) =>
        Effect.promise(() =>
          handler(new Request(`http://localhost/api/voice/cloud/${path}`, init), context),
        );
      const startSignIn = (callbackUrl: string | null) =>
        call("openrouter/sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ callbackUrl }),
        });
      scopes.delete(AuthSettingsWriteScope);
      expect((yield* startSignIn(null)).status).toBe(403);
      scopes.add(AuthSettingsWriteScope);
      expect(
        (yield* startSignIn("http://example.com/api/voice/cloud/openrouter/callback")).status,
      ).toBe(400);
      const callbackUrl = "https://example.com/api/voice/cloud/openrouter/callback";
      const started = yield* startSignIn(callbackUrl);
      expect(started.status).toBe(200);
      const signIn = yield* Effect.promise(() => started.json());
      expect(new URL(signIn.authorizationUrl).searchParams.get("callback_url")).toBe(callbackUrl);
      const denied = yield* call(`openrouter/callback?state=${signIn.state}&error=access_denied`);
      expect(denied.status).toBe(400);
      const status = yield* call("openrouter/sign-in/status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: signIn.state }),
      });
      expect(yield* Effect.promise(() => status.json())).toEqual({ status: "rejected" });
      const invalid = yield* call("openrouter/callback?state=unknown&code=unused");
      expect(invalid.status).toBe(400);
      expect(invalid.headers.get("cache-control")).toBe("no-store");
      expect(save).not.toHaveBeenCalled();
      const saved = yield* call("openai/key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "fixture" }),
      });
      expect(saved.status).toBe(204);
      expect(yield* Effect.promise(() => saved.text())).toBe("");
      const keys = yield* call("keys");
      expect(yield* Effect.promise(() => keys.json())).toEqual({
        openai: true,
        xai: false,
      });
      expect(configured).toHaveBeenLastCalledWith(undefined);
      const warmKeys = yield* call("keys?warm=openrouter");
      expect(warmKeys.status).toBe(200);
      expect(configured).toHaveBeenLastCalledWith("openrouter");
      const setReference = (key: unknown) =>
        call("xai/key", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ key }),
        });
      // A reference needs the scope that saving it through settings would.
      const refused = yield* setReference(reference);
      expect(refused.status).toBe(403);
      expect(yield* Effect.promise(() => refused.json())).toMatchObject({
        requiredScope: AuthProvidersManageScope,
      });
      expect(save).toHaveBeenCalledTimes(1);
      scopes.add(AuthProvidersManageScope);
      expect((yield* setReference(reference)).status).toBe(204);
      expect(save).toHaveBeenLastCalledWith("xai", reference);
      expect((yield* setReference(reference.reference)).status).toBe(400);
      expect(save).toHaveBeenCalledTimes(2);
      const failed = yield* call("openai/transcribe", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: encodeSpeechPcmRequest(new Uint8Array(4), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
      });
      expect(failed.status).toBe(422);
      expect(yield* Effect.promise(() => failed.json())).toEqual({
        _tag: "CloudSpeechError",
        provider: "openai",
        reason: "rejected-key",
      });
      expect(transcribe).toHaveBeenLastCalledWith(
        "openai",
        undefined,
        "float32",
        new Uint8Array(4),
      );
      const recording = new TextEncoder().encode("....ftypM4A ...");
      const compressed = encodeSpeechPcmRequest(recording, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
      const header = new DataView(compressed.buffer);
      header.setUint32(0, header.getUint32(0, true) + 0x4000_0000, true);
      const sendRecording = () =>
        call("openai/transcribe", {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: compressed,
        });
      expect((yield* sendRecording()).status).toBe(422);
      expect(transcribe).toHaveBeenLastCalledWith("openai", undefined, "m4a", recording);
      compressed.fill(0, -recording.length);
      expect((yield* sendRecording()).status).toBe(400);
      expect(transcribe).toHaveBeenCalledTimes(2);
      const catalog = yield* call("openrouter/models");
      expect(yield* Effect.promise(() => catalog.json())).toEqual({
        models: [{ id: "acme/transcribe-1", name: "Acme Transcribe" }],
      });
      const audio = {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: encodeSpeechPcmRequest(new Uint8Array(4), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
      };
      expect((yield* call("openrouter/transcribe?model=openrouter%2Fauto", audio)).status).toBe(
        400,
      );
      expect((yield* call("openrouter/transcribe?model=acme%2Ftranscribe-1", audio)).status).toBe(
        422,
      );
      expect(transcribe).toHaveBeenLastCalledWith(
        "openrouter",
        "acme/transcribe-1",
        "float32",
        new Uint8Array(4),
      );
      // Naming a path on the environment needs filesystem access, not only settings access.
      const link = yield* Effect.promise(() =>
        handler(
          new Request("http://localhost/api/voice/models/link", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ path: "/models" }),
          }),
          context,
        ),
      );
      expect(link.status).toBe(403);
      const listed = yield* Effect.promise(() =>
        handler(new Request("http://localhost/api/voice/models"), context),
      );
      expect(yield* Effect.promise(() => listed.text())).not.toContain("/home/someone");
      const downloaded = yield* Effect.promise(() =>
        handler(
          new Request("http://localhost/api/voice/models/download", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ modelId: linkedModel.id }),
          }),
          context,
        ),
      );
      expect(downloaded.status).toBe(200);
      const { linkedFrom: _, ...publicModel } = linkedModel;
      expect(yield* Effect.promise(() => downloaded.json())).toEqual({
        models: [publicModel],
        cancelled: true,
      });
    }),
);

effectIt.effect.each([
  {
    error: new SpeechService.SpeechInvalidAudioError({ byteLength: 3, message: "invalid PCM" }),
    reason: "invalid_audio",
  },
  {
    error: new SpeechService.SpeechBusyError({ operation: "transcription" }),
    reason: "speech_busy",
  },
  {
    error: new SpeechService.SpeechModelUnmatchedError({ source: "/models/other.gguf" }),
    reason: "speech_model_unmatched",
  },
])("returns a typed client error for $reason instead of HTTP 500", ({ error, reason }) =>
  Effect.gen(function* () {
    // Only authentication and the native service are replaced; exercise the actual HTTP handlers and codecs.
    const transcribe = vi.fn(() => Effect.fail(error));
    const { handler, dispose } = HttpRouter.toWebHandler(
      makeVoiceRoutes({
        auth: principal(AuthOrchestrationOperateScope),
        speech: { transcribe },
      }).pipe(Layer.provide(HttpServer.layerServices), Layer.provide(NodeServices.layer)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const request = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: encodeSpeechPcmRequest(new Uint8Array(3), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
    });
    const context = yield* Layer.build(NodeServices.layer);
    const response = yield* Effect.promise(() => handler(request, context));
    expect(transcribe).toHaveBeenCalledWith(
      new Uint8Array(3),
      DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      "float32",
    );
    expect(response.status).toBe(400);
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      code: "invalid_request",
      reason,
    });
  }),
);

effectIt.effect(
  "surfaces safe download failure detail on /api/voice/models/download and omits raw defects",
  () =>
    Effect.gen(function* () {
      const tlsCause = new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request: HttpClientRequest.get("https://huggingface.co/secret-org/model?token=secret"),
          cause: new TypeError("fetch failed", {
            cause: Object.assign(new Error("self signed certificate in certificate chain"), {
              code: "SELF_SIGNED_CERT_IN_CHAIN",
            }),
          }),
        }),
      });
      let nextFailure: "tls" | "defect" = "tls";
      const speechLayer = SpeechService.layer.pipe(
        Layer.provide(
          Layer.succeed(
            SpeechModelStore.SpeechModelStore,
            SpeechModelStore.SpeechModelStore.of({
              isReady: () => Effect.succeed(false),
              installedPath: () => Effect.undefined,
              download: () =>
                nextFailure === "tls"
                  ? Effect.fail(tlsCause)
                  : Effect.fail(
                      PlatformError.systemError({
                        _tag: "Unknown",
                        module: "FileSystem",
                        method: "writeFile",
                        cause: new Error("raw /secret/path defect"),
                      }),
                    ),
              link: () => Effect.succeed([]),
              linkedFrom: () => Effect.undefined,
              remove: () => Effect.void,
            }),
          ),
        ),
        Layer.provide(
          Layer.succeed(
            SpeechCleanupTagger.SpeechCleanupTagger,
            SpeechCleanupTagger.SpeechCleanupTagger.of({
              clean: () => Effect.undefined,
              release: Effect.void,
            }),
          ),
        ),
        Layer.provide(ServerSettings.ServerSettingsService.layerTest()),
        Layer.provide(NodeServices.layer),
        Layer.orDie,
      );
      const { handler, dispose } = HttpRouter.toWebHandler(
        makeVoiceRoutes({
          auth: principal(AuthSettingsWriteScope),
          speechLayer,
        }).pipe(Layer.provide(HttpServer.layerServices), Layer.provide(NodeServices.layer)),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const context = yield* Layer.build(NodeServices.layer);
      const post = () =>
        Effect.promise(() =>
          handler(
            new Request("http://localhost/api/voice/models/download", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ modelId: "handy-computer/parakeet-unified-en-0.6b-gguf" }),
            }),
            context,
          ),
        );

      const tlsResponse = yield* post();
      expect(tlsResponse.status).toBe(500);
      const tlsDecoded = yield* decodeInternalError(
        yield* Effect.promise(() => tlsResponse.json()),
      );
      expect(tlsDecoded.detail).toContain("SELF_SIGNED_CERT_IN_CHAIN");
      expect(tlsDecoded.detail).toContain("NODE_USE_SYSTEM_CA=1");
      expect(tlsDecoded.detail).toContain("NODE_EXTRA_CA_CERTS");
      expect(tlsDecoded.detail).not.toContain("token=secret");
      expect(tlsDecoded.message).toBe(tlsDecoded.detail);

      nextFailure = "defect";
      const rawResponse = yield* post();
      expect(rawResponse.status).toBe(500);
      const rawDecoded = yield* decodeInternalError(
        yield* Effect.promise(() => rawResponse.json()),
      );
      expect(rawDecoded.detail).toBeUndefined();
      expect(rawDecoded.message).toBe(
        "The environment failed to answer this request (internal_error).",
      );
    }),
);
