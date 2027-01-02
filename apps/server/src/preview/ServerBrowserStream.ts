import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { AuthPreviewOperateScope, AuthOrchestrationReadScope } from "@supaterm/contracts/auth";
import {
  PREVIEW_STREAM_HOST_SETUP_CLOSE_CODE,
  PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE,
  PREVIEW_STREAM_VIDEO_DELTA,
  PREVIEW_STREAM_VIDEO_KEY,
  PreviewStreamCodec,
  PreviewStreamHostSetup,
} from "@supaterm/contracts/preview";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Multipart from "effect/http/Multipart";
import * as Socket from "effect/socket/Socket";

import { authenticateMediaRequest, failEnvironmentInternal } from "../auth/http.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { assetResponseHeaders } from "../http.ts";
import * as PreviewBrowser from "./PreviewBrowser.ts";
import * as PreviewBrowserHost from "./PreviewBrowserHost.ts";
import { MAX_VIDEO_BITRATE, makePreviewFrameWindow } from "./PreviewFrameWindow.ts";
import type { PreviewVideoEncode } from "./PreviewVideoEncoder.ts";
import { makePreviewVideoPace } from "./PreviewVideoPace.ts";
import * as ServerBrowser from "./ServerBrowser.ts";
import { tunnelTransportOfSocket } from "../relay/tunnelPeer.ts";
import { payloadBytes, recordMediaBytes } from "../observability/Metrics.ts";
import { requestUrl } from "../requestUrl.ts";

const PREVIEW_STREAM_ROUTE_PREFIX = "/api/preview-stream";
const TAB_GONE_CODE = 4404;

const DEFAULT_QUALITY = 70;
const MAX_SOCKET_BUFFER_BYTES = 8 * 1024 * 1024;
const LATENCY_PROBE = new Uint8Array(0);
const SHARPEN_AFTER_MS = 200;
const ENCODER_OPEN_ALLOWANCE = "250 millis";
// AV1 keyframes measured smaller and closer to the page at this rate than at higher ones.
const SHARP_KEYFRAME_BITRATE = 1_500_000;
const textDecoder = new TextDecoder();

const MAX_FRAME_WIDTH = 7680;
const MAX_FRAME_HEIGHT = 4320;
const FRAME_CAP_SUPPORTED = JSON.stringify({ type: "frameCapSupported" });

const intValue = (raw: unknown, fallback: number, max: number) => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), max) : fallback;
};

const intParam = (params: URLSearchParams, name: string, fallback: number, max: number) =>
  intValue(params.get(name), fallback, max);

type Frame = Extract<ServerBrowser.ServerBrowserViewerOutput, { readonly _tag: "frame" }>;

const decodeCodec = Schema.decodeUnknownOption(PreviewStreamCodec);

const isAck = (message: unknown) =>
  typeof message === "object" && message !== null && "type" in message && message.type === "ack";

const isPause = (message: unknown) =>
  typeof message === "object" && message !== null && "type" in message && message.type === "pause";

const isResume = (message: unknown) =>
  typeof message === "object" && message !== null && "type" in message && message.type === "resume";

const asFrameCap = (message: unknown) =>
  typeof message === "object" &&
  message !== null &&
  "type" in message &&
  message.type === "frameCap" &&
  "maxWidth" in message &&
  "maxHeight" in message
    ? {
        maxWidth: intValue(message.maxWidth, 0, MAX_FRAME_WIDTH),
        maxHeight: intValue(message.maxHeight, 0, MAX_FRAME_HEIGHT),
      }
    : null;

const parseMessage = (chunk: Uint8Array | string): unknown => {
  try {
    return JSON.parse(typeof chunk === "string" ? chunk : textDecoder.decode(chunk));
  } catch {
    return null;
  }
};

