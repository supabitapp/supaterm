import {
  base64url,
  providerFor,
  prepareDelivery,
  deliveryStatus,
  digest,
  type ActivityUpdate,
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

type Envelope = { eventId: string; ciphertext: string; expiresAt: number };
type LiveTarget = { channel: string; token?: string };
type Member =
  | { phase: "pending"; until: number }
  | { phase: "live"; until: number; update: ActivityUpdate }
  | { phase: "ended" };
interface ActivityCard {
  channel: string;
  token: string;
  members: Record<string, Member>;
  lastSent?: number;
}

const groupedCiphertextLength = 678;
const maxCardUpdates = 5;

type Operation =
  | { type: "register"; device: Device }
  | { type: "confirm"; challenge: string }
  | { type: "grant" | "revoke"; grant: string }
  | { type: "remove" }
  | { type: "activity"; grant: string; target: LiveTarget | null }
  | { type: "bindCard"; grant: string; channel: string; token: string }
  | ({ type: "send" } & Envelope)
  | ({ type: "live"; channel: string; phase: "update" | "end"; urgent: boolean } & Envelope);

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
    case "/v1/activity-group":
    case "/v1/activity": {
      if (!isId(grant)) return;
      const { channel, token } = body;
      if (channel === null) return { type: "activity", grant, target: null };
      if (!isId(channel)) return;
      if (token === undefined && path === "/v1/activity")
        return { type: "activity", grant, target: { channel } };
      if (typeof token !== "string" || !/^[a-fA-F0-9]{64,512}$/.test(token)) return;
      return path === "/v1/activity-group"
        ? { type: "bindCard", grant, channel, token }
        : { type: "activity", grant, target: { channel, token } };
    }
    case "/v1/remove":
      return { type: "remove" };
    case "/v1/live":
    case "/v1/send":
      if (
        isId(eventId) &&
        typeof ciphertext === "string" &&
        /^[A-Za-z0-9_-]{40,3500}$/.test(ciphertext) &&
        typeof expiresAt === "number" &&
        Number.isSafeInteger(expiresAt)
      ) {
        if (path === "/v1/send") return { type: "send", eventId, ciphertext, expiresAt };
        const { channel, phase, urgent = false } = body;
        if (typeof urgent !== "boolean") return;
        if (isId(channel) && (phase === "update" || phase === "end"))
          return { type: "live", channel, phase, urgent, eventId, ciphertext, expiresAt };
      }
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
      const auth = await scopedDigest(
        operation.type === "send" || operation.type === "live" ? "send" : "manage",
        bearer,
      );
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
  activities?: Record<string, LiveTarget>;
  card?: ActivityCard;
  expiresAt: number;
}

function liveTarget(registration: Registration, sender: string) {
  const { card } = registration;
  return card?.members[sender] ? card : registration.activities?.[sender];
}

function updateCard(
  card: ActivityCard,
  sender: string,
  op: Extract<Operation, { type: "live" }>,
  now: number,
) {
  const member: Member =
    op.phase === "end"
      ? { phase: "ended" }
      : {
          phase: "live",
          until: now + 600,
          update: { eventId: op.eventId, ciphertext: op.ciphertext },
        };
  return { ...card, members: { ...card.members, [sender]: member } };
}

