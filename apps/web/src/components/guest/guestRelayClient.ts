import { isGuestRelayUrl, GUEST_SHARE_TTL_MS, type GuestRelayRequest } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import init, { connect, type Guest } from "../../../guest-wasm/supaterm_guest.js";
import { inviteShareId } from "./guestStream.logic";
import type { GuestTransport } from "./guestTransport";

const prefix = "supaterm:guest:v1:";
const Identity = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  host: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  relay: Schema.String,
  shareId: Schema.NonEmptyString,
  expires: Schema.Number,
});
const identityFrom = Schema.decodeUnknownOption(Schema.fromJsonString(Identity));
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
const keyBytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

function identity(host: string) {
  const value = identityFrom(localStorage.getItem(prefix + host));
  if (value._tag === "Some" && value.value.expires > Date.now() && value.value.host === host)
    return value.value;
  localStorage.removeItem(prefix + host);
  return null;
}

function takeInvite() {
  const params = new URLSearchParams(location.hash.slice(1));
  const host = params.get("host") ?? history.state?.guestHost;
  const credential = params.get("invite");
  history.replaceState(null, "", location.pathname);
  if (typeof host !== "string" || !/^[a-f0-9]{64}$/.test(host)) return null;
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) identity(key.slice(prefix.length));
  }
  const saved = identity(host);
  const relay = params.get("relay") ?? saved?.relay;
  const shareId = credential ? inviteShareId(credential) : saved?.shareId;
  if (!relay || !shareId || !/^[A-Za-z0-9_-]{22}$/.test(shareId)) return null;
  if (!isGuestRelayUrl(relay, location.hostname === "127.0.0.1")) return null;
  if (saved && (saved.relay !== relay || saved.shareId !== shareId)) return null;
  history.replaceState({ guestHost: host }, "", location.pathname);
  return {
    credential,
    record: saved ?? {
      key: randomKey(),
      relay,
      host,
      shareId,
      expires: Date.now() + GUEST_SHARE_TTL_MS,
    },
    returning: saved !== null,
  };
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

function makeTransport(invite: NonNullable<ReturnType<typeof takeInvite>>): GuestTransport {
  const { host, relay, key, shareId } = invite.record;
  const entry = { shareId, credential: invite.credential };
  invite.credential = null;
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
    if (request.op === "session" && !invite.returning) return new Response(null, { status: 403 });
    if (request.op === "redeem") {
      const existing = identity(host);
      if (existing && existing.key !== key) throw new Error("Guest identity changed");
      localStorage.setItem(prefix + host, JSON.stringify(invite.record));
    }
    const header = encode.encode(JSON.stringify(request) + "\n");
    const bytes = files.length
      ? new Uint8Array(await new Blob([header, ...files]).arrayBuffer())
      : header;
    const current = (connection ??= connect(relay, host, keyBytes(key)));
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
        if (!response.ok) {
          if (response.reason === "used") localStorage.removeItem(prefix + host);
          return Response.json(response, { status: 403 });
        }
        if (request.op === "redeem" || request.op === "session") entry.credential = null;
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
        (request.op === "stream" || request.op === "session" || request.op === "redeem")
      )
        disconnect();
      throw error;
    }
  };
  return {
    entry,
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

export async function openGuestRelay(): Promise<GuestTransport | "occupied" | null> {
  const invite = takeInvite();
  if (!invite) return null;
  await init();
  if (navigator.locks) {
    const acquired = Promise.withResolvers<boolean>();
    void navigator.locks
      .request(prefix + invite.record.host, { ifAvailable: true }, (lock) => {
        acquired.resolve(lock !== null);
        if (!lock) return;
        return new Promise<void>((release) =>
          window.addEventListener("pagehide", () => release(), { once: true }),
        );
      })
      .catch(acquired.reject);
    if (!(await acquired.promise)) return "occupied";
  }
  return makeTransport(invite);
}
