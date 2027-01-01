import {
  postProcessEnvironmentTranscript,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
  whileConnected,
} from "@supaterm/client-runtime/voice-input";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import { getMessages, msg, type M } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { environmentSession, readPreparedConnection } from "../state/session";
import { VoiceMessageError, type QueuedVoiceTranscriber } from "../state/threadOutboxVoice";
import type { OutboxVoice } from "../state/threadOutboxSchema";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "./appleSpeech";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { bindAudioGrant, readCleanupGrant } from "./voiceConsent";
import { cleanupContext } from "./voiceInputSession";

const waitingToConnect = (m: M) =>
  new VoiceMessageError({
    message: m(msg("Waiting for the voice destination to connect.")),
    retryable: true,
  });

const consentWithdrawn = (m: M) =>
  new VoiceMessageError({
    message: m(
      msg("Voice settings changed after this message was recorded, so it was not transcribed."),
    ),
    retryable: false,
  });

async function transcribeWithAppleSpeech(
  voice: OutboxVoice,
  pcm: Uint8Array,
  hasAudioConsent: () => boolean,
  m: M,
) {
  const appleSpeech = window.desktopBridge?.appleSpeech;
  const locale =
    voice.locale !== "auto"
      ? voice.locale
      : (resolveAppleSpeechLocale(
          readAppleSpeechLocales(),
          voice.transcription.speechLanguage,
          window.desktopBridge?.getPreferredSystemLanguages?.() ?? [],
        ) ?? navigator.language);
  const unavailable = () =>
    new VoiceMessageError({
      message: m(msg("Apple Speech is not available on this Mac.")),
      retryable: false,
    });
  if (!appleSpeech) throw unavailable();
  const prepared = await appleSpeech.prepare(locale);
  if (!prepared.ok) {
    if (prepared.code === "unsupported-locale")
      throw new VoiceMessageError({
        message: m(msg("Apple Speech does not support this language.")),
        retryable: false,
      });
    throw unavailable();
  }
  if (!hasAudioConsent()) throw consentWithdrawn(m);
  const result = await appleSpeech.transcribe({ locale: prepared.value, pcm });
  if (!result.ok) throw new Error("Apple Speech could not transcribe.");
  return result.value;
}

const runWhileConnected = <A, E>(
  environmentId: EnvironmentId,
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  disconnected: () => Error,
) =>
  whileConnected({
    registry: appAtomRegistry,
    sessionAtom: environmentSession.transportSessionAtom(environmentId),
    disconnected,
    run: (signal) => runEnvironmentSpeech(effect, { signal }),
  });

export const queuedVoiceTranscriber: QueuedVoiceTranscriber = {
  transcribe: async (voice) => {
    const m = await getMessages();
    const hasAudioConsent = bindAudioGrant(voice.grantId);
    if (!hasAudioConsent()) throw consentWithdrawn(m);
    const pcm = new Uint8Array(await voice.audio.arrayBuffer());
    const { destination } = voice;
    if (destination.kind === "device")
      return transcribeWithAppleSpeech(voice, pcm, hasAudioConsent, m);
    const { environmentId } = destination;
    const prepared = readPreparedConnection(environmentId);
    const connected =
      appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.connection
        .phase === "connected";
    if (!prepared || !connected) throw waitingToConnect(m);
    const result = await runWhileConnected(
      environmentId,
      destination.kind === "cloud"
        ? transcribeCloudPcm(
            prepared,
            destination.provider,
            pcm,
            voice.transcription,
            hasAudioConsent,
            destination.provider === "openrouter" ? destination.model : undefined,
          )
        : transcribeEnvironmentPcm(prepared, pcm, voice.transcription, hasAudioConsent),
      () => waitingToConnect(m),
    );
    return result.text;
  },
  cleanUp: (transcript, voice, environmentId) => {
    const { cleanup } = voice;
    if (!cleanup || cleanup.grantId !== readCleanupGrant()) return null;
    const hasAudioConsent = bindAudioGrant(voice.grantId);
    const prepared = readPreparedConnection(environmentId);
    if (!prepared || !hasAudioConsent()) return null;
    return runWhileConnected(
      environmentId,
      postProcessEnvironmentTranscript(
        prepared,
        transcript,
        cleanupContext(voice.draft ?? { text: "", selection: { start: 0, end: 0 } }),
        cleanup.options,
        () => hasAudioConsent() && cleanup.grantId === readCleanupGrant(),
      ),
      () => new Error("The environment disconnected."),
    ).then((result) => result.text);
  },
};
