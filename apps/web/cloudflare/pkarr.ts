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
  readonly #storage: RecordStorage;

  constructor(state: { readonly storage: RecordStorage }) {
    this.#storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === "GET") {
      const stored = await this.#storage.get("payload");
      return stored === undefined
        ? new Response("not found", { status: 404, headers: ANY_ORIGIN })
        : new Response(stored, {
            headers: { "content-type": "application/pkarr.org/relays#payload", ...ANY_ORIGIN },
          });
    }
    // Reading the body lets other requests in, so it comes before the read-compare-write.
    const payload = new Uint8Array(await request.arrayBuffer());
    const stored = await this.#storage.get("payload");
    // iroh's client treats anything but success as a failed publish, so an
    // older record is dropped quietly, as iroh-dns-server does.
    if (stored === undefined || timestampOf(payload) > timestampOf(stored)) {
      await Promise.all([
        this.#storage.put("payload", payload),
        this.#storage.setAlarm(Date.now() + RECORD_TTL_MS),
      ]);
    }
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    await this.#storage.deleteAll();
  }
}
