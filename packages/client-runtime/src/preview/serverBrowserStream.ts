// oxlint-disable effecttsgo/global-timers, effecttsgo/global-fetch -- This browser and WebView transport runs without an Effect runtime.
import { type DeviceHubAccess, withDeviceHubQuery } from "../device/hubAccess.ts";
import {
  PREVIEW_STREAM_CODECS,
  PREVIEW_STREAM_HOST_SETUP_CLOSE_CODE,
  PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE,
  PREVIEW_STREAM_VIDEO_KEY,
  type PreviewStreamCodec,
  type PreviewStreamHostSetup,
  type PreviewViewportSetting,
} from "@supaterm/contracts/preview";
import type { M } from "gt-i18n";
import { msg, mSource } from "gt-i18n";

export const PREVIEW_STREAM_BASE_PATH = "/api/preview-stream";

export interface PreviewStreamViewport {
  readonly width: number;
  readonly height: number;
}

export type PreviewStreamMouseButton = "none" | "left" | "middle" | "right";

export interface PreviewStreamControl {
  readonly canOperate: boolean;
  readonly controller: "agent" | "you" | "another-viewer" | "unclaimed";
  readonly generation: number;
  readonly dialog: null | {
    readonly dialogId?: string;
    readonly type: string;
    readonly message: string;
    readonly defaultValue: string;
    readonly authChallengeId?: string;
  };
}

export const previewStreamControlLabel = (
  control: PreviewStreamControl | null,
  resolve: M = mSource,
): string =>
  !control
    ? resolve(msg("Connecting..."))
    : !control.canOperate
      ? resolve(msg("Read-only"))
      : control.controller === "you"
        ? resolve(msg("You have control"))
        : control.controller === "agent"
          ? resolve(msg("Agent has control"))
          : control.controller === "another-viewer"
            ? resolve(msg("Another viewer has control"))
            : resolve(msg({ context: "preview stream status, viewing without control" })`Watching`);

const isPreviewStreamDialog = (value: unknown): value is PreviewStreamControl["dialog"] =>
  value === null ||
  (typeof value === "object" &&
    "type" in value &&
    typeof value.type === "string" &&
    "message" in value &&
    typeof value.message === "string" &&
    "defaultValue" in value &&
    typeof value.defaultValue === "string" &&
    (!("dialogId" in value) || typeof value.dialogId === "string") &&
    (!("authChallengeId" in value) || typeof value.authChallengeId === "string"));

/** Coordinates are page CSS px. */
export type PreviewStreamInput =
  | { readonly type: "takeControl" }
  | { readonly type: "releaseControl" }
  | {
      readonly type: "dialog";
      /** The dialog the person saw; another may have opened since. */
      readonly dialogId?: string | undefined;
      readonly accept: boolean;
      readonly promptText?: string;
      readonly authChallengeId?: string | undefined;
      readonly username?: string;
      readonly password?: string;
    }
  | { readonly type: "viewport"; readonly setting: PreviewViewportSetting }
  | {
      readonly type: "mouse";
      readonly action: "move" | "down" | "up";
      readonly x: number;
      readonly y: number;
      readonly button: PreviewStreamMouseButton;
      /** Pressed buttons: left 1, right 2, middle 4. */
      readonly buttons: number;
      readonly clickCount: number;
      readonly modifiers: number;
    }
  | {
      readonly type: "wheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly modifiers: number;
    }
  | {
      readonly type: "key";
      readonly action: "down" | "up";
      readonly key: string;
      readonly code: string;
      /** Windows virtual key code (DOM `keyCode`); Enter, Backspace, and arrows need it. */
      readonly keyCode?: number;
      /** Only for printable keys without Ctrl or Meta. */
      readonly text?: string;
      readonly modifiers: number;
    }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "resize"; readonly width: number; readonly height: number }
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "history"; readonly delta: -1 | 1 }
  | { readonly type: "reload"; readonly ignoreCache?: boolean }
  | { readonly type: "stopLoading" }
  | { readonly type: "probe"; readonly x: number; readonly y: number }
  | { readonly type: "selectMenu"; readonly id: string; readonly index: number };

