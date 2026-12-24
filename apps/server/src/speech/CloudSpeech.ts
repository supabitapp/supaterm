import type { SecretReference } from "@supaterm/contracts/secretReference";
import type { ServerSettingsError } from "@supaterm/contracts/settings";
import { SettingsSecretValue, isSecretReference } from "@supaterm/contracts/settingsSecretValue";
import {
  CloudSpeechApiKey,
  CloudSpeechError,
  CloudSpeechModel,
  CloudSpeechModelId,
  EnvironmentSpeechTranscriptionResult,
  type CloudSpeechKeys,
  type CloudSpeechProvider,
  type SpeechAudioEncoding,
  type SpeechTranscriptionOptions,
} from "@supaterm/contracts/speech";
import * as SecretResolver from "@supaterm/secret-provider-core/server/SecretResolver";
import {
  cloudSpeechLanguages,
  effectiveSpeechLanguage,
  encodeSpeechPcm16,
} from "@supaterm/shared/speech";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ServerSettings from "../serverSettings.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import { applySpeechAliases, speechRecognitionWords } from "./customWords.ts";
import { removeSpeechFillerWords } from "./fillerWords.ts";
import { decodeSpeechPcm, SpeechInvalidAudioError } from "./SpeechService.ts";

const endpoints = {
  openai: { url: "https://api.openai.com/v1/audio/transcriptions", model: "gpt-transcribe" },
  xai: { url: "https://api.x.ai/v1/stt", model: "grok-voice-transcribe-2.0" },
  openrouter: { url: "https://openrouter.ai/api/v1/audio/transcriptions" },
  elevenlabs: { url: "https://api.elevenlabs.io/v1/speech-to-text", model: "scribe_v3" },
};
const authorize = (provider: CloudSpeechProvider, key: string) =>
  provider === "elevenlabs"
    ? HttpClientRequest.setHeader("xi-api-key", key)
    : HttpClientRequest.bearerToken(Redacted.make(key));
const OPENROUTER_CATALOG_URL =
  "https://openrouter.ai/api/v1/models?output_modalities=transcription&zdr=true";
const isApiKey = Schema.is(CloudSpeechApiKey);
const isModelId = Schema.is(CloudSpeechModelId);
const sameCredential = Schema.toEquivalence(SettingsSecretValue);
const OpenRouterCatalog = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.optionalKey(Schema.String) })),
});

const WAV_TAG_RIFF = 0x52494646;
const WAV_TAG_WAVE = 0x57415645;
const WAV_TAG_FMT = 0x666d7420;
const WAV_TAG_DATA = 0x64617461;

function wave(samples: Float32Array | { readonly s16le: Uint8Array }) {
  const pcm = samples instanceof Float32Array ? encodeSpeechPcm16(samples) : samples.s16le;
  const buffer = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, WAV_TAG_RIFF, false);
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(8, WAV_TAG_WAVE, false);
  view.setUint32(12, WAV_TAG_FMT, false);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, WAV_TAG_DATA, false);
  view.setUint32(40, buffer.byteLength - 44, true);
  new Uint8Array(buffer, 44).set(pcm);
  return new Uint8Array(buffer);
}

function elevenLabsAudioBody(audio: File, language: string, options: SpeechTranscriptionOptions) {
  const form = new FormData();
  form.set("model_id", endpoints.elevenlabs.model);
  if (language !== "auto") form.set("language_code", language);
  for (const term of speechRecognitionWords(
    options.speechHints,
    options.speechCustomWords.map(({ term }) => term),
    (term) => term.length <= 50 && !/[<>{}[\]\\]/.test(term) && term.split(/\s+/).length <= 5,
  )) {
    form.append("keyterms", term);
  }
  form.set("tag_audio_events", "false");
  form.set("file", audio);
  return HttpClientRequest.bodyFormData(form);
}

function audioBody(
  provider: "openai" | "xai",
  audio: File,
  language: string,
  options: SpeechTranscriptionOptions,
) {
  const form = new FormData();
  form.set("model", endpoints[provider].model);
  if (language !== "auto") form.set(provider === "openai" ? "languages[]" : "language", language);
  for (const term of speechRecognitionWords(
    options.speechHints,
    options.speechCustomWords.map(({ term }) => term),
    provider === "openai" ? (term) => !/[<>\r\n]/.test(term) : undefined,
  )) {
    form.append(provider === "openai" ? "keywords[]" : "keyterm", term);
  }
  if (provider === "xai") {
    if (language !== "auto") form.set("format", "true");
    form.set(
      "filler_words",
      String(!options.speechRemoveFillerWords || Boolean(options.speechCorrectionWord)),
    );
    if (!options.speechSilenceFiltering) form.set("vad_threshold", "0");
  }
  // xAI ignores options that follow the file part.
  form.set("file", audio);
  return HttpClientRequest.bodyFormData(form);
}

