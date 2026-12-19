import {
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  GUEST_VOICE_MAX_BYTES,
  GuestTranscription,
} from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { requestMicrophone } from "~/speech/requestMicrophone";
import workletUrl from "~/speech/pcmWorklet.ts?worker&url";

const decodeTranscription = Schema.decodeUnknownOption(GuestTranscription);
const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

interface GuestRecording {
  /** Ends the recording and resolves to its 16 kHz mono 16-bit PCM. */
  readonly finish: () => Promise<Uint8Array<ArrayBuffer>>;
  readonly cancel: () => void;
}

/** Records the microphone until `finish`, calling `onFull` once at the longest recording a host takes. */
async function startGuestRecording(onFull: () => void): Promise<GuestRecording> {
  const stream = await requestMicrophone("");
  const context = new AudioContext();
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, "supaterm-pcm-capture", { channelCount: 1 });
    const maxSamples = GUEST_VOICE_MAX_BYTES / 2;
    const chunks: Array<Float32Array> = [];
    let samples = 0;
    let stopped: (() => void) | undefined;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array | number | "stopped">) => {
      if (data === "stopped") return stopped?.();
      if (typeof data === "number" || samples >= maxSamples) return;
      chunks.push(data);
      samples += data.length;
      if (samples >= maxSamples) onFull();
    };
    context.createMediaStreamSource(stream).connect(node);
    // The processor emits silence, which keeps the graph running without playing the microphone.
    node.connect(context.destination);
    await context.resume();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
    node.port.postMessage("start");
    return {
      finish: async () => {
        await new Promise<void>((resolve) => {
          stopped = resolve;
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
          node.port.postMessage("stop");
        });
        release();
        const pcm = new Int16Array(Math.min(samples, maxSamples));
        let offset = 0;
        for (const chunk of chunks) {
          for (const sample of chunk.subarray(0, pcm.length - offset)) {
            pcm[offset++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32_767);
          }
        }
        return new Uint8Array(pcm.buffer);
      },
      cancel: release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * Voice for the guest's draft: record, stop, and the host turns the recording into text. Nothing is
 * sent to the agent until the guest sends the draft.
 */
export function useGuestVoice(input: {
  readonly shareId: string;
  readonly onHeard: (text: string) => void;
  /** A message the guest can read, or null once a new recording starts. */
  readonly onError: (message: string | null) => void;
}) {
  const m = useMessages();
  const [status, setStatus] = useState<"idle" | "recording" | "transcribing">("idle");
  const recording = useRef<GuestRecording | null>(null);
  const left = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases the microphone when the page leaves
  useEffect(
    () => () => {
      left.current = true;
      recording.current?.cancel();
    },
    [],
  );

  const finish = async () => {
    const current = recording.current;
    if (current === null) return;
    recording.current = null;
    setStatus("transcribing");
    try {
      const audio = await current.finish();
      const response = await fetch(
        `${GUEST_ROUTE_PREFIX}/transcribe?${GUEST_SHARE_PARAM}=${encodeURIComponent(input.shareId)}`,
        { method: "POST", headers: { "content-type": "application/octet-stream" }, body: audio },
      );
      const json: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const heard = Option.getOrUndefined(decodeTranscription(json))?.text.trim() ?? "";
        if (heard !== "") input.onHeard(heard);
      } else {
        input.onError(
          Option.getOrUndefined(decodeErrorBody(json))?.message ??
            m(msg("Something went wrong. Try again.")),
        );
      }
    } catch {
      input.onError(m(msg("Could not reach the server.")));
    }
    setStatus("idle");
  };

  const toggle = async () => {
    if (status === "transcribing") return;
    if (status === "recording") return finish();
    input.onError(null);
    setStatus("recording");
    try {
      const started = await startGuestRecording(() => void finish());
      if (left.current) started.cancel();
      else recording.current = started;
    } catch {
      setStatus("idle");
      input.onError(
        m(msg("The microphone is not available. Allow it for this page and try again.")),
      );
    }
  };

  return { status, toggle };
}
