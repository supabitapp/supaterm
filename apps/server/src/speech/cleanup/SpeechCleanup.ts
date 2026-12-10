// @effect-diagnostics nodeBuiltinImport:off - Effect has no incremental digest.
import * as EffectNodeStream from "@effect/platform-node/NodeStream";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as NodeCrypto from "node:crypto";

import type { SpeechTranscriptionOptions } from "@supaterm/contracts";

import * as ServerConfig from "../../config.ts";
import { openZipArchive } from "../../zipArchive.ts";
import { speechRecognitionWords } from "../customWords.ts";
import { mentionsCorrectionCue, removeSpeechFillerWords } from "../fillerWords.ts";
import type { Asr } from "./config.ts";
import { type CleanupInference, openCleanupInference } from "./inference.ts";
import { CompoundVocabulary } from "./post.ts";
import { type CleanupRuntime, makeCleanupRuntime, WARM_UP } from "./runtime.ts";
import { protectedTerms } from "./safety.ts";
import { cleanTranscript } from "./transcript.ts";

const ARTIFACT = {
  name: "cleanup-tagger-3",
  url: "https://github.com/anomalyco/hex/releases/download/model-cleanup-tagger-3/HexCleanupTagger-3-onnx.zip",
  bytes: 26_975_342,
  sha256: "e8e468e3e36b45a0c62f6aab136a49ecb0de451e43690f02bffe5303140c42ce",
  root: "cleanup-v3/",
  files: {
    tokenizer: "tokenizer.json",
    runtime: "runtime.json",
    model: "cleanup_tagger_v3.int8.onnx",
  },
  maxUnpackedBytes: 64 * 1024 * 1024,
} as const;
const PIN = ".pin";

const WARM_BUDGET_MS = 350;
const PER_WINDOW_MS = 250;
const LOADING_BUDGET_MS = 1_000;
const WORDS_PER_WINDOW = 140;
const IDLE_UNLOAD = "15 minutes";

