import {
  base64url,
  providerFor,
  prepareDelivery,
  deliveryStatus,
  digest,
  type Device,
  type ProviderEnv,
} from "./providers";

export { PushProviderTokens } from "./providers";

interface PhoneId {
  toString(): string;
}

interface Env extends ProviderEnv {
  PHONES: {
    idFromName(name: string): PhoneId;
    idFromString(id: string): PhoneId;
    get(id: PhoneId): { fetch(request: Request): Promise<Response> };
  };
  REQUESTS: Limiter;
  ENROLLMENTS: Limiter;
}

interface Limiter {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

const maxDeliveryAge = 300;
const clockSkew = 30;
const challengeLifetime = 300;
const challengeRetry = 60;
const registrationLifetime = 90 * 86400;

type Operation =
  | { type: "register"; device: Device }
  | { type: "confirm"; challenge: string }
  | { type: "grant" | "revoke"; grant: string }
  | { type: "remove" }
  | { type: "send"; eventId: string; ciphertext: string; expiresAt: number };

interface Command {
  installation: string;
  auth: string;
  operation: Operation;
}

function parseDevice(body: Record<string, unknown>): Device | undefined {
  const { platform, token } = body;
  if (typeof token !== "string") return;
  if (platform === "ios" && /^[a-fA-F0-9]{64,256}$/.test(token))
    return { platform, token: token.toLowerCase() };
  if (platform === "android" && /^[A-Za-z0-9_:-]{32,1024}$/.test(token)) return { platform, token };
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function scopedDigest(scope: "manage" | "send", secret: string) {
  return digest(scope + ":" + secret);
}

function parseOperation(path: string, body: Record<string, unknown>): Operation | undefined {
  const { grant, challenge, eventId, ciphertext, expiresAt } = body;
  switch (path) {
    case "/v1/register": {
      const device = parseDevice(body);
      if (device) return { type: "register", device };
      return;
    }
    case "/v1/confirm":
      if (isId(challenge)) return { type: "confirm", challenge };
      return;
    case "/v1/grant":
    case "/v1/revoke":
      if (isId(grant)) return { type: path === "/v1/grant" ? "grant" : "revoke", grant };
      return;
    case "/v1/remove":
      return { type: "remove" };
    case "/v1/send":
      if (
        isId(eventId) &&
        typeof ciphertext === "string" &&
        /^[A-Za-z0-9_-]{40,3500}$/.test(ciphertext) &&
        typeof expiresAt === "number" &&
        Number.isSafeInteger(expiresAt)
      )
        return { type: "send", eventId, ciphertext, expiresAt };
  }
}

function status(code: number) {
  return new Response(null, { status: code });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/health") return status(204);
    if (request.method !== "POST") return status(405);
    const bearer = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!bearer) return status(401);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 4096) return status(413);
    try {
      const key = request.headers.get("cf-connecting-ip") ?? "";
      if (!(await env.REQUESTS.limit({ key })).success) return status(429);
      const body: Record<string, unknown> | null = await request.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) return status(400);
      const operation = parseOperation(path, body);
      if (!operation) return status(400);
      let phoneId: PhoneId;
      if (operation.type === "register") {
        const { platform, token } = operation.device;
        if (!providerFor(env, platform)) return status(503);
        if (!(await env.ENROLLMENTS.limit({ key })).success) return status(429);
        phoneId = env.PHONES.idFromName(await digest(platform + ":" + token));
      } else {
        if (typeof body.installation !== "string" || !/^[a-f0-9]{64}$/.test(body.installation))
          return status(400);
        try {
          phoneId = env.PHONES.idFromString(body.installation);
        } catch {
          return status(403);
        }
      }
      const auth = await scopedDigest(operation.type === "send" ? "send" : "manage", bearer);
      const command: Command = { installation: phoneId.toString(), auth, operation };
      const phone = env.PHONES.get(phoneId);
      return await phone.fetch(
        new Request("https://internal/", { method: "POST", body: JSON.stringify(command) }),
      );
    } catch {
      return status(503);
    }
  },
};