function cardPayload(card: ActivityCard, now: number) {
  const members = Object.values(card.members).filter(
    (member) => member.phase !== "ended" && member.until > now,
  );
  const updates = members
    .flatMap((member) => (member.phase === "live" ? [member] : []))
    .sort((a, b) => b.until - a.until);
  if (!updates.length && members.length) return null;
  return {
    channel: card.channel,
    phase: updates.length ? ("update" as const) : ("end" as const),
    updates: updates.slice(0, maxCardUpdates).map((member) => member.update),
    more: updates.length > maxCardUpdates,
  };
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
  liveHistory: History;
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
    this.storage.kv.delete("liveHistory");
  }

  async alarm() {
    const { kv } = this.storage;
    if (!this.live("pending")) kv.delete("pending");
    const active = this.live("registration");
    if (!active) this.retire();
    else if (active.card) {
      for (const [grant, member] of Object.entries(active.card.members)) {
        if (member.phase !== "ended" && member.until <= nowSeconds()) {
          active.card.members[grant] = { phase: "ended" };
        }
      }
      kv.put("registration", active);
    }
    for (const bucket of ["history", "liveHistory"] as const) {
      const history = kv.get(bucket);
      if (!history) continue;
      history.events = history.events.filter((event) => event.expiresAt > nowSeconds());
      if (history.events.length || history.window + 60 > nowSeconds()) kv.put(bucket, history);
      else kv.delete(bucket);
    }
    await this.scheduleCleanup();
  }

  private async scheduleCleanup() {
    const { kv } = this.storage;
    const histories = [kv.get("history"), kv.get("liveHistory")];
    const deadline = Math.min(
      kv.get("pending")?.expiresAt ?? Infinity,
      kv.get("registration")?.expiresAt ?? Infinity,
      ...Object.values(kv.get("registration")?.card?.members ?? {}).map((member) =>
        member.phase === "ended" ? Infinity : member.until,
      ),
      ...histories.flatMap((history) =>
        history
          ? [
              ...history.events.map((event) => event.expiresAt),
              history.window + 60 > nowSeconds() ? history.window + 60 : Infinity,
            ]
          : [],
      ),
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
      case "live":
      case "send":
        return this.send(auth, op);
      case "activity":
      case "bindCard":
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
    kv.delete("liveHistory");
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
    op: Extract<Operation, { type: "grant" | "revoke" | "remove" | "activity" | "bindCard" }>,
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
      case "bindCard": {
        if (!active.grants.includes(op.grant)) return status(403);
        if (active.device.platform !== "ios") return status(400);
        if (active.card?.channel !== op.channel) {
          active.card = { channel: op.channel, token: op.token, members: {} };
        }
        const card = active.card;
        card.token = op.token;
        card.members[op.grant] ??= { phase: "pending", until: nowSeconds() + 90 };
        delete active.activities?.[op.grant];
        break;
      }
      case "activity":
        if (!active.grants.includes(op.grant)) return status(403);
        if (!op.target) delete active.activities?.[op.grant];
        else {
          if ((active.device.platform === "ios") !== Boolean(op.target.token)) return status(400);
          active.activities ??= {};
          active.activities[op.grant] = op.target;
        }
        delete active.card?.members[op.grant];
        break;
      case "revoke":
        delete active.activities?.[op.grant];
        delete active.card?.members[op.grant];
        active.grants = active.grants.filter((grant) => grant !== op.grant);
        break;
    }
    kv.put("registration", active);
    if (op.type === "bindCard") await this.scheduleCleanup();
    return status(204);
  }

  private claim(sender: string, key: string, expiresAt: number, bucket: "history" | "liveHistory") {
    const { kv } = this.storage;
    const now = nowSeconds();
    if (expiresAt <= now) return status(400);
    const history: History = kv.get(bucket) ?? { events: [], window: now, attempts: {} };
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
    kv.put(bucket, history);
    return lease;
  }

  private async waitForApnsSecond(lastSent: number, deadline: number) {
    if (lastSent + 1 >= deadline) return false;
    const delay = (lastSent + 1) * 1000 - Date.now();
    await new Promise((resolve) => setTimeout(resolve, delay));
    return true;
  }

  private async send(sender: string, op: Extract<Operation, { type: "send" | "live" }>) {
    const active = this.live("registration");
    if (!active?.grants.includes(sender)) return status(403);
    const now = nowSeconds();
    if (op.expiresAt <= now || op.expiresAt > now + maxDeliveryAge + clockSkew) return status(400);
    const providerDeadline = Math.min(op.expiresAt, now + maxDeliveryAge);
    const target = op.type === "live" ? liveTarget(active, sender) : undefined;
    if (op.type === "live" && target?.channel !== op.channel) return status(410);
    const grouped = target && "members" in target;
    if (grouped && op.ciphertext.length !== groupedCiphertextLength) return status(400);
    const push = await prepareDelivery(
      this.env,
      target?.token ? { platform: "ios", token: target.token } : active.device,
    );
    if (!push) return status(503);
    let current = this.live("registration");
    while (grouped && current?.card?.lastSent && current.card.lastSent >= nowSeconds()) {
      if (!(await this.waitForApnsSecond(current.card.lastSent, providerDeadline)))
        return status(409);
      current = this.live("registration");
    }
    if (current?.generation !== active.generation || !current.grants.includes(sender))
      return status(403);
    const replaced = (registration: Registration) => {
      const next = liveTarget(registration, sender);
      return (
        target &&
        (next?.channel !== target.channel ||
          next.token !== target.token ||
          "members" in next !== grouped)
      );
    };
    if (replaced(current)) return status(409);
    const bucket = target ? "liveHistory" : "history";
    const key = sender + ":" + op.eventId;
    const lease = this.claim(sender, key, providerDeadline, bucket);
    if (lease instanceof Response) return lease;
    const envelope = { eventId: op.eventId, ciphertext: op.ciphertext };
    const payload = () => {
      if (op.type === "send") return envelope;
      if (!grouped || !current.card) return { ...envelope, phase: op.phase, channel: op.channel };
      const now = nowSeconds();
      current.card = updateCard(current.card, sender, op, now);
      const message = cardPayload(current.card, now);
      if (message) current.card.lastSent = now;
      this.storage.kv.put("registration", current);
      return message;
    };
    const message = payload();
    const [result] = await Promise.all([
      message &&
        push(message, providerDeadline, op.type === "live" && op.phase === "update" && op.urgent),
      this.scheduleCleanup(),
    ]);
    const latest = this.live("registration");
    if (latest?.generation !== active.generation) return status(403);
    const changed = replaced(latest);
    if (result === "unregistered" && !target?.token) {
      this.retire();
      await this.scheduleCleanup();
    } else {
      const { kv } = this.storage;
      const history = kv.get(bucket);
      const event = history?.events.find((entry) => entry.key === key && entry.expiresAt === lease);
      if (history && event) {
        if (result === "accepted" && !changed) {
          event.state = "accepted";
          event.expiresAt = op.expiresAt;
        } else history.events = history.events.filter((entry) => entry !== event);
        kv.put(bucket, history);
      }
    }
    if (!latest.grants.includes(sender)) return status(403);
    if (changed) return status(409);
    if (result === "unregistered" && target?.token) {
      if (grouped) delete latest.card;
      else delete latest.activities?.[sender];
      this.storage.kv.put("registration", latest);
    }
    return status(result === null ? 409 : deliveryStatus[result]);
  }
}