function openRouterBody(model: string, audio: Uint8Array, language: string, format: "wav" | "m4a") {
  return HttpClientRequest.bodyJsonUnsafe({
    model,
    input_audio: {
      data: Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString("base64"),
      format,
    },
    ...(language !== "auto" ? { language } : {}),
    provider: { zdr: true },
  });
}

export class CloudSpeech extends Context.Service<
  CloudSpeech,
  {
    readonly configured: (
      warm?: CloudSpeechProvider,
    ) => Effect.Effect<CloudSpeechKeys, ServerSettingsError>;
    /** OpenRouter's public transcription catalog, cached briefly on this server. */
    readonly models: Effect.Effect<ReadonlyArray<CloudSpeechModel>, CloudSpeechError>;
    readonly setKey: (
      provider: CloudSpeechProvider,
      key: Redacted.Redacted<string> | SecretReference | null,
    ) => Effect.Effect<void, ServerSettingsError>;
    readonly transcribe: (
      provider: CloudSpeechProvider,
      pcm: Uint8Array,
      options: SpeechTranscriptionOptions,
      model?: string | undefined,
      encoding?: SpeechAudioEncoding | "m4a",
    ) => Effect.Effect<string, CloudSpeechError | SpeechInvalidAudioError | ServerSettingsError>;
  }
>()("supaterm/speech/CloudSpeech") {}

