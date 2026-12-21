import {
  GUEST_SESSION_TTL_MS,
  GuestJoinResult,
  type GuestRelayFrame,
  type GuestRelayRequest,
  isGuestRelayUrl,
} from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import init, { connect, type Guest } from "../../../guest-wasm/supaterm_guest.js";
import { inviteShareId } from "./guestStream.logic";
import type { GuestTransport } from "./guestTransport";

const PREFIX = "supaterm:guest:v1:";
const SavedSession = Schema.Struct({ session: Schema.String, expires: Schema.Number });
const decodeSaved = Schema.decodeUnknownOption(Schema.fromJsonString(SavedSession));
const decodeJoined = Schema.decodeUnknownSync(GuestJoinResult);
const replyHeader = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      ok: Schema.Boolean,
      data: Schema.optional(Schema.Unknown),
      reason: Schema.optional(Schema.String),
      message: Schema.optional(Schema.String),
    }),
  ),
);
const fileHeader = Schema.decodeUnknownSync(
  Schema.Struct({
    size: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 * 1024 * 1024 })),
    mime: Schema.String,
  }),
);
const encode = new TextEncoder();

function savedSession(shareId: string) {
  const saved = decodeSaved(localStorage.getItem(PREFIX + shareId));
  if (saved._tag === "Some" && saved.value.expires > Date.now()) return saved.value.session;
  localStorage.removeItem(PREFIX + shareId);
  return undefined;
}

function readLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const relay = params.get("relay") ?? "";
  const host = params.get("host") ?? "";
  const credential = params.get("invite") ?? "";
  const shareId = inviteShareId(credential);
  return shareId !== null &&
    /^[A-Za-z0-9_-]{22}$/.test(shareId) &&
    /^[a-f0-9]{64}$/.test(host) &&
    isGuestRelayUrl(relay, location.hostname === "127.0.0.1")
    ? { relay, host, credential, shareId }
    : null;
}

function readReply(stream: Awaited<ReturnType<Guest["request"]>>) {
  let pending: Uint8Array = new Uint8Array();
  const nextLine = async () => {
    const decoder = new TextDecoder();
    let line = "";
    while (true) {
      const index = pending.indexOf(10);
      if (index >= 0) {
        line += decoder.decode(pending.subarray(0, index));
        pending = pending.subarray(index + 1);
        return line;
      }
      line += decoder.decode(pending, { stream: true });
      if (line.length > 32 * 1024 * 1024) throw new Error("Guest frame too large");
      const chunk = await stream.read();
      if (!chunk) throw new Error("Guest stream closed");
      pending = chunk;
    }
  };

  const readFile = async (data: unknown) => {
    const { size, mime } = fileHeader(data);
    const file = new Uint8Array(size);
    for (let offset = 0; offset < size;) {
      if (!pending.length) pending = (await stream.read()) ?? new Uint8Array();
      if (!pending.length || offset + pending.length > size)
        throw new Error("Incomplete guest file");
      file.set(pending, offset);
      offset += pending.length;
      pending = new Uint8Array();
    }
    return new Response(file, { headers: { "content-type": mime } });
  };
  return { nextLine, readFile };
}

function makeTransport({
  relay,
  host,
  credential,
  shareId,
}: NonNullable<ReturnType<typeof readLink>>): GuestTransport {
  let session = savedSession(shareId);
  // Who the guest is comes from the session, so each tab connects under a key of its own.
  const key = crypto.getRandomValues(new Uint8Array(32));
  let connection: Promise<Guest> | undefined;
  const disconnect = () => {
    const old = connection;
    connection = undefined;
    void old?.then((client) => client.close()).catch(() => {});
  };
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  const exchange = async (
    request: typeof GuestRelayRequest.Encoded,
    files: ReadonlyArray<Blob> = [],
    signal?: AbortSignal | null,
    message?: (data: string) => void,
  ) => {
    if (request.op !== "join" && session === undefined) return new Response(null, { status: 403 });
    const frame: typeof GuestRelayFrame.Encoded = {
      request,
      ...(session === undefined ? {} : { session }),
    };
    const header = encode.encode(JSON.stringify(frame) + "\n");
    const bytes = files.length
      ? new Uint8Array(await new Blob([header, ...files]).arrayBuffer())
      : header;
    const current = (connection ??= connect(relay, host, key));
    try {
      const client = await current;
      signal?.throwIfAborted();
      const stream = await client.request(bytes);
      const cancel = stream.cancellation();
      const abort = () => cancel.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const { nextLine, readFile } = readReply(stream);
      try {
        signal?.throwIfAborted();
        const response = replyHeader(await nextLine());
        if (!response.ok) return Response.json(response, { status: 403 });
        if (request.op === "join") {
          session = decodeJoined(response.data).session;
          localStorage.setItem(
            PREFIX + shareId,
            JSON.stringify({ session, expires: Date.now() + GUEST_SESSION_TTL_MS }),
          );
          return new Response(null, { status: 204 });
        }
        if (message) {
          while (!signal?.aborted) message(await nextLine());
        }
        if (request.op === "attachment" || request.op === "media") {
          return await readFile(response.data);
        }
        return Response.json(response.data ?? null);
      } finally {
        signal?.removeEventListener("abort", abort);
        if (!signal?.aborted) cancel.free();
        stream.free();
      }
    } catch (error) {
      if (
        !signal?.aborted &&
        connection === current &&
        (request.op === "stream" || request.op === "session" || request.op === "join")
      )
        disconnect();
      throw error;
    }
  };
  return {
    entry: { credential, shareId },
    directUrls: false,
    request(request, signal) {
      switch (request.op) {
        case "messages":
          return exchange(
            {
              op: "messages",
              body: request.body,
              files: request.files.map((file) => ({
                name: file.name,
                contentType: file.type,
                size: file.size,
              })),
            },
            request.files,
            signal,
          );
        case "transcribe":
          return exchange(
            { op: "transcribe", size: request.audio.byteLength },
            [new Blob([request.audio])],
            signal,
          );
        case "session":
          return exchange({ op: "session" }, [], signal);
        case "history":
          return exchange({ op: "history", cursor: request.cursor }, [], signal);
        case "item":
        case "attachment":
          return exchange({ op: request.op, id: request.id }, [], signal);
        case "media":
          return exchange({ op: "media", path: request.path }, [], signal);
        default:
          return exchange(request, [], signal);
      }
    },
    subscribe(_shareId, request, callbacks) {
      const abort = new AbortController();
      let retry: ReturnType<typeof setTimeout> | undefined;
      let delay = 500;
      const start = async () => {
        clearTimeout(retry);
        retry = undefined;
        try {
          const result = await exchange(request, [], abort.signal, (line) => {
            delay = 500;
            callbacks.message(line);
          });
          if (!abort.signal.aborted && !result.ok) callbacks.closed();
        } catch {
          if (abort.signal.aborted) return;
          callbacks.disconnected?.();
          retry = setTimeout(start, delay);
          delay = Math.min(15000, delay * 2);
        }
      };
      const wake = () => {
        if (retry && !document.hidden) void start();
      };
      window.addEventListener("online", wake);
      document.addEventListener("visibilitychange", wake);
      void start();
      return () => {
        abort.abort();
        clearTimeout(retry);
        window.removeEventListener("online", wake);
        document.removeEventListener("visibilitychange", wake);
      };
    },
  };
}

export async function openGuestRelay(): Promise<GuestTransport | null> {
  const link = readLink();
  if (link === null) return null;
  await init();
  return makeTransport(link);
}
