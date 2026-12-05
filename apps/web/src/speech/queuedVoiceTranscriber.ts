import {
  postProcessEnvironmentTranscript,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
} from "@supaterm/client-runtime/voice-input";
import { msg } from "gt-react";

import { m } from "../i18n/messages";
import { readPreparedConnection } from "../state/session";
import { VoiceMessageError, type QueuedVoiceTranscriber } from "../state/threadOutboxVoice";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { bindAudioGrant, readCleanupGrant } from "./voiceConsent";

const EMPTY_DRAFT = { text: "", selection: { start: 0, end: 0 } };

async function transcribeWithAppleSpeech(locale: string, pcm: Uint8Array) {
  const appleSpeech = window.desktopBridge?.appleSpeech;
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
  const result = await appleSpeech.transcribe({ locale: prepared.value, pcm });
  if (!result.ok) throw new Error("Apple Speech could not transcribe.");
  return result.value;
}

/** Transcribes a queued voice message under the consent it was recorded with. */
export const queuedVoiceTranscriber: QueuedVoiceTranscriber = {
  transcribe: async (voice) => {
    const hasAudioConsent = bindAudioGrant(voice.grantId);
    if (!hasAudioConsent())
      throw new VoiceMessageError({
        message: m(
          msg("Voice settings changed after this message was recorded, so it was not transcribed."),
        ),
        retryable: false,
      });
    const pcm = new Uint8Array(await voice.audio.arrayBuffer());
    const { destination } = voice;
    if (destination.kind === "device") return transcribeWithAppleSpeech(voice.locale, pcm);
    const prepared = readPreparedConnection(destination.environmentId);
    if (!prepared)
      throw new VoiceMessageError({
        message: m(msg("Waiting for the voice destination to connect.")),
        retryable: true,
      });
    const result = await runEnvironmentSpeech(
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
    );
    return result.text;
  },
  cleanUp: (transcript, voice, environmentId) => {
    const { cleanup } = voice;
    if (!cleanup || cleanup.grantId !== readCleanupGrant()) return null;
    const hasAudioConsent = bindAudioGrant(voice.grantId);
    const prepared = readPreparedConnection(environmentId);
    if (!prepared || !hasAudioConsent()) return null;
    return runEnvironmentSpeech(
      postProcessEnvironmentTranscript(
        prepared,
        transcript,
        EMPTY_DRAFT,
        cleanup.options,
        () => hasAudioConsent() && cleanup.grantId === readCleanupGrant(),
      ),
    ).then((result) => result.text);
  },
};