const makeHandler = Effect.fnUntraced(function* (browser: ServerBrowser.ServerBrowser["Service"]) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url)) return HttpServerResponse.text("Bad Request", { status: 400 });
  if (url.value.pathname === `${PREVIEW_STREAM_ROUTE_PREFIX}/download`) {
    return yield* serveDownload(browser, url.value.searchParams);
  }
  if (url.value.pathname === `${PREVIEW_STREAM_ROUTE_PREFIX}/upload`) {
    return request.method === "POST"
      ? yield* receiveUpload(browser, url.value.searchParams)
      : HttpServerResponse.text("Method Not Allowed", { status: 405 });
  }
  if (
    url.value.pathname !== `${PREVIEW_STREAM_ROUTE_PREFIX}/ws` ||
    request.headers.upgrade?.toLowerCase() !== "websocket"
  ) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const params = url.value.searchParams;
  const canOperate =
    session.scopes.includes(AuthPreviewOperateScope) && params.get("interactive") !== "false";
  const paused = params.get("paused") === "true";
  const threadId = params.get("threadId") ?? "";
  const tabId = params.get("tabId") ?? "";
  if (threadId.length === 0 || tabId.length === 0) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const sessions = yield* SessionStore.SessionStore;
  const stream = Effect.scoped(
    Effect.gen(function* () {
      const incoming = NodeHttpServerRequest.toIncomingMessage(request);
      const transport = incoming.socket;
      const window = makePreviewFrameWindow();
      // Null while JPEGs go out as they are: before video starts, or once it has failed.
      let encode: PreviewVideoEncode | null = null;
      let encoding = false;
      const codec = decodeCodec(params.get("codec"));
      // AV1 keeps the page's full size and fits the link by bitrate: at one bitrate a smaller
      // picture is no fewer bytes, and each resize costs a keyframe. Pictures are resized instead
      // for H.264, which measured no better at full size, and on a host too slow for that size.
      const av1 = Option.getOrNull(codec) === "av1";
      const pace = makePreviewVideoPace(av1);
      const video: {
        last: Uint8Array | null;
        /** Motion left `last` coarse and no keyframe has replaced it yet. */
        coarse: boolean;
        waitingToSharpen: boolean;
      } = { last: null, coarse: false, waitingToSharpen: false };
      // A first picture sent as an image leaves the first interaction to pay for a keyframe.
      let awaitingEncoder = av1;
      let activeAt = 0;
      const attached = yield* browser
        .attachViewer({
          threadId,
          tabId,
          canOperate,
          motionLevel: () => (encode && pace.keepsPageSize() ? null : window.motionLevel()),
          relayed: () => tunnelTransportOfSocket(transport) === "relay",
          sessionId: session.sessionId,
          maxWidth: intParam(params, "maxWidth", 1280, MAX_FRAME_WIDTH),
          maxHeight: intParam(params, "maxHeight", 800, MAX_FRAME_HEIGHT),
          quality: intParam(params, "quality", DEFAULT_QUALITY, 100),
          ...(paused ? { paused: true } : {}),
        })
        .pipe(
          Effect.map((viewer) => ({ _tag: "attached" as const, viewer })),
          Effect.catchTags({
            ServerBrowserTabNotFoundError: () => Effect.succeed({ _tag: "gone" as const }),
            ServerBrowserLaunchError: (error) => {
              const setup = hostSetup(error.cause);
              if (setup !== undefined) return Effect.succeed({ _tag: "hostSetup" as const, setup });
              return isBrowserUnavailable(error.cause)
                ? Effect.succeed({ _tag: "unavailable" as const, message: error.cause.message })
                : Effect.fail(error);
            },
          }),
        );
      delete incoming.headers["sec-websocket-extensions"];
      const socket = yield* request.upgrade;
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;

      const gone = writer.write(new Socket.CloseEvent(TAB_GONE_CODE, "tab closed"));
      if (attached._tag === "gone") {
        yield* gone;
        return HttpServerResponse.empty();
      }
      if (attached._tag === "hostSetup") {
        yield* writer.write(encodeJson({ type: "hostSetup", ...attached.setup }));
        yield* writer.write(
          new Socket.CloseEvent(PREVIEW_STREAM_HOST_SETUP_CLOSE_CODE, closeReason(attached.setup)),
        );
        return HttpServerResponse.empty();
      }
      if (attached._tag === "unavailable") {
        yield* writer.write(encodeJson({ type: "unavailable", message: attached.message }));
        yield* writer.write(
          new Socket.CloseEvent(
            PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE,
            Buffer.byteLength(attached.message) <= 123
              ? attached.message
              : "Supaterm's headless browser is not available.",
          ),
        );
        return HttpServerResponse.empty();
      }
      const viewer = attached.viewer;
      let streamPaused = paused;
      let pending: Frame | null = null;
      // Each unacked frame, with Chromium's ack unless it has been released.
      const held: Array<{ readonly frame: Frame; readonly ack: Effect.Effect<void> | null }> = [];
      const disconnectSlowViewer = Effect.sync(() => transport.destroy()).pipe(
        Effect.andThen(Effect.interrupt),
      );
      const writeAll = (messages: Parameters<typeof writer.writeAll>[0]) =>
        Effect.suspend(() => {
          const bytes = payloadBytes(messages);
          if (transport.writableLength + bytes + messages.length * 14 > MAX_SOCKET_BUFFER_BYTES) {
            return disconnectSlowViewer;
          }
          return Effect.andThen(
            writer.writeAll(messages),
            recordMediaBytes("browser", tunnelTransportOfSocket(transport), bytes),
          );
        });
      const write = (data: Uint8Array | string) => writeAll([data]);
      // Clients older servers never told this keep reconnecting to change the cap.
      yield* write(FRAME_CAP_SUPPORTED);
      // Frames are frequent and share the session span.
      const writeFrame = Effect.fnUntraced(function* (frame: Frame, data: Uint8Array, now: number) {
        // Viewers ack every binary message and cannot decode an empty one, so it paints
        // nothing and its ack times the link without an image on it.
        const probing = window.beginFrame(now, frame.motionLevel, data.byteLength);
        // On a fast link Chromium is released at once: waiting for the viewer would cap
        // capture at the frames Chromium leaves unacked per round trip.
        const release = window.fast();
        held.push({ frame, ack: release ? null : frame.ack });
        // One write, so no other frame can come between the empty message and its image.
        yield* writeAll(probing ? [LATENCY_PROBE, data] : [data]);
        if (release) yield* Effect.forkScoped(frame.ack);
      });
      // Encoding waits until a frame can go out, so every chunk the next one builds on is sent.
      const sendFrame = (
        frame: Frame,
        now: number,
        sharpen = false,
      ): ReturnType<typeof writeFrame> => {
        const pageSize = frame.motionLevel === null;
        if (!encode || !pace.canEncode(now, pageSize)) return writeFrame(frame, frame.data, now);
        encoding = true;
        const fullSize = pace.fullSize();
        // The first picture is a settled page too.
        const keyFrame = fullSize && (sharpen || video.last === null);
        const bitrate = keyFrame
          ? SHARP_KEYFRAME_BITRATE
          : fullSize
            ? window.bitrate()
            : MAX_VIDEO_BITRATE;
        return encode(frame.data, { bitrate, keyFrame }).pipe(
          Effect.map((encoded) => {
            video.last = frame.data;
            video.coarse =
              encoded.data[0] !== PREVIEW_STREAM_VIDEO_KEY && (video.coarse || encoded.moved);
            return encoded.data;
          }),
          Effect.catch((cause) => {
            encode = null;
            return Effect.logWarning("preview video failed; sending images", { cause }).pipe(
              Effect.as(frame.data),
            );
          }),
          Effect.zip(Clock.currentTimeMillis),
          Effect.flatMap(([data, sentAt]) => {
            if (data[0] === PREVIEW_STREAM_VIDEO_DELTA) {
              const { captureMs } = frame;
              pace.encoded({ startedAt: now, endedAt: sentAt, pageSize, captureMs });
            }
            return writeFrame(frame, data, sentAt);
          }),
          Effect.andThen(() => {
            encoding = false;
            return sendPending;
          }),
          Effect.forkScoped,
          Effect.asVoid,
        );
      };
      const sendPending: ReturnType<typeof writeFrame> = Clock.currentTimeMillis.pipe(
        Effect.flatMap((now) => {
          if (encoding || awaitingEncoder || !window.canSend(now)) return Effect.void;
          if (pending !== null) {
            const next = pending;
            pending = null;
            return sendFrame(next, now);
          }
          // AV1 spends no bits on a picture that stopped changing, so what motion left coarse
          // stays coarse until its periodic refresh repays it in one large frame at a moment of
          // its own choosing. A keyframe of the last picture, once nothing has moved for a
          // while, repays it while nobody waits on the link.
          if (!pace.fullSize() || !video.coarse || video.last === null || streamPaused || !encode)
            return Effect.void;
          const wait = activeAt + SHARPEN_AFTER_MS - now;
          if (wait <= 0) {
            const still: Frame = {
              _tag: "frame",
              data: video.last,
              ack: Effect.void,
              motionLevel: null,
            };
            return sendFrame(still, now, true);
          }
          if (video.waitingToSharpen) return Effect.void;
          video.waitingToSharpen = true;
          return Effect.sleep(wait).pipe(
            Effect.andThen(() => {
              video.waitingToSharpen = false;
              return sendPending;
            }),
            Effect.forkScoped,
            Effect.asVoid,
          );
        }),
      );
      const sendOutput = Effect.zip(Queue.take(viewer.output), Clock.currentTimeMillis).pipe(
        Effect.flatMap(([output, now]) => {
          switch (output._tag) {
            case "frame": {
              if (streamPaused) {
                return Effect.forkScoped(output.ack).pipe(Effect.asVoid);
              }
              // A waiting frame is older, so a newer one replaces it and never follows it.
              const superseded = pending;
              pending = output;
              activeAt = now;
              // Never sent, but Chromium still waits for its ack.
              return Effect.andThen(
                superseded ? Effect.forkScoped(superseded.ack) : Effect.void,
                sendPending,
              );
            }
            case "viewport":
            case "control":
            case "clipboard":
            case "download":
            case "fileChooser":
            case "fileChooserClosed":
            case "selectMenu":
            case "selectMenuClosed":
            case "popup":
            case "pointer":
            case "probe": {
              const { _tag: type, ...data } = output;
              return write(JSON.stringify({ type, ...data }));
            }
            case "gone":
              return gone.pipe(Effect.andThen(Effect.interrupt));
            case "reconnect":
              return writer
                .write(new Socket.CloseEvent(1012, "reconnect"))
                .pipe(Effect.andThen(Effect.interrupt));
          }
        }),
      );
      // Incoming messages share the session span; frame acknowledgements are frequent.
      const receive = Effect.fnUntraced(function* (chunk: Uint8Array | string) {
        const message = parseMessage(chunk);
        if (isPause(message) || isResume(message)) {
          const nextPaused = isPause(message);
          streamPaused = nextPaused;
          const dropped = nextPaused ? pending : null;
          if (nextPaused) pending = null;
          return yield* Effect.andThen(
            dropped ? Effect.forkScoped(dropped.ack) : Effect.void,
            viewer.setPaused(nextPaused).pipe(Effect.forkScoped, Effect.asVoid),
          );
        }
        const frameCap = asFrameCap(message);
        if (frameCap !== null) {
          if (frameCap.maxWidth === 0 || frameCap.maxHeight === 0) return;
          return yield* viewer
            .setFrameCap(frameCap.maxWidth, frameCap.maxHeight)
            .pipe(Effect.forkScoped, Effect.asVoid);
        }
        // Ownership serializes actions in the service. Keep reading so dialog
        // replies and takeover can unblock an action already waiting on the page.
        const now = yield* Clock.currentTimeMillis;
        if (!isAck(message)) {
          if (!canOperate) return;
          activeAt = now;
          return yield* viewer.input(message).pipe(Effect.forkScoped, Effect.asVoid);
        }
        const received = window.acked(now) === "frame" ? held.shift() : undefined;
        received?.frame.onReceived?.();
        // Forked: Chromium acks are paced and must not hold up input.
        return yield* Effect.andThen(
          received?.ack ? Effect.forkScoped(received.ack) : Effect.void,
          sendPending,
        );
      });
      if (Option.isSome(codec)) {
        const opening = yield* browser.openVideoEncoder(codec.value).pipe(
          Effect.map((opened) => {
            encode = Option.getOrNull(opened);
          }),
          Effect.forkScoped,
        );
        yield* Fiber.await(opening).pipe(
          Effect.timeoutOption(ENCODER_OPEN_ALLOWANCE),
          Effect.andThen(() => {
            awaitingEncoder = false;
            return sendPending;
          }),
          Effect.forkScoped,
        );
      }
      const receiveInput = reader.pull.pipe(
        Effect.flatMap((chunks) => Effect.forEach(chunks, receive, { discard: true })),
      );
      return yield* Effect.raceFirst(Effect.forever(sendOutput), Effect.forever(receiveInput)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => transport.destroy())),
      );
    }),
  ).pipe(
    Effect.catchTags({
      ServerBrowserLaunchError: (error) =>
        Effect.logWarning("server preview browser failed to start", { cause: error.cause }).pipe(
          Effect.as(HttpServerResponse.text("Service Unavailable", { status: 503 })),
        ),
    }),
    Effect.orElseSucceed(() => HttpServerResponse.empty()),
  );
  return yield* Effect.raceFirst(
    stream,
    sessions.awaitInvalidation(session.sessionId).pipe(
      Effect.as(HttpServerResponse.empty()),
      Effect.catchTags({
        SessionCredentialVerificationError: (error) =>
          failEnvironmentInternal("internal_error", error),
      }),
    ),
  );
});

