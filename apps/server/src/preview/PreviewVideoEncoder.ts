import {
  PREVIEW_STREAM_CODECS,
  PREVIEW_STREAM_VIDEO_DELTA,
  PREVIEW_STREAM_VIDEO_KEY,
  type PreviewStreamCodec,
} from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import { constVoid } from "effect/Function";
import * as Schema from "effect/Schema";
import type { Page } from "playwright-core";

export class PreviewVideoEncoderError extends Schema.TaggedError<PreviewVideoEncoderError>()(
  "PreviewVideoEncoderError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "The preview browser could not encode video.";
  }
}

/** Turns the next JPEG into a preview stream message, or null when the encoder skips it. */
export type PreviewVideoEncode = (
  jpeg: Uint8Array,
) => Effect.Effect<Uint8Array | null, PreviewVideoEncoderError>;

interface EncoderWindow {
  __supatermVideo(jpeg: string): Promise<string | null>;
}

// Chrome offers VideoEncoder only to secure origins. `.invalid` never resolves; the route answers.
const ENCODER_URL = "https://supaterm.invalid/";
const FRAME_US = 33_333;
const BITRATE = 4_000_000;

const encoderScript = (codec: PreviewStreamCodec) => `(() => {
  let size = "";
  let timestamp = 0;
  let chunk = null;
  let failure = null;
  const encoder = new VideoEncoder({
    output: (output) => { chunk = output; },
    error: (error) => { failure = error; },
  });
  window.__supatermVideo = async (jpeg) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.fromBase64(jpeg)], { type: "image/jpeg" }),
    );
    // 4:2:0 video needs even sides.
    const width = image.width & ~1;
    const height = image.height & ~1;
    const keyFrame = size !== width + "x" + height;
    if (keyFrame) {
      size = width + "x" + height;
      encoder.configure({
        codec: ${JSON.stringify(PREVIEW_STREAM_CODECS[codec])},
        width,
        height,
        bitrate: ${BITRATE},
        framerate: 30,
        latencyMode: "realtime",
        // Without this Chrome tunes for camera video: larger chunks and softer text.
        contentHint: "text",
        ${codec === "h264" ? 'avc: { format: "annexb" },' : ""}
      });
    }
    // A steady clock gives every frame the same budget however rarely a slow viewer takes one.
    timestamp += ${FRAME_US};
    const frame = new VideoFrame(image, { timestamp, visibleRect: { x: 0, y: 0, width, height } });
    chunk = null;
    encoder.encode(frame, { keyFrame });
    frame.close();
    image.close();
    await encoder.flush();
    if (failure) throw failure;
    if (!chunk) return null;
    const message = new Uint8Array(chunk.byteLength + 1);
    message[0] = chunk.type === "key" ? ${PREVIEW_STREAM_VIDEO_KEY} : ${PREVIEW_STREAM_VIDEO_DELTA};
    chunk.copyTo(message.subarray(1));
    return message.toBase64();
  };
})()`;

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new PreviewVideoEncoderError({ cause }) });

export const startVideoEncoder = Effect.fn("PreviewVideoEncoder.start")(function* (
  openPage: () => Promise<Page>,
  codec: PreviewStreamCodec,
) {
  const page = yield* Effect.acquireRelease(attempt(openPage), (page) =>
    Effect.promise(() => page.close().catch(constVoid)),
  );
  yield* attempt(async () => {
    await page.route(ENCODER_URL, (route) => route.fulfill({ contentType: "text/html", body: "" }));
    await page.goto(ENCODER_URL);
    await page.evaluate(encoderScript(codec));
  });
  const encode: PreviewVideoEncode = (jpeg) =>
    attempt(async () => {
      const message = await page.evaluate(
        (data) => (globalThis as unknown as EncoderWindow).__supatermVideo(data),
        Buffer.from(jpeg).toString("base64"),
      );
      return message === null ? null : Buffer.from(message, "base64");
    });
  return encode;
});
