import { whenLaunchSettled } from "../../lib/launchSettled";
import { translatableMessage } from "@supaterm/client-runtime/errors";
import { msg } from "gt-react-native";

import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { VoiceTranscriptionDestination } from "@supaterm/contracts/settings";
import {
  type CloudSpeechModelId,
  type CloudSpeechProvider,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
} from "@supaterm/contracts/speech";
import {
  getEnvironmentSpeechModels,
  getCloudSpeechKeys,
  getCloudSpeechModels,
  requireCloudSpeechKey,
  transcribeCloudPcm,
  getEnvironmentSpeechStatus,
  prewarmEnvironmentSpeech,
  transcribeEnvironmentPcm,
  VoiceTranscriptionError,
  type VoiceTranscriber,
  voiceDestinationDisconnected,
  whileConnected,
} from "@supaterm/client-runtime/voice-input";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import { voiceM4aMode, effectiveSpeechLanguage } from "@supaterm/shared/speech";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { launchFreshAtom } from "../../state/launch-fresh";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession, sessionHasScope } from "../../state/session";
import { threadOutboxManager } from "../../state/thread-outbox";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { getLocalVoiceTranscriber } from "../../native/voiceTranscription";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { createEnvironmentTranscriber } from "./environmentTranscriber";
import { readVoiceGrant, writeVoiceGrant, type VoiceGrant } from "./voiceGrantStorage";

const storedGrant = Atom.make(Effect.promise(readVoiceGrant)).pipe(Atom.keepAlive);
const choice = Atom.make<VoiceGrant | null | undefined>(undefined).pipe(Atom.keepAlive);
export const voiceGrantAtom = Atom.make((get) => {
  const chosen = get(choice);
  if (chosen !== undefined) return chosen;
  return AsyncResult.getOrElse(get(storedGrant), () => null);
});

let choiceRevision = 0;

type CloudDestination = Extract<VoiceTranscriptionDestination, { kind: "cloud" }>;
/** OpenRouter has no default model, so a cloud choice without one is no choice at all. */
function cloudVoiceDestination(
  environmentId: EnvironmentId,
  provider: CloudSpeechProvider,
  model?: CloudSpeechModelId,
): CloudDestination | null {
  if (provider === "openrouter")
    return model ? { kind: "cloud", environmentId, provider, model } : null;
  return { kind: "cloud", environmentId, provider };
}

export function chooseVoiceDestination(
  environmentId: EnvironmentId | null,
  provider?: CloudSpeechProvider,
  model?: CloudSpeechModelId,
) {
  choiceRevision++;
  // A failed change must not leave the old destination armed in this session.
  appAtomRegistry.set(choice, null);
  const destination: VoiceTranscriptionDestination | null =
    environmentId === null
      ? null
      : provider
        ? cloudVoiceDestination(environmentId, provider, model)
        : { kind: "environment", environmentId };
  const grant: VoiceGrant | null = destination && { id: uuidv4(), destination };
  writeVoiceGrant(grant);
  appAtomRegistry.set(choice, grant);
}

export function pendingCloudVoiceChoice(
  id: EnvironmentId,
  provider: CloudSpeechProvider,
  model?: CloudSpeechModelId,
) {
  const revision = ++choiceRevision;
  return () => {
    if (revision === choiceRevision) chooseVoiceDestination(id, provider, model);
  };
}

const native = requireOptionalNativeModule<{
  decodeRecording?: (uri: string) => Promise<Uint8Array>;
}>("SupatermVoiceTranscription");
export const hasEnvironmentVoiceCapture = typeof native?.decodeRecording === "function";

// Queued messages never wait for a launch: one in the background may not end until the person
// returns. Stays true once set, so delivery does not lose the connection it is using.
const recordingQueuedAtom = Atom.make(
  (get): boolean =>
    Option.getOrElse(get.self<boolean>(), () => false) ||
    Object.values(get(threadOutboxManager.queuedMessagesByThreadKeyAtom)).some((queue) =>
      queue.some((message) => message.voice !== undefined),
    ),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:recording-queued"));

async function whenLaunchSettledOrRecordingQueued() {
  let stop = () => {};
  const recordingQueued = new Promise<void>((resolve) => {
    stop = appAtomRegistry.subscribe(
      recordingQueuedAtom,
      (queued) => {
        if (queued) resolve();
      },
      { immediate: true },
    );
  });
  await Promise.race([whenLaunchSettled(), recordingQueued]);
  stop();
}

const voiceConnections = (capability: "voiceTranscription" | "cloudVoiceTranscription") =>
  Atom.family((id: EnvironmentId) =>
    Atom.make((get) => {
      const environment = get(environmentPresentations.presentationAtom(id));
      if (
        !hasEnvironmentVoiceCapture ||
        environment?.connection.phase !== "connected" ||
        !environment.serverConfig?.environment.capabilities[capability] ||
        !(get(recordingQueuedAtom) || get(launchFreshAtom)) ||
        !sessionHasScope(
          get(environmentSession.sessionStateAtom(id)),
          AuthOrchestrationOperateScope,
        )
      )
        return null;
      return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
    }),
  );
export const voiceConnectionAtom = voiceConnections("voiceTranscription");
export const cloudVoiceConnectionAtom = voiceConnections("cloudVoiceTranscription");

// React Native's XMLHttpRequest fetch follows redirects. Expo's native transport honors redirect: "error".
export function runSpeech<A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  signal?: AbortSignal,
  canSend: () => boolean = () => true,
) {
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        effect.pipe(
          Effect.provideService(FetchHttpClient.Fetch, async (url, options) => {
            if (signal?.aborted || !canSend())
              throw new VoiceTranscriptionError({
                code: "cancelled",
                ...translatableMessage(msg("Your transcription choice changed.")),
              });
            return expoFetch(url, { ...options, redirect: "error" });
          }),
          Effect.provide(context),
        ),
      ),
    ),
    { signal },
  );
}

