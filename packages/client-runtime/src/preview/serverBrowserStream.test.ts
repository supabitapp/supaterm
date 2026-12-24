import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE } from "@supaterm/contracts/preview";

import {
  createPreviewStreamClient,
  resolvePreviewStreamDownload,
  type PreviewStreamControl,
  uploadPreviewStreamFiles,
} from "./serverBrowserStream.ts";

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static current: FakeSocket;
  readyState = 1;
  binaryType = "";
  readonly sent: string[] = [];
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.current = this;
  }
  send(value: string) {
    this.sent.push(value);
  }
  close() {
    this.readyState = 3;
  }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  control(value: PreviewStreamControl) {
    this.message(JSON.stringify({ type: "control", ...value }));
  }
}

const target = {
  access: {
    httpBase: "http://preview.test/api/preview-stream",
    wsBase: "ws://preview.test/api/preview-stream",
    query: {},
    credentials: true,
  },
  threadId: "thread",
  tabId: "tab",
  maxWidth: 800,
  maxHeight: 600,
};

describe("preview stream control", () => {
  beforeEach(() => vi.stubGlobal("WebSocket", FakeSocket));
  afterEach(() => vi.unstubAllGlobals());
  const connect = () => {
    const onFrame = vi.fn();
    const onControl = vi.fn();
    const client = createPreviewStreamClient(target, {
      onFrame,
      onControl,
      onViewport: vi.fn(),
      onConnectedChange: vi.fn(),
      onUnauthorized: vi.fn(),
    });
    return { client, socket: FakeSocket.current, onFrame, onControl };
  };
  const agent: PreviewStreamControl = {
    canOperate: true,
    controller: "agent",
    generation: 1,
    dialog: null,
  };

  it("pauses and resumes frame streaming regardless of control and syncs pause across open/reconnect", () => {
    vi.useFakeTimers();
    try {
      const onFrame = vi.fn();
      const client = createPreviewStreamClient(
        { ...target, paused: true },
        {
          onFrame,
          onControl: vi.fn(),
          onViewport: vi.fn(),
          onConnectedChange: vi.fn(),
          onUnauthorized: vi.fn(),
        },
      );
      const firstSocket = FakeSocket.current;
      expect(new URL(firstSocket.url).searchParams.get("paused")).toBe("true");
      firstSocket.readyState = 0; // CONNECTING
      client.setPaused(false);
      expect(firstSocket.sent).toEqual([]);
      firstSocket.readyState = FakeSocket.OPEN;
      firstSocket.dispatchEvent(new Event("open"));
      expect(firstSocket.sent).toEqual(['{"type":"resume"}']);

      // Read-only / non-controlling viewers can pause and resume their own stream.
      firstSocket.control({ ...agent, canOperate: false });
      client.setPaused(true);
      expect(firstSocket.sent).toEqual(['{"type":"resume"}', '{"type":"pause"}']);

      // In-flight binary frames arriving while paused are acked without painting.
      firstSocket.message(new ArrayBuffer(4));
      expect(onFrame).not.toHaveBeenCalled();
      expect(firstSocket.sent).toEqual(['{"type":"resume"}', '{"type":"pause"}', '{"type":"ack"}']);

      // Reconnecting while paused includes paused=true on the new WebSocket URL.
      firstSocket.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
      vi.advanceTimersByTime(500);
      expect(FakeSocket.current).not.toBe(firstSocket);
      expect(new URL(FakeSocket.current.url).searchParams.get("paused")).toBe("true");
      client.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("decodes video beside images and reconnects for images when decoding fails", async () => {
    vi.useFakeTimers();
    try {
      const decoded: Array<{ type: string; timestamp: number; data: Uint8Array }> = [];
      let decoder!: FakeDecoder;
      class FakeDecoder {
        static isConfigSupported = async ({ codec }: { codec: string }) => ({
          supported: codec.startsWith("avc1"),
        });
        state = "configured";
        decodeQueueSize = 0;
        ondequeue = () => {};
        readonly output: (frame: object) => void;
        readonly error: () => void;
        constructor(init: { output: (frame: object) => void; error: () => void }) {
          this.output = init.output;
          this.error = init.error;
          decoder = this;
        }
        configure() {}
        decode(chunk: (typeof decoded)[number]) {
          decoded.push(chunk);
        }
        close() {
          this.state = "closed";
        }
      }
      vi.stubGlobal("VideoDecoder", FakeDecoder);
      vi.stubGlobal("EncodedVideoChunk", function (this: object, init: object) {
        Object.assign(this, init);
      });
      const { client, onFrame } = connect();
      await vi.advanceTimersByTimeAsync(0);
      const socket = FakeSocket.current;
      expect(new URL(socket.url).searchParams.get("codec")).toBe("h264");
      const outputFrame = (chunk: (typeof decoded)[number]) => {
        const frame = { timestamp: chunk.timestamp, close: vi.fn() };
        decoder.output(frame);
        return frame;
      };

      socket.message(new Uint8Array([1, 10]).buffer);
      expect(onFrame).toHaveBeenLastCalledWith(outputFrame(decoded[0]!));

      // Video keeps decoding while paused, because each chunk builds on the last.
      client.setPaused(true);
      vi.advanceTimersByTime(10);
      socket.message(new Uint8Array([0, 11]).buffer);
      expect(decoded).toMatchObject([
        { type: "key", data: new Uint8Array([10]) },
        { type: "delta", data: new Uint8Array([11]) },
      ]);
      client.setPaused(false);

      // The image is newer than the chunk still decoding, which must not paint over it.
      vi.advanceTimersByTime(10);
      const image = new Uint8Array([0xff, 0xd8]).buffer;
      socket.message(image);
      expect(outputFrame(decoded[1]!).close).toHaveBeenCalled();
      expect(onFrame).toHaveBeenLastCalledWith(image);

      // A decoder that falls behind holds back every ack until it has caught up.
      const acks = () => socket.sent.filter((sent) => sent === '{"type":"ack"}').length;
      expect(acks()).toBe(3);
      decoder.decodeQueueSize = 3;
      socket.message(new Uint8Array([0, 12]).buffer);
      socket.message(new Uint8Array([0, 13]).buffer);
      decoder.decodeQueueSize = 2;
      decoder.ondequeue();
      expect(acks()).toBe(3);
      decoder.decodeQueueSize = 1;
      decoder.ondequeue();
      expect(acks()).toBe(5);

      decoder.error();
      expect(socket.readyState).toBe(3);
      socket.dispatchEvent(Object.assign(new Event("close"), { code: 1005 }));
      vi.advanceTimersByTime(500);
      expect(new URL(FakeSocket.current.url).searchParams.has("codec")).toBe(false);
      client.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("changes the frame cap in place only on a server that supports it", () => {
    vi.useFakeTimers();
    try {
      const { client, socket } = connect();
      socket.control(agent);
      // An older server never says it supports the message, so the caller must reconnect.
      expect(client.setFrameCap(1200, 900)).toBe(false);
      expect(socket.sent).toEqual([]);

      socket.message(JSON.stringify({ type: "frameCapSupported" }));
      expect(client.setFrameCap(1600, 1200)).toBe(true);
      expect(socket.sent).toEqual(['{"type":"frameCap","maxWidth":1600,"maxHeight":1200}']);
      expect(client.setFrameCap(1600, 1200)).toBe(true);
      expect(socket.sent).toHaveLength(1);

      socket.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
      vi.advanceTimersByTime(500);
      const params = new URL(FakeSocket.current.url).searchParams;
      expect([params.get("maxWidth"), params.get("maxHeight")]).toEqual(["1600", "1200"]);
      // Support is per connection.
      expect(client.setFrameCap(1800, 1300)).toBe(false);
      client.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("paints the latest frame an older server sent while paused on resume, never across reconnects", () => {
    vi.useFakeTimers();
    try {
      const { client, socket, onFrame } = connect();
      const frame = (value: number) => new Uint8Array([value]).buffer;
      const first = frame(1);
      socket.message(first);
      client.setPaused(true);
      // An older server ignores pause and keeps streaming; every frame is still acked.
      socket.message(frame(9));
      const second = frame(2);
      socket.message(second);
      expect(onFrame).toHaveBeenCalledTimes(1);
      expect(socket.sent.filter((sent) => sent === '{"type":"ack"}')).toHaveLength(3);
      client.setPaused(false);
      expect(onFrame).toHaveBeenNthCalledWith(2, second);
      client.setPaused(true);
      client.setPaused(false);
      expect(onFrame).toHaveBeenCalledTimes(2);

      client.setPaused(true);
      socket.message(frame(3));
      socket.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
      vi.advanceTimersByTime(500);
      client.setPaused(false);
      expect(onFrame).toHaveBeenCalledTimes(2);

      client.setPaused(true);
      FakeSocket.current.message(frame(4));
      client.stop();
      client.setPaused(false);
      expect(onFrame).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps read-only frames flowing while refusing takeover and every mutation", () => {
    const { client, socket, onFrame } = connect();
    socket.control({ ...agent, canOperate: false });
    const frame = new ArrayBuffer(3);
    socket.message(frame);
    expect(onFrame).toHaveBeenCalledWith(frame);
    expect(client.send({ type: "takeControl" })).toBe(false);
    expect(client.send({ type: "resize", width: 390, height: 844 })).toBe(false);
    expect(client.send({ type: "reload" })).toBe(false);
    expect(socket.sent).toEqual(['{"type":"ack"}']);
    client.stop();
  });

  it("revokes input immediately on release and exposes pending dialog state", () => {
    const { client, socket, onControl } = connect();
    const owned = {
      ...agent,
      controller: "you" as const,
      dialog: { type: "prompt", message: "Name?", defaultValue: "initial" },
    };
    socket.control(owned);
    expect(onControl).toHaveBeenLastCalledWith(owned);
    expect(client.send({ type: "dialog", accept: true, promptText: "answer" })).toBe(true);
    expect(client.send({ type: "releaseControl" })).toBe(true);
    socket.control({ ...agent, generation: 2 });
    expect(client.send({ type: "text", text: "late input" })).toBe(false);
    expect(client.send({ type: "dialog", accept: false })).toBe(false);
    client.stop();
  });
});

describe("preview stream transfers", () => {
  beforeEach(() => vi.stubGlobal("WebSocket", FakeSocket));
  afterEach(() => vi.unstubAllGlobals());

  it("reports why the server's browser cannot start and does not reconnect", () => {
    vi.useFakeTimers();
    try {
      const onUnavailable = vi.fn();
      const onUnauthorized = vi.fn();
      createPreviewStreamClient(target, {
        onFrame: vi.fn(),
        onControl: vi.fn(),
        onViewport: vi.fn(),
        onConnectedChange: vi.fn(),
        onUnauthorized,
        onUnavailable,
      });
      const socket = FakeSocket.current;
      const reason =
        "Supaterm is installing its headless browser (unpacking). Try again in a minute.";
      socket.message(JSON.stringify({ type: "unavailable", message: reason }));
      socket.dispatchEvent(
        Object.assign(new Event("close"), {
          code: PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE,
          reason: "truncated",
        }),
      );
      vi.advanceTimersByTime(10_000);
      expect(onUnavailable).toHaveBeenCalledWith(reason);
      expect(onUnauthorized).not.toHaveBeenCalled();
      expect(FakeSocket.current).toBe(socket);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers a download descriptor without embedding the stream's expiring ticket", () => {
    const onDownload = vi.fn();
    createPreviewStreamClient(
      {
        ...target,
        access: { ...target.access, query: { wsTicket: "ticket" }, credentials: false },
      },
      {
        onFrame: vi.fn(),
        onDownload,
        onViewport: vi.fn(),
        onConnectedChange: vi.fn(),
        onUnauthorized: vi.fn(),
      },
    );
    FakeSocket.current.message(
      JSON.stringify({ type: "download", id: "d1", fileName: "a b.csv", sizeBytes: 3 }),
    );
    expect(onDownload).toHaveBeenCalledExactlyOnceWith({
      id: "d1",
      fileName: "a b.csv",
      sizeBytes: 3,
    });
  });

  it("resolves download URLs with access refreshed at save time", async () => {
    const resolveAccess = vi.fn(async () => ({
      httpBase: "http://preview.test/api/preview-stream",
      wsBase: "ws://preview.test/api/preview-stream",
      query: { wsTicket: "fresh-ticket" },
      credentials: false,
    }));

    await expect(
      resolvePreviewStreamDownload(
        { id: "d1" },
        { threadId: "thread", tabId: "tab", resolveAccess },
      ),
    ).resolves.toBe(
      "http://preview.test/api/preview-stream/download?threadId=thread&tabId=tab&id=d1&wsTicket=fresh-ticket",
    );
    expect(resolveAccess).toHaveBeenCalledOnce();
  });

  it("resolves upload access after the user finishes choosing files", async () => {
    const resolveAccess = vi.fn(async () => ({
      httpBase: "http://preview.test/api/preview-stream",
      wsBase: "ws://preview.test/api/preview-stream",
      query: { wsTicket: "fresh-ticket" },
      credentials: false,
    }));
    const fetchMock = vi.fn(async (_input: string | URL, _init?: RequestInit) => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await uploadPreviewStreamFiles(
      { id: "chooser-1", multiple: true, accept: ".csv" },
      [new Blob(["file contents"], { type: "text/csv" })],
      { threadId: "thread", tabId: "tab", resolveAccess },
    );

    expect(resolveAccess).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://preview.test/api/preview-stream/upload?threadId=thread&tabId=tab&chooser=chooser-1&wsTicket=fresh-ticket",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      credentials: "omit",
    });
  });
});