export interface PreviewStreamDownload {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
}

export interface PreviewStreamFileChooser {
  readonly id: string;
  readonly multiple: boolean;
  readonly accept: string;
}

export interface PreviewStreamTransferTarget {
  readonly threadId: string;
  readonly tabId: string;
  /** Resolve current credentials when the user starts a transfer, not when the stream connects. */
  readonly resolveAccess: () => Promise<DeviceHubAccess | null>;
}

const previewStreamUploadUrl = (
  access: DeviceHubAccess,
  target: Pick<PreviewStreamTransferTarget, "threadId" | "tabId">,
  chooserId: string,
): string =>
  withDeviceHubQuery(
    `${access.httpBase}/upload?${new URLSearchParams({
      threadId: target.threadId,
      tabId: target.tabId,
      chooser: chooserId,
    }).toString()}`,
    access,
  );

/** Creates a download URL with credentials fetched when the user chooses to save it. */
export async function resolvePreviewStreamDownload(
  download: Pick<PreviewStreamDownload, "id">,
  target: PreviewStreamTransferTarget,
): Promise<string> {
  const access = await target.resolveAccess();
  if (!access) throw new Error("The browser stream is no longer available.");
  return withDeviceHubQuery(
    `${access.httpBase}/download?${new URLSearchParams({
      threadId: target.threadId,
      tabId: target.tabId,
      id: download.id,
    }).toString()}`,
    access,
  );
}

/** Sends files to a page's open picker with credentials fetched immediately before upload. */
export async function uploadPreviewStreamFiles(
  chooser: PreviewStreamFileChooser,
  files: ReadonlyArray<Blob & { readonly name?: string }>,
  target: PreviewStreamTransferTarget,
): Promise<void> {
  const body = new FormData();
  for (const file of files) body.append("file", file, file.name ?? "file");
  const access = await target.resolveAccess();
  if (!access) throw new Error("The browser stream is no longer available.");
  const response = await fetch(previewStreamUploadUrl(access, target, chooser.id), {
    method: "POST",
    body,
    credentials: access.credentials ? "include" : "omit",
  });
  if (!response.ok) throw new Error((await response.text()) || "The upload was refused.");
}

export const previewStreamDownloadUrl = (
  target: Pick<PreviewStreamTarget, "access" | "threadId" | "tabId">,
  id: string,
): string =>
  withDeviceHubQuery(
    `${target.access.httpBase}/download?${new URLSearchParams({
      threadId: target.threadId,
      tabId: target.tabId,
      id,
    }).toString()}`,
    target.access,
  );

/** A native select the controller pressed; answer with a `selectMenu` input. Box in page CSS px. */
export interface PreviewStreamSelectMenu {
  readonly id: string;
  readonly options: ReadonlyArray<{ readonly label: string; readonly disabled: boolean }>;
  readonly selectedIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const isSelectMenuOptions = (value: unknown): value is PreviewStreamSelectMenu["options"] =>
  Array.isArray(value) &&
  value.every(
    (option) =>
      typeof option === "object" &&
      option !== null &&
      typeof option.label === "string" &&
      typeof option.disabled === "boolean",
  );

export interface PreviewStreamProbe {
  readonly x: number;
  readonly y: number;
  readonly editable: boolean;
}

export interface PreviewStreamPointer {
  readonly phase: "move" | "click";
  readonly x: number;
  readonly y: number;
  readonly sequence: number;
}

export const previewStreamModifiers = (event: {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}): number =>
  (event.altKey ? 1 : 0) |
  (event.ctrlKey ? 2 : 0) |
  (event.metaKey ? 4 : 0) |
  (event.shiftKey ? 8 : 0);

/**
 * Whether a key held with Ctrl or Cmd would edit the hidden input that forwards keys to the page.
 * That edit puts the input's sentinel in its undo history, and undo then types it into the page.
 */
export const previewStreamShortcutEditsInput = (event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}): boolean =>
  (event.ctrlKey || event.metaKey) &&
  (event.key === "Backspace" ||
    event.key === "Delete" ||
    (event.key.toLowerCase() === "z" &&
      event.ctrlKey !== event.metaKey &&
      !event.altKey &&
      !event.shiftKey));