export const voicePrewarmConnectionAtom = Atom.make((get) => {
  const grant = get(voiceGrantAtom);
  return grant?.destination.kind === "environment"
    ? get(voiceConnectionAtom(grant.destination.environmentId))
    : null;
});

export function prewarmVoiceDestination(prepared: PreparedConnection, canStart: () => boolean) {
  prewarmEnvironmentSpeech(
    prepared,
    (effect) => runSpeech(effect),
    () => canStart() && appAtomRegistry.get(voicePrewarmConnectionAtom) === prepared,
  );
}

// The connection is read when used, so a recording can start offline and be sent as a voice message.
function environmentTranscriber(
  registry: AtomRegistry.AtomRegistry,
  destination: VoiceTranscriptionDestination,
  canSend: () => boolean,
) {
  const cloud = destination.kind === "cloud" ? destination : undefined;
  const provider = cloud?.provider;
  const model = cloud?.provider === "openrouter" ? cloud.model : undefined;
  const readConnection = () => registry.get(destinationConnectionAtom(destination));
  const disconnected = () =>
    new VoiceTranscriptionError({
      code: "disconnected",
      ...translatableMessage(msg("Reconnect to transcribe this recording.")),
    });
  const request = async <A, E>(
    signal: AbortSignal,
    effect: (prepared: PreparedConnection) => Effect.Effect<A, E, HttpClient.HttpClient>,
  ) => {
    const prepared = readConnection();
    if (!prepared) throw disconnected();
    return whileConnected({
      registry,
      sessionAtom: environmentSession.transportSessionAtom(destination.environmentId),
      signal,
      disconnected,
      run: (signal) => runSpeech(effect(prepared), signal, canSend),
    });
  };
  return createEnvironmentTranscriber({
    canSend,
    prepare: async (signal) => {
      if (!readConnection()) return "auto";
      if (provider) {
        await request(signal, (prepared) => requireCloudSpeechKey(prepared, provider));
        return "auto";
      }
      const status = await request(signal, getEnvironmentSpeechStatus);
      if (!status.supported)
        throw new VoiceTranscriptionError({ code: "unavailable", message: status.reason });
      if (status.state === "missing-model")
        throw new VoiceTranscriptionError({
          code: "unavailable",
          ...translatableMessage(
            msg(
              "Install a transcription model for this environment in Settings → Voice, then try again.",
            ),
          ),
        });
      return status.languages
        ? effectiveSpeechLanguage(
            {
              languages: status.languages,
              supportsLanguageDetection: status.supportsLanguageDetection ?? false,
            },
            "auto",
          )
        : "auto";
    },
    get readM4a() {
      const mode = voiceM4aMode(readConnection()?.descriptor?.capabilities);
      return mode === "decode" || (mode === "passthrough" && provider !== undefined)
        ? (uri: string) => new File(uri).bytes()
        : undefined;
    },
    decode: (uri) => {
      if (!native?.decodeRecording)
        throw new VoiceTranscriptionError({
          code: "unavailable",
          ...translatableMessage(msg("Update Supaterm to transcribe on an environment.")),
        });
      return native.decodeRecording(uri);
    },
    upload: async (pcm, signal) =>
      (
        await request(signal, (prepared) =>
          provider
            ? transcribeCloudPcm(
                prepared,
                provider,
                pcm,
                DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
                canSend,
                model,
              )
            : transcribeEnvironmentPcm(
                prepared,
                pcm,
                DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
                canSend,
              ),
        )
      ).text,
  });
}

const speechAtom = <A, E>(
  id: EnvironmentId,
  read: (prepared: PreparedConnection) => Effect.Effect<A, E, HttpClient.HttpClient>,
  connectionAtom = voiceConnectionAtom,
  refetchOn?: Atom.Atom<unknown>,
) =>
  Atom.make((get) => {
    if (refetchOn) get(refetchOn);
    const prepared = get(connectionAtom(id));
    return prepared
      ? Effect.tryPromise({
          try: (signal) => runSpeech(read(prepared), signal),
          catch: (cause) =>
            new VoiceTranscriptionError({
              code: "unavailable",
              message: cause instanceof Error ? cause.message : String(cause),
            }),
        })
      : Effect.succeed(null);
  });

