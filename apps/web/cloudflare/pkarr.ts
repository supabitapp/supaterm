// The lookup server for pairing words and hosts' home relays: a pkarr relay (https://pkarr.org) that keeps
// each record in its own Durable Object, so "only a newer record replaces it" holds.

const RECORD_TTL_MS = 60 * 60 * 1000;
const SIGNATURE_BYTES = 64;
const HEADER_BYTES = SIGNATURE_BYTES + 8;
const MAX_PAYLOAD_BYTES = HEADER_BYTES + 1000;
const Z_BASE_32 = "ybndrfg8ejkmcpqxot1uwisza345h769";

// A share link's page looks its host up from the browser. Records are public and signed.
const ANY_ORIGIN = { "access-control-allow-origin": "*" };

type Bytes = Uint8Array<ArrayBuffer>;

interface RecordStorage {
  get(key: string): Promise<Bytes | undefined>;
  put(key: string, value: Bytes): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(scheduledTime: number): Promise<void>;
}

interface Publisher {
  name: string;
  client: string;
  lastWrite?: number;
}

type Attachment = Publisher | { missingSince: number } | null;

interface Socket extends Pick<WebSocket, "send" | "close" | "readyState"> {
  serializeAttachment(value: Attachment): void;
  deserializeAttachment(): Attachment;
}

declare const WebSocketPair: new () => { 0: Socket; 1: Socket };

interface RecordState {
  readonly storage: RecordStorage;
  acceptWebSocket(socket: Socket, tags: string[]): void;
  getWebSockets(tag?: string): Socket[];
}

interface Env {
  readonly RECORDS: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
  readonly WRITES: RateLimit;
  readonly READS: RateLimit;
}

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

function publicKeyOf(name: string): Bytes | null {
  if (name.length !== 52) return null;
  const key = new Uint8Array(32);
  let buffer = 0;
  let bits = 0;
  let length = 0;
  for (const char of name) {
    const value = Z_BASE_32.indexOf(char);
    if (value < 0) return null;
    buffer = ((buffer << 5) | value) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key[length++] = (buffer >> bits) & 0xff;
    }
  }
  const canonical = (buffer & ((1 << bits) - 1)) === 0;
  return canonical ? key : null;
}

const timestampOf = (payload: Uint8Array) =>
  new DataView(payload.buffer, payload.byteOffset + SIGNATURE_BYTES, 8).getBigUint64(0);

async function signedBy(key: Bytes, payload: Bytes): Promise<boolean> {
  const packet = payload.subarray(HEADER_BYTES);
  const prefix = new TextEncoder().encode(`3:seqi${timestampOf(payload)}e1:v${packet.length}:`);
  const signed = new Uint8Array(prefix.length + packet.length);
  signed.set(prefix);
  signed.set(packet, prefix.length);
  try {
    const verifier = await crypto.subtle.importKey("raw", key, "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify(
      "Ed25519",
      verifier,
      payload.subarray(0, SIGNATURE_BYTES),
      signed,
    );
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const name = /^\/pkarr\/([^/]+)$/.exec(new URL(request.url).pathname)?.[1];
    if (name === undefined) return new Response("not found", { status: 404 });
    const key = publicKeyOf(name);
    if (key === null) return new Response("invalid key", { status: 400 });
    if (request.method !== "GET" && request.method !== "PUT")
      return new Response(null, { status: 405, headers: { allow: "GET, PUT" } });
    const limiter = request.method === "PUT" ? env.WRITES : env.READS;
    const client = request.headers.get("cf-connecting-ip") ?? "";
    if (!(await limiter.limit({ key: client })).success)
      return new Response("rate limited", { status: 429 });
    const record = env.RECORDS.getByName(name);
    if (request.method === "GET") return record.fetch(request);

    // A declared length bounds the read. iroh's client always sends one.
    const length = request.headers.get("content-length");
    if (length === null) return new Response("length required", { status: 411 });
    if (!(Number(length) <= MAX_PAYLOAD_BYTES))
      return new Response("payload too large", { status: 413 });
    const payload = new Uint8Array(await request.arrayBuffer());
    if (payload.length < HEADER_BYTES || !(await signedBy(key, payload)))
      return new Response("invalid signature", { status: 400 });
    return record.fetch(new Request(request.url, { method: "PUT", body: payload }));
  },
};

export class PkarrRecord {
  readonly #state: RecordState;
  readonly #writes: RateLimit;