const hostSetup = (cause: unknown): PreviewStreamHostSetup | undefined =>
  isSandboxError(cause) && cause.setupCommand !== undefined
    ? { need: "sandbox", command: cause.setupCommand }
    : isLibrariesError(cause)
      ? { need: "libraries", command: cause.setupCommand }
      : undefined;
const isSandboxError = Schema.is(PreviewBrowserHost.PreviewBrowserSandboxError);
const isLibrariesError = Schema.is(PreviewBrowserHost.PreviewBrowserLibrariesError);
const isBrowserUnavailable = Schema.is(
  Schema.Union([
    PreviewBrowserHost.PreviewBrowserSandboxError,
    PreviewBrowserHost.PreviewBrowserRootError,
    PreviewBrowser.PreviewBrowserInstallError,
    PreviewBrowser.PreviewBrowserInstallingError,
    PreviewBrowser.PreviewBrowserUnsupportedError,
  ]),
);
const encodeHostSetup = Schema.encodeSync(Schema.fromJsonString(PreviewStreamHostSetup));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
// ws throws on a close reason over 123 bytes; the full command goes ahead as a message.
const closeReason = (setup: PreviewStreamHostSetup) => {
  const reason = encodeHostSetup(setup);
  return Buffer.byteLength(reason) <= 123
    ? reason
    : encodeHostSetup({ need: setup.need, command: "sudo npx supaterm browser setup" });
};