export const voiceSpeechStatusAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, getEnvironmentSpeechStatus),
);
// Settings updates keep unchanged fields by reference, so keys refetch only when a credential changes.
const cloudSpeechCredentialsAtom = Atom.family((id: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.presentationAtom(id))?.serverConfig?.settings
        .cloudSpeechCredentials,
  ),
);
export const cloudVoiceKeysAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, getCloudSpeechKeys, cloudVoiceConnectionAtom, cloudSpeechCredentialsAtom(id)),
);
export const cloudVoiceModelsAtom = Atom.family((id: EnvironmentId | null) =>
  id === null
    ? Atom.make(Effect.succeed(null))
    : speechAtom(id, getCloudSpeechModels, cloudVoiceConnectionAtom),
);
export const voiceSpeechModelsAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, (prepared) => getEnvironmentSpeechModels(prepared)),
);
// Fetched once for the model sheet; download progress polls the lighter list above.
export const voiceSpeechBenchmarksAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, (prepared) => getEnvironmentSpeechModels(prepared, true)),
);

function destinationConnectionAtom(destination: VoiceTranscriptionDestination) {
  return (destination.kind === "cloud" ? cloudVoiceConnectionAtom : voiceConnectionAtom)(
    destination.environmentId,
  );
}

/** Names the granted environment while it is out of reach, so the mic stays and can say so. */
export const disconnectedVoiceDestinationAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.dictationEnabled === false)
    return null;
  const grant = get(voiceGrantAtom);
  if (!grant || !hasEnvironmentVoiceCapture) return null;
  const environment = get(
    environmentPresentations.presentationAtom(grant.destination.environmentId),
  );
  return environment && voiceDestinationDisconnected(environment.connection.phase)
    ? environment.entry.target.label
    : null;
});

// null selects on-device; a grant with no usable transcriber must never fall back.
export const voiceRouteAtom = Atom.make((get) => {
  const grant = get(voiceGrantAtom);
  if (!grant) return null;
  const registry = get.registry;
  return {
    transcriber: hasEnvironmentVoiceCapture
      ? environmentTranscriber(
          registry,
          grant.destination,
          () => registry.get(voiceGrantAtom) === grant,
        )
      : null,
  };
});

/**
 * "checking" until the first availability probe settles; re-probed on foreground. The probe asks
 * the system's speech service, so it waits until the launch splash is gone or a recording needs it.
 */
export const localVoiceTranscriberAtom = makePermissionStatusAtom<
  VoiceTranscriber | null | "checking"
>({
  label: "mobile:voice-input:transcriber",
  initial: "checking",
  read: async () => {
    await whenLaunchSettledOrRecordingQueued();
    return getLocalVoiceTranscriber().catch(() => null);
  },
}).pipe(Atom.keepAlive);

export function currentVoiceDestination(): VoiceTranscriptionDestination | null {
  return appAtomRegistry.get(voiceGrantAtom)?.destination ?? null;
}

const sameDestination = Schema.toEquivalence(VoiceTranscriptionDestination);

/** Set while dictation records or transcribes; on-device and local models take one job at a time. */
export const dictationActiveAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-input:dictation-active"),
);

/** Everything a queued recording's transcription waits on, so a change wakes delivery. */
export const queuedVoiceTranscriptionInputsAtom = Atom.make((get) => {
  const grant = get(voiceGrantAtom);
  return {
    grant,
    grantLoading: get(choice) === undefined && AsyncResult.isInitial(get(storedGrant)),
    dictating: get(dictationActiveAtom),
    local: get(localVoiceTranscriberAtom),
    connection: grant ? get(destinationConnectionAtom(grant.destination)) : null,
  };
});

type QueuedVoiceTranscriber =
  | { readonly status: "ready"; readonly transcriber: VoiceTranscriber }
  | { readonly status: "wait" }
  | { readonly status: "unavailable"; readonly message: string };

/**
 * The transcriber for a recording queued for `destination`: null on this device, absent for
 * the current choice. A destination the user has since moved away from is never used.
 */
export function resolveQueuedVoiceTranscriber(
  destination: VoiceTranscriptionDestination | null | undefined,
): QueuedVoiceTranscriber {
  const { grant, grantLoading, dictating, local, connection } = appAtomRegistry.get(
    queuedVoiceTranscriptionInputsAtom,
  );
  if (grantLoading && destination !== null) return { status: "wait" };
  const wanted = destination === undefined ? (grant?.destination ?? null) : destination;
  if (wanted === null) {
    if (local === "checking" || dictating) return { status: "wait" };
    return local
      ? { status: "ready", transcriber: local }
      : {
          status: "unavailable",
          message: msg(
            "This device can't transcribe voice messages. Choose an environment in Settings → Voice.",
          ),
        };
  }
  if (!grant || !sameDestination(grant.destination, wanted)) {
    return {
      status: "unavailable",
      message: msg("Your transcription choice changed. Try again to use the current one."),
    };
  }
  const transcriber = appAtomRegistry.get(voiceRouteAtom)?.transcriber ?? null;
  if (!transcriber) {
    return {
      status: "unavailable",
      message: msg("Update Supaterm to transcribe on an environment."),
    };
  }
  return connection && !dictating ? { status: "ready", transcriber } : { status: "wait" };
}