  constructor(state: RecordState, env: Pick<Env, "WRITES">) {
    this.#state = state;
    this.#writes = env.WRITES;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === "GET") {
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        return this.#connect(request);
      }
      const stored = await this.#state.storage.get("payload");
      return stored === undefined
        ? new Response("not found", { status: 404, headers: ANY_ORIGIN })
        : new Response(stored, {
            headers: { "content-type": "application/pkarr.org/relays#payload", ...ANY_ORIGIN },
          });
    }
    await this.#store(new Uint8Array(await request.arrayBuffer()));
    return new Response(null, { status: 204 });
  }

  async #connect(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const role = url.searchParams.get("role");
    if (role !== "watch" && role !== "publish") return new Response(null, { status: 400 });
    if (role === "publish" && request.headers.has("origin"))
      return new Response(null, { status: 403 });
    const peers = this.#state.getWebSockets(role);
    if (role === "watch" && peers.length >= 512) return new Response(null, { status: 429 });
    if (role === "publish" && peers.length >= 16) {
      const lastWrite = (socket: Socket) => {
        const writer = socket.deserializeAttachment();
        return writer && "name" in writer ? (writer.lastWrite ?? 0) : 0;
      };
      const oldest = peers.reduce((a, b) => (lastWrite(a) <= lastWrite(b) ? a : b));
      oldest.close(1008, "publisher limit");
    }
    const pair = new WebSocketPair();
    const server = pair[1];
    this.#state.acceptWebSocket(server, [role]);
    if (role === "watch") {
      const stored = await this.#state.storage.get("payload");
      server.send(stored ?? "missing");
      if (!stored) server.serializeAttachment({ missingSince: Date.now() });
      console.info({ pkarrEvent: stored ? "watch_found" : "watch_missing" });
    } else {
      server.serializeAttachment({
        name: url.pathname.slice("/pkarr/".length),
        client: request.headers.get("cf-connecting-ip") ?? "",
      });
    }
    const init = { status: 101, webSocket: pair[0] };
    return new Response(null, init);
  }

  async webSocketMessage(socket: Socket, message: ArrayBuffer | string): Promise<void> {
    const writer = socket.deserializeAttachment();
    if (!writer || !("name" in writer)) {
      socket.close(1008, "invalid publish");
      return;
    }
    const reject = (reason: string) => {
      console.info({ pkarrEvent: "publish_rejected" });
      socket.close(1008, reason);
    };
    if (
      typeof message === "string" ||
      message.byteLength < HEADER_BYTES ||
      message.byteLength > MAX_PAYLOAD_BYTES
    )
      return reject("invalid publish");
    if (!(await this.#writes.limit({ key: writer.client })).success) return reject("rate limited");
    const key = publicKeyOf(writer.name);
    const payload = new Uint8Array(message);
    if (!key || !(await signedBy(key, payload))) return reject("invalid signature");
    const result = await this.#store(payload);
    console.info({ pkarrEvent: `publish_${result}` });
    if (socket.readyState === WebSocket.OPEN) {
      if (result !== "stale") socket.serializeAttachment({ ...writer, lastWrite: Date.now() });
      socket.send(result === "duplicate" ? "stored" : result);
    }
  }

  webSocketClose(socket: Socket): void {
    socket.close(1000);
  }

  #notify(message: Bytes | string): void {
    for (const socket of this.#state.getWebSockets("watch")) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(message);
        const watch = socket.deserializeAttachment();
        if (message === "missing") {
          socket.serializeAttachment({ missingSince: Date.now() });
        } else if (watch && "missingSince" in watch) {
          socket.serializeAttachment(null);
          console.info({
            pkarrEvent: "watch_resolved",
            pkarrWaitMs: Date.now() - watch.missingSince,
          });
        }
      } catch {
        socket.close(1011, "delivery failed");
      }
    }
  }

  async #store(payload: Bytes): Promise<"stored" | "duplicate" | "stale"> {
    const stored = await this.#state.storage.get("payload");
    if (stored && timestampOf(payload) <= timestampOf(stored)) {
      return stored.length === payload.length && stored.every((byte, i) => byte === payload[i])
        ? "duplicate"
        : "stale";
    }
    await Promise.all([
      this.#state.storage.put("payload", payload),
      this.#state.storage.setAlarm(Date.now() + RECORD_TTL_MS),
    ]);
    this.#notify(payload);
    return "stored";
  }

  async alarm(): Promise<void> {
    await this.#state.storage.deleteAll();
    this.#notify("missing");
  }
}