// The request span already covers this download route.
const serveDownload = Effect.fnUntraced(function* (
  browser: ServerBrowser.ServerBrowser["Service"],
  params: URLSearchParams,
) {
  yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const download = yield* browser.openDownload({
    threadId: params.get("threadId") ?? "",
    tabId: params.get("tabId") ?? "",
    downloadId: params.get("id") ?? "",
  });
  if (Option.isNone(download)) return HttpServerResponse.text("Not Found", { status: 404 });
  return yield* HttpServerResponse.file(download.value.path, {
    headers: assetResponseHeaders(download.value.path, {
      download: true,
      fileName: download.value.fileName,
    }),
  }).pipe(
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(HttpServerResponse.text("Not Found", { status: 404 })),
    ),
  );
});

const UPLOAD_MAX_FILE_BYTES = 100 * 1024 * 1024;
const UPLOAD_MAX_FILES = 20;

// The request span already covers this upload route.
const receiveUpload = Effect.fnUntraced(
  function* (browser: ServerBrowser.ServerBrowser["Service"], params: URLSearchParams) {
    yield* authenticateMediaRequest(AuthPreviewOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const fs = yield* FileSystem.FileSystem;
    const parts = yield* request.multipart.pipe(
      Effect.provideContext(
        Multipart.limitsServices({
          maxParts: UPLOAD_MAX_FILES,
          maxFileSize: UPLOAD_MAX_FILE_BYTES,
          maxTotalSize: UPLOAD_MAX_FILE_BYTES,
          // By default a JSON part is read as a field, which would drop an uploaded `.json` file.
          fieldMimeTypes: [],
        }),
      ),
    );
    const files = yield* Effect.forEach(
      Object.values(parts).flatMap((value) =>
        Array.isArray(value) ? value.filter(Multipart.isPersistedFile) : [],
      ),
      (file) =>
        fs.readFile(file.path).pipe(
          Effect.map((bytes) => ({
            name: file.name,
            mimeType: file.contentType,
            buffer: Buffer.from(bytes),
          })),
        ),
    );
    const answered = yield* browser.answerFileChooser({
      threadId: params.get("threadId") ?? "",
      tabId: params.get("tabId") ?? "",
      chooserId: params.get("chooser") ?? "",
      files,
    });
    return answered
      ? HttpServerResponse.empty({ status: 204 })
      : HttpServerResponse.text("The page's file picker is no longer open.", { status: 409 });
  },
  (effect, _browser, _params) => effect.pipe(Effect.scoped),
);

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const browser = yield* ServerBrowser.ServerBrowser;
    const platform = yield* Effect.context<
      HttpPlatform.HttpPlatform | FileSystem.FileSystem | Path.Path
    >();
    const handler = makeHandler(browser).pipe(Effect.provideContext(platform));
    yield* router.add("GET", `${PREVIEW_STREAM_ROUTE_PREFIX}/*`, handler);
    yield* router.add("POST", `${PREVIEW_STREAM_ROUTE_PREFIX}/upload`, handler);
  }),
);