export interface PreviewStreamTarget {
  readonly access: DeviceHubAccess;
  readonly threadId: string;
  readonly tabId: string;
  /** Viewer backing-store size in device px. The server never sends larger frames. */
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** Passive viewers reduce their own access, including automatic control grants. */
  readonly interactive?: boolean;
  /** Starts with frame streaming paused while keeping viewer presence attached. */
  readonly paused?: boolean;
}

export type PreviewStreamFrame = ArrayBuffer | VideoFrame;

export interface PreviewStreamEvents {
  /** A JPEG, or a decoded video frame the receiver must close. */
  readonly onFrame: (frame: PreviewStreamFrame) => void;
  readonly onViewport: (viewport: PreviewStreamViewport) => void;
  readonly onProbe?: (probe: PreviewStreamProbe) => void;
  readonly onPointer?: (pointer: PreviewStreamPointer) => void;
  readonly onControl?: (control: PreviewStreamControl) => void;
  readonly onClipboard?: (text: string) => void;
  readonly onDownload?: (download: PreviewStreamDownload) => void;

  readonly onPopup?: (tabId: string) => void;
  readonly onFileChooser?: (chooser: PreviewStreamFileChooser | null) => void;
  /** `null` when the page withdraws the menu or the connection that offered it ends. */
  readonly onSelectMenu?: (menu: PreviewStreamSelectMenu | null) => void;
  readonly onConnectedChange: (connected: boolean) => void;
  /** The upgrade was refused; refresh access and start a new client. */
  readonly onUnauthorized: () => void;
  readonly onGone?: () => void;
  readonly onHostSetup?: (setup: PreviewStreamHostSetup) => void;
  /** The server's browser cannot start; `reason` says why. */
  readonly onUnavailable?: (reason: string) => void;
}

export interface PreviewStreamClient {
  readonly send: (input: PreviewStreamInput) => boolean;
  readonly setPaused: (paused: boolean) => void;
  /**
   * Changes the frame size cap on the open connection, since reconnecting drops control.
   * False when the server cannot (an older one, or not connected yet): reconnect instead.
   */
  readonly setFrameCap: (maxWidth: number, maxHeight: number) => boolean;
  readonly stop: () => void;
}

const ACK_MESSAGE = JSON.stringify({ type: "ack" });
const PAUSE_MESSAGE = JSON.stringify({ type: "pause" });
const RESUME_MESSAGE = JSON.stringify({ type: "resume" });

const nowMicros = () => Math.round(performance.now() * 1000);

let decodableCodec: Promise<PreviewStreamCodec | null> | null = null;
const detectCodec = () =>
  (decodableCodec ??= (async () => {
    for (const codec of ["av1", "h264"] as const) {
      const support = await VideoDecoder.isConfigSupported(decoderConfig(codec)).catch(() => null);
      if (support?.supported) return codec;
    }
    return null;
  })());
const decoderConfig = (codec: PreviewStreamCodec): VideoDecoderConfig => ({
  codec: PREVIEW_STREAM_CODECS[codec],
  optimizeForLatency: true,
});