export const layer = Layer.effect(
  CloudSpeech,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const resolver = yield* SecretResolver.SecretResolver;
    const http = yield* HttpClient.HttpClient;
    const scope = yield* Effect.scope;
    const credentials = settings.getSettings.pipe(
      Effect.map((value) => value.cloudSpeechCredentials),
    );
    const execute = (request: HttpClientRequest.HttpClientRequest) =>
      http.execute(request).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.updateService(Headers.CurrentRedactedNames, (names) => [...names, "xi-api-key"]),
      );
    const fetchCatalog = Effect.fn("CloudSpeech.catalog")(function* () {
      const unavailable = () =>
        new CloudSpeechError({ provider: "openrouter", reason: "unavailable" });
      const response = yield* execute(HttpClientRequest.get(OPENROUTER_CATALOG_URL)).pipe(
        Effect.mapError(unavailable),
      );
      if (response.status < 200 || response.status >= 300) return yield* unavailable();
      const { data } = yield* HttpClientResponse.schemaBodyJson(OpenRouterCatalog)(response).pipe(
        Effect.mapError(unavailable),
      );
      return data.flatMap(({ id, name }) =>
        isModelId(id) ? [{ id, name: name?.trim() || id }] : [],
      );
    });
    // The catalog is public, so the cache holds no credential or consent state.
    const models = yield* Effect.cachedWithTTL(
      fetchCatalog().pipe(
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () =>
            Effect.fail(new CloudSpeechError({ provider: "openrouter", reason: "unavailable" })),
        }),
      ),
      (exit) => (Exit.isSuccess(exit) ? "10 minutes" : 0),
    );
    const configured = Effect.fn("CloudSpeech.configured")(function* (warm?: CloudSpeechProvider) {
      const { openai, xai, openrouter, elevenlabs } = yield* credentials;
      const keys: CloudSpeechKeys = {
        openai: Boolean(openai),
        xai: Boolean(xai),
        openrouter: Boolean(openrouter),
        elevenlabs: Boolean(elevenlabs),
      };
      // Warm the public ZDR catalog while the user records so stopping does not wait on a cold fetch.
      if (warm === "openrouter" && keys.openrouter) {
        yield* models.pipe(Effect.ignore, Effect.forkIn(scope));
      }
      return keys;
    });
    const setKey = Effect.fn("CloudSpeech.setKey")(function* (
      provider: CloudSpeechProvider,
      key: Redacted.Redacted<string> | SecretReference | null,
    ) {
      yield* settings.updateSettings({
        cloudSpeechCredentials: {
          [provider]: Redacted.isRedacted(key) ? Redacted.value(key) : (key ?? ""),
        },
      });
    });
    const transcribe = Effect.fn("CloudSpeech.transcribe")(
      function* (
        provider: CloudSpeechProvider,
        pcm: Uint8Array,
        options: SpeechTranscriptionOptions,
        model?: string,
        encoding: SpeechAudioEncoding | "m4a" = "float32",
      ) {
        const source = (yield* credentials)[provider];
        if (!source) return yield* new CloudSpeechError({ provider, reason: "missing-key" });
        if (provider === "openrouter" && (!model || !isModelId(model)))
          return yield* new CloudSpeechError({ provider, reason: "model-unavailable" });
        // PCM16 goes straight into the WAV container without a Float32 widening round-trip.
        const audio =
          encoding === "m4a"
            ? pcm
            : yield* Effect.try({
                try: () => {
                  if (encoding === "pcm16") {
                    if (pcm.byteLength === 0 || pcm.byteLength % Int16Array.BYTES_PER_ELEMENT !== 0)
                      throw new Error("Invalid PCM16 audio.");
                    return wave({ s16le: pcm });
                  }
                  return wave(decodeSpeechPcm(pcm));
                },
                catch: () =>
                  new SpeechInvalidAudioError({
                    byteLength: pcm.byteLength,
                    message: "Invalid PCM audio.",
                  }),
              });
        const language = effectiveSpeechLanguage(cloudSpeechLanguages, options.speechLanguage);
        if (provider === "openrouter" && !(yield* models).some((entry) => entry.id === model))
          return yield* new CloudSpeechError({ provider, reason: "model-unavailable" });
        // A vault that locked since the last recording must not authorize a new upload.
        if (isSecretReference(source)) yield* resolver.invalidate([source]);
        const unreadable = () => new CloudSpeechError({ provider, reason: "unreadable-key" });
        const key = yield* requireSettingsSecret(resolver, source).pipe(
          Effect.mapError(unreadable),
        );
        if (!isApiKey(key)) return yield* unreadable();
        const format = encoding === "m4a" ? "m4a" : "wav";
        const file = () =>
          new File(
            [
              audio.buffer instanceof ArrayBuffer
                ? new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)
                : Uint8Array.from(audio),
            ],
            `dictation.${format}`,
            { type: format === "m4a" ? "audio/mp4" : "audio/wav" },
          );
        const request = HttpClientRequest.post(endpoints[provider].url).pipe(
          authorize(provider, key),
          provider === "openrouter"
            ? openRouterBody(model!, audio, language, format)
            : provider === "elevenlabs"
              ? elevenLabsAudioBody(file(), language, options)
              : audioBody(provider, file(), language, options),
        );
        const unavailable = (cause: unknown) =>
          new CloudSpeechError({ provider, reason: "unavailable", cause });
        // A catalog fetch or vault lookup may have outlived the credential it started with.
        const current = (yield* credentials)[provider];
        if (!current || !sameCredential(source, current))
          return yield* new CloudSpeechError({
            provider,
            reason: current ? "key-changed" : "missing-key",
          });
        const response = yield* execute(request).pipe(Effect.mapError(unavailable));
        // The error body is read after the deadline below, so it cannot cost the reason.
        if (response.status < 200 || response.status >= 300)
          return {
            rejected: response,
            reason:
              response.status === 429
                ? "rate-limit"
                : [401, 402, 403].includes(response.status)
                  ? "rejected-key"
                  : response.status === 404 && provider === "openrouter"
                    ? "model-unavailable"
                    : "unavailable",
          } as const;
        const { text } = yield* HttpClientResponse.schemaBodyJson(
          EnvironmentSpeechTranscriptionResult,
        )(response).pipe(Effect.mapError(unavailable));
        const corrected = applySpeechAliases(text, options.speechCustomWords);
        return (
          options.speechRemoveFillerWords
            ? removeSpeechFillerWords(corrected, language, options.speechCorrectionWord)
            : corrected
        ).trim();
      },
      (effect, provider) =>
        effect.pipe(
          Effect.timeoutOrElse({
            duration: "2 minutes",
            orElse: () => Effect.fail(new CloudSpeechError({ provider, reason: "unavailable" })),
          }),
          Effect.filterOrElse(
            (result) => typeof result === "string",
            ({ rejected, reason }) =>
              rejected.text.pipe(
                Effect.timeout("2 seconds"),
                Effect.orElseSucceed(() => ""),
                Effect.flatMap((body) =>
                  Effect.fail(
                    new CloudSpeechError({
                      provider,
                      reason,
                      cause: new Error(`HTTP ${rejected.status}: ${body.slice(0, 2000)}`),
                    }),
                  ),
                ),
              ),
          ),
        ),
    );
    return CloudSpeech.of({ configured, models, setKey, transcribe });
  }),
);
