import {
  PREVIEW_STREAM_CODECS,
  PREVIEW_STREAM_VIDEO_DELTA,
  PREVIEW_STREAM_VIDEO_KEY,
  type PreviewStreamCodec,
} from "@supaterm/contracts/preview";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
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

/** Turns the next JPEG into a video message for the preview stream. */
export type PreviewVideoEncode = (
  jpeg: Uint8Array,
) => Effect.Effect<Uint8Array, PreviewVideoEncoderError>;

interface EncoderWindow {
  __supatermVideo(jpeg: string): Promise<string>;
}

// Chrome offers VideoEncoder only to secure origins. `.invalid` never resolves; the route answers.
const ENCODER_URL = "https://supaterm.invalid/";
const FRAME_US = 33_333;
const BITRATE = 4_000_000;
// A stuck page never answers, and frames wait for the encode in progress.
const ENCODE_TIMEOUT = "2 seconds";

const encoderScript = (codec: PreviewStreamCodec) => `(() => {
  let size = "";
  let timestamp = 0;
  let chunk = null;
  const encoder = new VideoEncoder({
    output: (output) => { chunk = output; },
    // A failed encoder also rejects the flush below.
    error: () => {},
  });
  window.__supatermVideo = async (jpeg) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.fromBase64(jpeg)], { type: "image/jpeg" }),
    );
    // H.264 needs even sides.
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
        // Chrome tunes for camera video otherwise. On text pages H.264 measured softer and larger.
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
    const message = new Uint8Array(chunk.byteLength + 1);
    message[0] = chunk.type === "key" ? ${PREVIEW_STREAM_VIDEO_KEY} : ${PREVIEW_STREAM_VIDEO_DELTA};
    chunk.copyTo(message.subarray(1));
    return message.toBase64();
  };
})()`;

export const startVideoEncoder = Effect.fn("PreviewVideoEncoder.start")(function* (
  openPage: () => Promise<Page>,
  codec: PreviewStreamCodec,
) {
  const opening = openPage();
  // Not awaited: a viewer that leaves must not wait for a page still opening or stuck.
  const close = Effect.sync(
    () => void opening.then((page) => page.close()).catch(Function.constVoid),
  );
  yield* Effect.addFinalizer(() => close);
  const attempt = <A>(run: (page: Page) => Promise<A>) =>
    Effect.tryPromise({
      try: () => opening.then(run),
      catch: (cause) => new PreviewVideoEncoderError({ cause }),
    });
  yield* attempt(async (page) => {
    await page.route(ENCODER_URL, (route) => route.fulfill({ contentType: "text/html", body: "" }));
    await page.goto(ENCODER_URL);
    await page.evaluate(encoderScript(codec));
  }).pipe(Effect.tapError(() => close));
  const encode: PreviewVideoEncode = (jpeg) =>
    attempt((page) =>
      page.evaluate(
        (data) => (globalThis as unknown as EncoderWindow).__supatermVideo(data),
        Buffer.from(jpeg).toString("base64"),
      ),
    ).pipe(
      Effect.map((message) => Buffer.from(message, "base64")),
      Effect.timeoutOrElse({
        duration: ENCODE_TIMEOUT,
        orElse: () => Effect.fail(new PreviewVideoEncoderError({ cause: "timed out" })),
      }),
      Effect.tapError(() => close),
    );
  return encode;
});