export function createPreviewStreamClient(
  target: PreviewStreamTarget,
  events: PreviewStreamEvents,
): PreviewStreamClient {
  let paused = target.paused === true;
  let maxWidth = Math.max(1, Math.round(target.maxWidth));
  let maxHeight = Math.max(1, Math.round(target.maxHeight));
  let frameCapSupported = false;
  let codec: PreviewStreamCodec | null = null;
  const streamUrl = () => {
    const query = new URLSearchParams({
      threadId: target.threadId,
      tabId: target.tabId,
      maxWidth: String(maxWidth),
      maxHeight: String(maxHeight),
    });
    if (target.interactive === false) query.set("interactive", "false");
    if (paused) query.set("paused", "true");
    if (codec) query.set("codec", codec);
    return withDeviceHubQuery(`${target.access.wsBase}/ws?${query.toString()}`, target.access);
  };
  let stopped = false;
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let control: PreviewStreamControl | null = null;
  let fileChooser: string | null = null;
  let selectMenu: string | null = null;
  // Older servers ignore pause; their latest frame paints on resume so an idle page is not stale.
  let pausedFrame: ArrayBuffer | null = null;
  let decoder: VideoDecoder | null = null;
  let imageReceivedAt = 0;
  let owedAcks = 0;

  const closeDecoder = () => {
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = null;
  };
  const decode = (ws: WebSocket, videoCodec: PreviewStreamCodec, message: Uint8Array) => {
    const isKey = message[0] === PREVIEW_STREAM_VIDEO_KEY;
    try {
      decoder ??= new VideoDecoder({
        output: (frame) => {
          // Images skip the decoder, so one that came later may already be painted.
          if (frame.timestamp < imageReceivedAt) return frame.close();
          pausedFrame = null;
          events.onFrame(frame);
        },
        error: () => stopVideo(ws),
      });
      decoder.ondequeue = () => acknowledge(ws);
      if (isKey) decoder.configure(decoderConfig(videoCodec));
      decoder.decode(
        new EncodedVideoChunk({
          type: isKey ? "key" : "delta",
          timestamp: nowMicros(),
          data: message.subarray(1),
        }),
      );
    } catch {
      stopVideo(ws);
    }
  };
  // Each chunk builds on the last, so a viewer that cannot decode one reconnects for JPEGs.
  const stopVideo = (ws: WebSocket) => {
    codec = null;
    ws.close();
  };
  // Chunks cannot be skipped, so a decoder that falls behind holds the server back.
  const acknowledge = (ws: WebSocket) => {
    if (decoder && decoder.decodeQueueSize > 1) return;
    for (; owedAcks > 0; owedAcks--) ws.send(ACK_MESSAGE);
  };

  // The server re-offers a picker still open, under a new id, when this viewer reattaches.
  const withdrawFileChooser = () => {
    if (fileChooser === null) return;
    fileChooser = null;
    events.onFileChooser?.(null);
  };
  // A menu's answer only reaches the server session that offered it.
  const withdrawSelectMenu = () => {
    if (selectMenu === null) return;
    selectMenu = null;
    events.onSelectMenu?.(null);
  };

  const connect = () => {
    if (stopped) return;
    const connectedPaused = paused;
    frameCapSupported = false;
    owedAcks = 0;
    const ws = new WebSocket(streamUrl());
    ws.binaryType = "arraybuffer";
    socket = ws;
    let opened = false;
    let hostSetup: PreviewStreamHostSetup | null = null;
    let unavailable: string | null = null;
    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      opened = true;
      if (paused !== connectedPaused) ws.send(paused ? PAUSE_MESSAGE : RESUME_MESSAGE);
      events.onConnectedChange(true);
    });
    ws.addEventListener("message", (event) => {
      if (socket !== ws) return;
      if (event.data instanceof ArrayBuffer) {
        failures = 0;
        // An empty message is the server timing the link by its ack.
        if (event.data.byteLength > 0) {
          const message = new Uint8Array(event.data);
          if (codec && message[0] !== 0xff) decode(ws, codec, message);
          else {
            imageReceivedAt = nowMicros();
            if (paused) pausedFrame = event.data;
            else events.onFrame(event.data);
          }
        }
        owedAcks++;
        acknowledge(ws);
        return;
      }
      if (typeof event.data !== "string") return;
      let message: unknown;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (typeof message !== "object" || message === null) return;
      const {
        type,
        x,
        y,
        width,
        height,
        editable,
        canOperate,
        controller,
        generation,
        dialog,
        text,
        id,
        fileName,
        sizeBytes,
        multiple,
        accept,
        phase,
        sequence,
        tabId,
        options,
        selectedIndex,
        message: reason,
      } = message as Record<string, unknown>;
      if (type === "frameCapSupported") {
        frameCapSupported = true;
      } else if (type === "hostSetup") {
        hostSetup = decodeHostSetup(event.data);
      } else if (type === "unavailable" && typeof reason === "string") {
        unavailable = reason;
      } else if (
        type === "fileChooser" &&
        typeof id === "string" &&
        typeof multiple === "boolean" &&
        typeof accept === "string"
      ) {
        fileChooser = id;
        events.onFileChooser?.({
          id,
          multiple,
          accept,
        });
      } else if (
        type === "selectMenu" &&
        typeof id === "string" &&
        isSelectMenuOptions(options) &&
        typeof selectedIndex === "number" &&
        typeof x === "number" &&
        typeof y === "number" &&
        typeof width === "number" &&
        typeof height === "number"
      ) {
        selectMenu = id;
        events.onSelectMenu?.({ id, options, selectedIndex, x, y, width, height });
      } else if (type === "selectMenuClosed" && typeof id === "string") {
        if (selectMenu === id) withdrawSelectMenu();
      } else if (type === "fileChooserClosed" && typeof id === "string") {
        if (fileChooser !== id) return;
        fileChooser = null;
        events.onFileChooser?.(null);
      } else if (
        type === "pointer" &&
        (phase === "move" || phase === "click") &&
        typeof x === "number" &&
        typeof y === "number" &&
        typeof sequence === "number"
      ) {
        events.onPointer?.({ phase, x, y, sequence });
      } else if (type === "popup" && typeof tabId === "string") {
        events.onPopup?.(tabId);
      } else if (type === "clipboard" && typeof text === "string") {
        events.onClipboard?.(text);
      } else if (
        type === "download" &&
        typeof id === "string" &&
        typeof fileName === "string" &&
        typeof sizeBytes === "number"
      ) {
        events.onDownload?.({
          id,
          fileName,
          sizeBytes,
        });
      } else if (type === "viewport" && typeof width === "number" && typeof height === "number") {
        failures = 0;
        events.onViewport({ width, height });
      } else if (
        type === "probe" &&
        typeof x === "number" &&
        typeof y === "number" &&
        typeof editable === "boolean"
      ) {
        events.onProbe?.({ x, y, editable });
      } else if (
        type === "control" &&
        typeof canOperate === "boolean" &&
        (controller === "agent" ||
          controller === "you" ||
          controller === "another-viewer" ||
          controller === "unclaimed") &&
        typeof generation === "number" &&
        isPreviewStreamDialog(dialog)
      ) {
        const nextControl: PreviewStreamControl = {
          canOperate,
          controller,
          generation,
          dialog,
        };
        control = nextControl;
        events.onControl?.(nextControl);
      }
    });
    ws.addEventListener("close", (event) => {
      if (socket !== ws) return;
      socket = null;
      control = null;
      pausedFrame = null;
      closeDecoder();
      withdrawFileChooser();
      withdrawSelectMenu();
      if (opened) events.onConnectedChange(false);
      if (stopped) return;
      if (event.code === 4404) {
        stopped = true;
        events.onGone?.();
        return;
      }
      if (event.code === PREVIEW_STREAM_HOST_SETUP_CLOSE_CODE) {
        stopped = true;
        events.onHostSetup?.(hostSetup ?? decodeHostSetup(event.reason));
        return;
      }
      if (event.code === PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE) {
        stopped = true;
        events.onUnavailable?.(unavailable ?? event.reason);
        return;
      }
      // Rejected upgrades surface as 1006 before open for both cookies and tickets.
      if (event.code === 1008 || event.code === 4401 || (!opened && event.code === 1006)) {
        stopped = true;
        events.onUnauthorized();
        return;
      }
      retryTimer = setTimeout(connect, Math.min(500 * 2 ** failures++, 10_000));
    });
    ws.addEventListener("error", () => ws.close());
  };

  if ("VideoDecoder" in globalThis)
    void detectCodec().then((detected) => {
      codec = detected;
      connect();
    });
  else connect();

  return {
    send: (input) => {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      if (!control?.canOperate) return false;
      if (input.type !== "takeControl" && control.controller !== "you") return false;
      socket.send(JSON.stringify(input));
      return true;
    },
    setPaused: (nextPaused) => {
      if (stopped || paused === nextPaused) return;
      paused = nextPaused;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(nextPaused ? PAUSE_MESSAGE : RESUME_MESSAGE);
      }
      const frame = pausedFrame;
      pausedFrame = null;
      if (!nextPaused && frame) events.onFrame(frame);
    },
    setFrameCap: (nextWidth, nextHeight) => {
      nextWidth = Math.max(1, Math.round(nextWidth));
      nextHeight = Math.max(1, Math.round(nextHeight));
      if (stopped || (nextWidth === maxWidth && nextHeight === maxHeight)) return true;
      maxWidth = nextWidth;
      maxHeight = nextHeight;
      if (socket?.readyState !== WebSocket.OPEN || !frameCapSupported) return false;
      socket.send(JSON.stringify({ type: "frameCap", maxWidth, maxHeight }));
      return true;
    },
    stop: () => {
      stopped = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      const ws = socket;
      socket = null;
      control = null;
      pausedFrame = null;
      closeDecoder();
      withdrawFileChooser();
      withdrawSelectMenu();
      ws?.close();
    },
  };
}

