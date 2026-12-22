import { GUEST_VOICE_MAX_BYTES, GuestTranscription } from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { createBrowserPcmCapture } from "~/speech/browserPcmCapture";
import type { GuestConnection } from "./guestConnection";
import { postGuestRoute } from "./guestHttp";

const decodeTranscription = Schema.decodeUnknownOption(GuestTranscription);
const SAMPLE_RATE = 16_000;
const MAX_SAMPLES = GUEST_VOICE_MAX_BYTES / 2;

interface Recording {
  readonly abort: AbortController;
  readonly capture: ReturnType<typeof createBrowserPcmCapture>;
  limit: ReturnType<typeof setTimeout> | undefined;
}

/** The capture's 32-bit samples as 16-bit PCM, which halves the upload. */
async function recordedPcm16(uri: string): Promise<Uint8Array<ArrayBuffer>> {
  const samples = new Float32Array(await (await fetch(uri)).arrayBuffer());
  const pcm = new Int16Array(Math.min(samples.length, MAX_SAMPLES));
  for (let index = 0; index < pcm.length; index += 1) {
    pcm[index] = Math.round(Math.max(-1, Math.min(1, samples[index]!)) * 32_767);
  }
  return new Uint8Array(pcm.buffer);
}

function releaseRecording(recording: { current: Recording | null }) {
  const current = recording.current;
  recording.current = null;
  clearTimeout(current?.limit);
  current?.abort.abort();
  current?.capture.cancelRecording();
}

/**
 * Voice for the guest's draft: record, stop, and the host turns the recording into text. Nothing is
 * sent to the agent until the guest sends the draft.
 */
export function useGuestVoice(input: {
  readonly connection: GuestConnection;
  readonly onHeard: (text: string) => void;
  /** A message the guest can read, or null once a new recording starts. */
  readonly onError: (message: string | null) => void;
}) {
  const m = useMessages();
  const [status, setStatus] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const recording = useRef<Recording | null>(null);

  const release = () => releaseRecording(recording);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases the microphone when the page leaves
  useEffect(() => () => releaseRecording(recording), []);

  const finish = async () => {
    const current = recording.current;
    if (current === null || current.limit === undefined) return;
    clearTimeout(current.limit);
    current.limit = undefined;
    setStatus("transcribing");
    try {
      await current.capture.recorder.stop();
      const uri = current.capture.recorder.uri;
      const audio = uri === null ? null : await recordedPcm16(uri);
      if (audio !== null && audio.byteLength > 0) {
        const outcome = await postGuestRoute(input.connection, "transcribe", {
          headers: { "content-type": "application/octet-stream" },
          body: audio,
          signal: current.abort.signal,
        });
        if (outcome.status !== "done") input.onError(outcome.message);
        else {
          const json: unknown = await outcome.response.json().catch(() => null);
          const heard = Option.getOrUndefined(decodeTranscription(json))?.text.trim() ?? "";
          if (heard !== "") input.onHeard(heard);
        }
      }
    } catch {
      if (!current.abort.signal.aborted) {
        input.onError(m(msg("The recording could not be finished. Try again.")));
      }
    }
    if (recording.current === current) {
      release();
      setStatus("idle");
    }
  };

  const start = async () => {
    input.onError(null);
    const current: Recording = {
      abort: new AbortController(),
      capture: createBrowserPcmCapture(
        // A microphone that drops out ends the recording with what it heard.
        { getMicrophoneId: () => "", onLevel: () => {}, onError: () => void finish() },
        async () => ({ locale: "auto", transcribe: async () => "" }),
      ),
      limit: undefined,
    };
    recording.current = current;
    setStatus("starting");
    try {
      await current.capture.transcriber.prepare({ signal: current.abort.signal });
      await current.capture.recorder.prepareToRecordAsync();
      current.capture.recorder.record();
    } catch {
      if (recording.current !== current) return;
      release();
      setStatus("idle");
      input.onError(
        m(msg("The microphone is not available. Allow it for this page and try again.")),
      );
      return;
    }
    current.limit = setTimeout(() => void finish(), (MAX_SAMPLES / SAMPLE_RATE) * 1000);
    setStatus("recording");
  };

  return {
    status,
    toggle: () => (status === "idle" ? start() : status === "recording" ? finish() : undefined),
  };
}