export class SpeechCleanupError extends Schema.TaggedError<SpeechCleanupError>()(
  "SpeechCleanupError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}

/** The tagger reads English only; "auto" says nothing about the language. */
const cleansLanguage = (language: string | undefined) =>
  language?.trim().split(/[-_]/u, 1)[0]?.toLowerCase() === "en";

/** Recognizers built on Parakeet's decoder write unpunctuated, lowercase text. */
const cleanupAsrFamily = (modelId: string | undefined): Asr =>
  modelId !== undefined && /parakeet|nemotron|orukeet/iu.test(modelId) ? "parakeet" : "qwen3";

const cleanupBudgetMs = (text: string, loaded: boolean) => {
  if (!loaded) return LOADING_BUDGET_MS;
  const windows = text
    .split("\n")
    .map((line) => Math.ceil(line.split(/\s+/u).filter(Boolean).length / WORDS_PER_WINDOW))
    .reduce((sum, count) => sum + count, 0);
  return Math.min(LOADING_BUDGET_MS, WARM_BUDGET_MS + PER_WINDOW_MS * Math.max(0, windows - 1));
};

export type SpeechCleanupRequest = {
  readonly options: SpeechTranscriptionOptions;
  /** The language the recognizer wrote in, when known. */
  readonly language: string | undefined;
  readonly modelId: string | undefined;
};

/** The person's own spellings may join split words; hints and the correction cue are only kept. */
type CleanupWords = { readonly spellings: readonly string[]; readonly kept: readonly string[] };

const cleanupWords = (options: SpeechTranscriptionOptions): CleanupWords => {
  const spellings = options.speechCustomWords.map(({ term }) => term);
  return { spellings, kept: speechRecognitionWords(options.speechHints, spellings) };
};

export class SpeechCleanup extends Context.Service<
  SpeechCleanup,
  {
    /**
     * Removes filler words when the person asked for it: English goes through the on-device
     * tagger, which also fixes punctuation, and anything it cannot answer in time uses word lists.
     */
    readonly finalize: (text: string, request: SpeechCleanupRequest) => Effect.Effect<string>;
    /** Downloads the tagger if missing and loads it, so the next transcript finds it warm. */
    readonly prepare: (request: Omit<SpeechCleanupRequest, "modelId">) => Effect.Effect<void>;
  }
>()("supaterm/speech/cleanup/SpeechCleanup") {}

type Tagger = (text: string, asr: Asr, words: CleanupWords) => Effect.Effect<Option.Option<string>>;

const finalizeWith = (tagger: Tagger) =>
  Effect.fn("SpeechCleanup.finalize")(function* (
    text: string,
    { options, language, modelId }: SpeechCleanupRequest,
  ) {
    if (!options.speechRemoveFillerWords) return text.trim();
    const listed = removeSpeechFillerWords(text, language, options.speechCorrectionWord).trim();
    // Transcript cleanup reads the person's correction cue, so a transcript that says it keeps it.
    if (
      listed === "" ||
      !cleansLanguage(language) ||
      mentionsCorrectionCue(text, options.speechCorrectionWord)
    )
      return listed;
    const cleaned = yield* tagger(text, cleanupAsrFamily(modelId), cleanupWords(options));
    return Option.getOrElse(cleaned, () => listed).trim();
  });

type Loaded = { readonly runtime: CleanupRuntime; readonly inference: CleanupInference };

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const config = yield* ServerConfig.ServerConfig;
  const scope = yield* Effect.scope;
  const services = yield* Effect.context<never>();
  const root = path.join(config.stateDir, "speech", "cleanup");
  const folder = path.join(root, ARTIFACT.name);
  const file = (name: string) => path.join(folder, name);

  let installing: Fiber.Fiber<void> | undefined;
  let loading: Promise<Loaded> | undefined;
  let loaded = false;
  let unloadFiber: Fiber.Fiber<void> | undefined;

  const failure = (detail: string, cause?: unknown) => new SpeechCleanupError({ detail, cause });

  const isInstalled = fs.readFileString(file(PIN)).pipe(
    Effect.map((pin) => pin === ARTIFACT.sha256),
    Effect.orElseSucceed(() => false),
  );

  const download = Effect.fn("SpeechCleanup.download")(function* (archivePath: string) {
    const response = yield* http
      .execute(HttpClientRequest.get(ARTIFACT.url))
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const hash = NodeCrypto.createHash("sha256");
    let received = 0;
    yield* response.stream.pipe(
      Stream.tap((chunk) =>
        Effect.suspend(() => {
          received += chunk.byteLength;
          if (received > ARTIFACT.bytes)
            return Effect.fail(new SpeechCleanupError({ detail: "The download was too large." }));
          hash.update(chunk);
          return Effect.void;
        }),
      ),
      Stream.run(fs.sink(archivePath, { flag: "wx", mode: 0o600 })),
    );
    if (received !== ARTIFACT.bytes || hash.digest("hex") !== ARTIFACT.sha256)
      return yield* new SpeechCleanupError({
        detail: "The download failed its size or SHA-256 check.",
      });
  });

  const extract = Effect.fn("SpeechCleanup.extract")(function* (
    archivePath: string,
    destination: string,
  ) {
    const archive = yield* openZipArchive(archivePath, failure);
    const wanted = new Set<string>(Object.values(ARTIFACT.files));
    const found = new Set<string>();
    let unpacked = 0;
    yield* fs.makeDirectory(destination);
    for (;;) {
      const entry = yield* archive.next;
      if (!entry) break;
      const name = entry.fileName.startsWith(ARTIFACT.root)
        ? entry.fileName.slice(ARTIFACT.root.length)
        : "";
      if (!wanted.has(name)) continue;
      unpacked += entry.uncompressedSize;
      if (unpacked > ARTIFACT.maxUnpackedBytes || found.has(name))
        return yield* new SpeechCleanupError({ detail: "The model archive is malformed." });
      found.add(name);
      yield* Effect.gen(function* () {
        const readable = yield* archive.streamEntry(entry);
        yield* EffectNodeStream.fromReadable<Uint8Array, SpeechCleanupError>({
          evaluate: () => readable,
          onError: (cause) => failure("Could not unpack the cleanup model.", cause),
        }).pipe(Stream.run(fs.sink(path.join(destination, name), { flag: "wx", mode: 0o600 })));
      }).pipe(Effect.scoped);
    }
    if (found.size !== wanted.size)
      return yield* new SpeechCleanupError({ detail: "The model archive is incomplete." });
    yield* fs.writeFileString(path.join(destination, PIN), ARTIFACT.sha256, { mode: 0o600 });
  }, Effect.scoped);

  const install = Effect.gen(function* () {
    yield* fs.makeDirectory(root, { recursive: true });
    const staging = yield* fs.makeTempDirectoryScoped({ directory: root, prefix: ".install-" });
    const archivePath = path.join(staging, "model.zip");
    const unpacked = path.join(staging, "model");
    yield* download(archivePath);
    yield* extract(archivePath, unpacked);
    yield* fs.remove(folder, { recursive: true, force: true });
    yield* fs.rename(unpacked, folder);
  }).pipe(
    Effect.scoped,
    Effect.timeout("10 minutes"),
    Effect.tapCause((cause) => Effect.logWarning("Speech cleanup model download failed", cause)),
    Effect.ignore,
    Effect.ensuring(
      Effect.sync(() => {
        installing = undefined;
      }),
    ),
  );

  const startInstall = Effect.suspend(() =>
    installing
      ? Effect.void
      : Effect.forkIn(install, scope).pipe(
          Effect.tap((fiber) =>
            Effect.sync(() => {
              installing = fiber;
            }),
          ),
          Effect.asVoid,
        ),
  );

  const readModelFiles = Effect.all({
    tokenizer: fs.readFileString(file(ARTIFACT.files.tokenizer)),
    runtime: fs.readFileString(file(ARTIFACT.files.runtime)),
  });

  const loadModel = (): Promise<Loaded> => {
    if (loading) return loading;
    const forget = () => {
      if (loading !== current) return;
      loading = undefined;
      loaded = false;
    };
    const current = Effect.runPromiseWith(services)(readModelFiles).then(async (files) => {
      const runtime = makeCleanupRuntime(files);
      const inference = await openCleanupInference(file(ARTIFACT.files.model), forget);
      try {
        await runtime.score(inference, [WARM_UP], "qwen3", AbortSignal.timeout(10_000));
      } catch (error) {
        await inference.close();
        throw error;
      }
      if (loading === current) loaded = true;
      return { runtime, inference };
    });
    loading = current;
    current.catch(forget);
    return current;
  };

  // A load still in progress closes its worker when it settles; shutdown does not wait for it.
  const unload = Effect.sync(() => {
    const current = loading;
    loading = undefined;
    loaded = false;
    void current?.then((model) => model.inference.close()).catch(() => undefined);
  });

  const scheduleUnload = Effect.suspend(() =>
    (unloadFiber ? Fiber.interrupt(unloadFiber) : Effect.void).pipe(
      Effect.andThen(Effect.forkIn(Effect.sleep(IDLE_UNLOAD).pipe(Effect.andThen(unload)), scope)),
      Effect.tap((fiber) =>
        Effect.sync(() => {
          unloadFiber = fiber;
        }),
      ),
      Effect.asVoid,
    ),
  );

  yield* Effect.addFinalizer(() => unload);

  const prepare = Effect.fn("SpeechCleanup.prepare")(function* ({
    options,
    language,
  }: Omit<SpeechCleanupRequest, "modelId">) {
    if (!options.speechRemoveFillerWords || !cleansLanguage(language)) return;
    if (!(yield* isInstalled)) return yield* startInstall;
    yield* Effect.sync(() => void loadModel().catch(() => undefined));
    yield* scheduleUnload;
  });

  const clean = Effect.fn("SpeechCleanup.clean")(function* (
    text: string,
    asr: Asr,
    words: CleanupWords,
  ) {
    if (!(yield* isInstalled)) {
      yield* startInstall;
      return Option.none<string>();
    }
    const budget = cleanupBudgetMs(text, loaded);
    const cleaned = yield* Effect.tryPromise({
      try: async (signal) => {
        const model = await loadModel();
        return cleanTranscript(
          text,
          {
            asr,
            config: model.runtime.config,
            terms: protectedTerms(words.kept),
            compounds: CompoundVocabulary.of(words.spellings),
          },
          (lines) => model.runtime.score(model.inference, lines, asr, signal),
        );
      },
      catch: (cause) => failure("The cleanup model could not answer.", cause),
    }).pipe(
      Effect.timeoutOrElse({
        duration: budget,
        orElse: () => Effect.fail(failure(`The cleanup took longer than ${budget} ms.`)),
      }),
      Effect.asSome,
      Effect.catch((error) =>
        Effect.logWarning("Speech cleanup kept the transcript as heard", error.detail).pipe(
          Effect.as(Option.none<string>()),
        ),
      ),
    );
    yield* scheduleUnload;
    return cleaned;
  });

  return SpeechCleanup.of({ finalize: finalizeWith(clean), prepare });
});

export const layer = Layer.effect(SpeechCleanup, make);

/** Without a tagger argument, every transcript falls back to the word lists. */
export const layerTest = (tagger: Tagger = () => Effect.succeedNone) =>
  Layer.succeed(
    SpeechCleanup,
    SpeechCleanup.of({
      finalize: finalizeWith(tagger),
      prepare: Effect.fn("SpeechCleanup.prepare")(() => Effect.void),
    }),
  );