export interface PreviewFramePainter {
  readonly paint: (frame: PreviewStreamFrame) => void;
  readonly stop: () => void;
}

const closeFrame = (frame: PreviewStreamFrame | null) => {
  if (frame && !(frame instanceof ArrayBuffer)) frame.close();
};

/** One decode at a time, keeping only the latest waiting frame for slow viewers. */
export function createPreviewFramePainter(
  canvas: HTMLCanvasElement,
  onPainted?: () => void,
): PreviewFramePainter {
  const context = canvas.getContext("2d");
  let stopped = false;
  let decoding = false;
  let waiting: PreviewStreamFrame | null = null;
  const paintImage = (image: ImageBitmap | VideoFrame, width: number, height: number) => {
    if (!stopped && context) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.drawImage(image, 0, 0);
      onPainted?.();
    }
    image.close();
  };
  const draw = (frame: PreviewStreamFrame) => {
    if (!(frame instanceof ArrayBuffer)) {
      paintImage(frame, frame.displayWidth, frame.displayHeight);
      return;
    }
    decoding = true;
    void createImageBitmap(new Blob([frame], { type: "image/jpeg" }))
      .then((bitmap) => paintImage(bitmap, bitmap.width, bitmap.height))
      .catch(() => undefined)
      .finally(() => {
        decoding = false;
        const next = waiting;
        waiting = null;
        if (next && !stopped) draw(next);
        else closeFrame(next);
      });
  };
  return {
    paint: (frame) => {
      if (stopped) return closeFrame(frame);
      if (!decoding) return draw(frame);
      closeFrame(waiting);
      waiting = frame;
    },
    stop: () => {
      stopped = true;
      closeFrame(waiting);
      waiting = null;
    },
  };
}

const decodeHostSetup = (reason: string): PreviewStreamHostSetup => {
  try {
    const value = JSON.parse(reason) as Partial<PreviewStreamHostSetup>;
    if (
      (value.need === "sandbox" || value.need === "libraries") &&
      typeof value.command === "string"
    ) {
      return { need: value.need, command: value.command };
    }
  } catch {}
  return { need: "sandbox", command: "sudo npx supaterm browser setup" };
};

export const previewStreamHostSetupMessage = (
  setup: PreviewStreamHostSetup,
  resolve: M = mSource,
) =>
  setup.need === "sandbox"
    ? resolve(
        msg(
          "This server's host blocks the sandbox its browser runs in. Run this once on the host, then try again:",
        ),
      )
    : resolve(
        msg(
          "This server's host is missing libraries its browser needs. Run this once on the host, then try again:",
        ),
      );