interface Pending {
  device: Device;
  owner: string;
  proof: string;
  retryAt: number;
  expiresAt: number;
}
interface Registration {
  device: Device;
  owner: string;
  generation: string;
  grants: string[];
  expiresAt: number;
}
type Delivery = { key: string; expiresAt: number; state: "inflight" | "accepted" };
interface History {
  events: Delivery[];
  window: number;
  attempts: Record<string, number>;
}
interface Records {
  pending: Pending;
  registration: Registration;
  history: History;
}
interface PhoneStorage {
  kv: {
    get<K extends keyof Records>(key: K): Records[K] | undefined;
    put<K extends keyof Records>(key: K, value: Records[K]): void;
    delete(key: keyof Records): void;
  };
  setAlarm(time: number): Promise<void>;
  deleteAll(): Promise<void>;
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export class PushInstallation {
  private readonly storage: PhoneStorage;
  constructor(
    state: { storage: PhoneStorage },
    private readonly env: ProviderEnv,
  ) {
    this.storage = state.storage;
  }

  private live<K extends "pending" | "registration">(key: K) {
    const record = this.storage.kv.get(key);
    return record && record.expiresAt > nowSeconds() ? record : undefined;
  }

  private retire() {
    this.storage.kv.delete("registration");
    this.storage.kv.delete("history");
  }

  async alarm() {
    const { kv } = this.storage;
    if (!this.live("pending")) kv.delete("pending");
    if (!this.live("registration")) this.retire();
    const history = kv.get("history");
    if (history) {
      history.events = history.events.filter((event) => event.expiresAt > nowSeconds());
      if (history.events.length || history.window + 60 > nowSeconds()) kv.put("history", history);
      else kv.delete("history");
    }
    await this.scheduleCleanup();
  }

  private async scheduleCleanup() {
    const { kv } = this.storage;
    const history = kv.get("history");
    const deadline = Math.min(
      kv.get("pending")?.expiresAt ?? Infinity,
      kv.get("registration")?.expiresAt ?? Infinity,
      ...(history?.events.map((event) => event.expiresAt) ?? []),
      history && history.window + 60 > nowSeconds() ? history.window + 60 : Infinity,
    );
    if (Number.isFinite(deadline)) await this.storage.setAlarm(deadline * 1000);
    else await this.storage.deleteAll();
  }

  async fetch(request: Request): Promise<Response> {
    const { auth, installation, operation: op }: Command = await request.json();
    switch (op.type) {
      case "register":
        return this.register(auth, installation, op.device);
      case "confirm":
        return this.confirm(auth, op.challenge);
      case "send":
        return this.send(auth, op);
      case "remove":
      case "grant":
      case "revoke":
        return this.manage(auth, op);
    }
  }

  private canChallenge(owner: string) {
    const pending = this.live("pending");
    return !pending || (pending.owner === owner && nowSeconds() >= pending.retryAt);
  }

  private async register(owner: string, installation: string, device: Device) {
    const { kv } = this.storage;
    const active = this.live("registration");
    if (active?.owner === owner) {
      kv.put("registration", { ...active, expiresAt: nowSeconds() + registrationLifetime });
      await this.scheduleCleanup();
      return Response.json({ installation });
    }
    if (!this.canChallenge(owner)) return status(429);
    const challenge = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const proof = await digest(challenge);
    const push = await prepareDelivery(this.env, device);
    if (!push) return status(503);
    if (!this.canChallenge(owner)) return status(429);
    if (this.live("registration")?.generation !== active?.generation) return status(409);
    const previous = this.live("pending");
    const expiresAt = previous?.expiresAt ?? nowSeconds() + challengeLifetime;
    const retryAt = previous ? expiresAt : nowSeconds() + challengeRetry;
    kv.put("pending", { device, owner, proof, expiresAt, retryAt });
    const [result] = await Promise.all([push({ challenge }, expiresAt), this.scheduleCleanup()]);
    if (result !== "accepted" && this.live("pending")?.proof === proof) {
      if (previous) kv.put("pending", previous);
      else kv.delete("pending");
      await this.scheduleCleanup();
    }
    return result === "accepted"
      ? Response.json({ installation }, { status: 202 })
      : status(deliveryStatus[result]);
  }

  private async confirm(owner: string, challenge: string) {
    const proof = await digest(challenge);
    const active = this.live("registration");
    if (active?.owner === owner && active.generation === proof) return status(204);
    const pending = this.live("pending");
    if (!pending || pending.owner !== owner || pending.proof !== proof) return status(403);
    const { kv } = this.storage;
    kv.delete("pending");
    kv.delete("history");
    kv.put("registration", {
      device: pending.device,
      owner,
      generation: proof,
      grants: [],
      expiresAt: nowSeconds() + registrationLifetime,
    });
    await this.scheduleCleanup();
    return status(204);
  }

  private async manage(
    owner: string,
    op: Extract<Operation, { type: "grant" | "revoke" | "remove" }>,
  ) {
    const active = this.live("registration");
    if (!active || active.owner !== owner) return status(403);
    const { kv } = this.storage;
    switch (op.type) {
      case "remove":
        await this.storage.deleteAll();
        return status(204);
      case "grant":
        if (!active.grants.includes(op.grant)) {
          if (active.grants.length >= 32) return status(409);
          active.grants.push(op.grant);
        }
        break;
      case "revoke":
        active.grants = active.grants.filter((grant) => grant !== op.grant);
        break;
    }
    kv.put("registration", active);
    return status(204);
  }

  private claim(sender: string, key: string, expiresAt: number) {
    const { kv } = this.storage;
    const now = nowSeconds();
    if (expiresAt <= now) return status(400);
    const history: History = kv.get("history") ?? { events: [], window: now, attempts: {} };
    history.events = history.events.filter((event) => event.expiresAt > now);
    const prior = history.events.find((event) => event.key === key);
    if (prior) return status(prior.state === "accepted" ? 204 : 409);
    if (now >= history.window + 60) {
      history.window = now;
      history.attempts = {};
    }
    const attempts = history.attempts[sender] ?? 0;
    const total = Object.values(history.attempts).reduce((sum, count) => sum + count, 0);
    if (attempts >= 20 || total >= 30) return status(429);
    history.attempts[sender] = attempts + 1;
    const lease = Math.min(now + 30, expiresAt);
    history.events.push({ key, expiresAt: lease, state: "inflight" });
    kv.put("history", history);
    return lease;
  }

  private async send(sender: string, op: Extract<Operation, { type: "send" }>) {
    const active = this.live("registration");
    if (!active?.grants.includes(sender)) return status(403);
    const now = nowSeconds();
    if (op.expiresAt <= now || op.expiresAt > now + maxDeliveryAge + clockSkew) return status(400);
    const providerDeadline = Math.min(op.expiresAt, now + maxDeliveryAge);
    const push = await prepareDelivery(this.env, active.device);
    if (!push) return status(503);
    const current = this.live("registration");
    if (current?.generation !== active.generation || !current.grants.includes(sender))
      return status(403);
    const key = sender + ":" + op.eventId;
    const lease = this.claim(sender, key, providerDeadline);
    if (lease instanceof Response) return lease;
    const [result] = await Promise.all([
      push({ eventId: op.eventId, ciphertext: op.ciphertext }, providerDeadline),
      this.scheduleCleanup(),
    ]);
    const latest = this.live("registration");
    if (latest?.generation !== active.generation) return status(403);
    if (result === "unregistered") {
      this.retire();
      await this.scheduleCleanup();
    } else {
      const { kv } = this.storage;
      const history = kv.get("history");
      const event = history?.events.find((entry) => entry.key === key && entry.expiresAt === lease);
      if (history && event) {
        if (result === "accepted") {
          event.state = "accepted";
          event.expiresAt = op.expiresAt;
        } else history.events = history.events.filter((entry) => entry !== event);
        kv.put("history", history);
      }
    }
    return status(latest.grants.includes(sender) ? deliveryStatus[result] : 403);
  }
}
