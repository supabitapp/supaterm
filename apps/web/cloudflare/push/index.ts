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
  | {
      phase: "live";
      until: number;
      update: ActivityUpdate;
      armedUntil?: number;
      staleAt?: number;
      attention?: boolean;
    }
  | { phase: "ended" };
interface ActivityCard {
  channel: string;
  token: string;
  members: Record<string, Member>;
  lastSent?: number;
  sweep?: { attempts: number; at: number };
}

const groupedCiphertextLength = 678;
const maxCardUpdates = 5;
const armedLifetime = 120;
const liveLifetime = 600;
const attentionLifetime = 86_400;
const sweepRetry = 30;
const sweepAttempts = 3;

type Operation =
  | { type: "register"; device: Device }
  | { type: "confirm"; challenge: string }
  | { type: "grant"; grant: string; alerts: boolean }
  | { type: "revoke"; grant: string }
  | { type: "remove" }
  | { type: "activity"; grant: string; target: LiveTarget | null }
  | { type: "bindCard"; grant: string; channel: string; token: string; arm: boolean }
  | ({ type: "send" } & Envelope)
  | ({
      type: "live";
      channel: string;
      phase: "update" | "end";
      urgent: boolean;
      attention: boolean;
    } & Envelope);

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
    case "/v1/grant": {
      const { alerts = true } = body;
      if (isId(grant) && typeof alerts === "boolean") return { type: "grant", grant, alerts };
      return;
    }
    case "/v1/revoke":
      if (isId(grant)) return { type: "revoke", grant };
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
      if (path === "/v1/activity") return { type: "activity", grant, target: { channel, token } };
      const { arm = false } = body;
      if (typeof arm === "boolean") return { type: "bindCard", grant, channel, token, arm };
      return;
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
        const { channel, phase, urgent = false, attention = false } = body;
        if (typeof urgent !== "boolean" || typeof attention !== "boolean") return;
        if (isId(channel) && (phase === "update" || phase === "end"))
          return {
            type: "live",
            channel,
            phase,
            urgent,
            attention,
            eventId,
            ciphertext,
            expiresAt,
          };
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
  muted?: string[];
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
  const prior = card.members[sender];
  if (op.phase === "end" && prior?.phase === "pending") return card;
  const armedUntil =
    prior?.phase === "live"
      ? prior.armedUntil
      : prior?.phase === "pending"
        ? prior.until
        : undefined;
  const armed = armedUntil !== undefined && armedUntil > now;
  const member: Member =
    op.phase === "end"
      ? armed
        ? { phase: "pending", until: armedUntil }
        : { phase: "ended" }
      : {
          phase: "live",
          until: now + (op.attention ? attentionLifetime : liveLifetime),
          staleAt: now + liveLifetime,
          update: { eventId: op.eventId, ciphertext: op.ciphertext },
          ...(op.attention ? { attention: true } : {}),
          ...(armed ? { armedUntil } : {}),
        };
  return { ...card, members: { ...card.members, [sender]: member } };
}

function cardPayload(card: ActivityCard, now: number) {
  const members = Object.values(card.members).filter(
    (member) => member.phase !== "ended" && member.until > now,
  );
  const freshness = (member: Extract<Member, { phase: "live" }>) => member.staleAt ?? member.until;
  const updates = members
    .flatMap((member) => (member.phase === "live" ? [member] : []))
    .sort(
      (a, b) =>
        Number(b.attention ?? false) - Number(a.attention ?? false) || freshness(b) - freshness(a),
    );
  if (!updates.length && members.length) return null;
  const shown = updates.slice(0, maxCardUpdates);
  const fresh = shown.map(freshness).filter((at) => at > now);
  return {
    channel: card.channel,
    phase: updates.length ? ("update" as const) : ("end" as const),
    updates: shown.map((member) => member.update),
    more: updates.length > maxCardUpdates,
    staleAt: fresh.length ? Math.min(...fresh) : now,
  };
}

type Delivery = { key: string; expiresAt: number; state: "inflight" | "accepted" };
interface History {
  events: Delivery[];
  window: number;
  attempts: Record<string, number>;
  priority?: number;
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
    else if (active.card) await this.sweepCard(active, active.card);
    for (const bucket of ["history", "liveHistory"] as const) {
      const history = kv.get(bucket);
      if (!history) continue;
      history.events = history.events.filter((event) => event.expiresAt > nowSeconds());
      if (history.events.length || history.window + 60 > nowSeconds()) kv.put(bucket, history);
      else kv.delete(bucket);
    }
    await this.scheduleCleanup();
  }

  private async sweepCard(active: Registration, card: ActivityCard) {
    const now = nowSeconds();
    let removedLive = false;
    for (const [grant, member] of Object.entries(card.members)) {
      if (member.phase !== "ended" && member.until <= now) {
        card.members[grant] = { phase: "ended" };
        removedLive ||= member.phase === "live";
      }
    }
    const remaining = Object.values(card.members).some((member) => member.phase !== "ended");
    const due = card.sweep ? card.sweep.at <= now : removedLive || !remaining;
    const message = due ? cardPayload(card, now) : null;
    if (!message) {
      if (due) delete card.sweep;
      this.storage.kv.put("registration", active);
      return;
    }
    const attempts = (card.sweep?.attempts ?? 0) + 1;
    card.sweep = { attempts, at: now + sweepRetry };
    this.storage.kv.put("registration", active);
    const result = await this.pushCard(active, card);
    const latest = this.live("registration");
    const current = latest?.card;
    if (
      latest?.generation !== active.generation ||
      current?.channel !== card.channel ||
      current.token !== card.token
    )
      return;
    if (result === "retry" && attempts < sweepAttempts) return;
    delete current.sweep;
    const ended =
      result === "unregistered" ||
      (result === "accepted" &&
        Object.values(current.members).every((member) => member.phase === "ended"));
    if (ended) delete latest.card;
    this.storage.kv.put("registration", latest);
  }

  private async pushCard(active: Registration, card: ActivityCard) {
    const push = await prepareDelivery(this.env, { platform: "ios", token: card.token });
    if (!push) return "retry";
    const deadline = nowSeconds() + maxDeliveryAge;
    let current = this.live("registration");
    while (current?.card?.lastSent && current.card.lastSent >= nowSeconds()) {
      if (!(await this.waitForApnsSecond(current.card.lastSent, deadline))) return "retry";
      current = this.live("registration");
    }
    if (
      current?.generation !== active.generation ||
      current.card?.channel !== card.channel ||
      current.card.token !== card.token
    )
      return null;
    const message = cardPayload(current.card, nowSeconds());
    if (!message) return null;
    current.card.lastSent = nowSeconds();
    this.storage.kv.put("registration", current);
    return push(message, deadline, message.phase === "end");
  }

  private async scheduleCleanup() {
    const { kv } = this.storage;
    const histories = [kv.get("history"), kv.get("liveHistory")];
    const card = kv.get("registration")?.card;
    const deadline = Math.min(
      kv.get("pending")?.expiresAt ?? Infinity,
      kv.get("registration")?.expiresAt ?? Infinity,
      card?.sweep?.at ?? Infinity,
      ...Object.values(card?.members ?? {}).map((member) =>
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
        active.muted = (active.muted ?? []).filter((grant) => grant !== op.grant);
        if (!op.alerts) active.muted.push(op.grant);
        kv.put("registration", active);
        return Response.json({ alerts: op.alerts });
      case "bindCard": {
        if (!active.grants.includes(op.grant)) return status(403);
        if (active.device.platform !== "ios") return status(400);
        if (active.card?.channel !== op.channel) {
          active.card = { channel: op.channel, token: op.token, members: {} };
        }
        const card = active.card;
        const rotated = card.token !== op.token;
        card.token = op.token;
        const member = card.members[op.grant];
        const armedUntil = nowSeconds() + armedLifetime;
        if (!member || (op.arm && member.phase !== "live"))
          card.members[op.grant] = { phase: "pending", until: armedUntil };
        else if (op.arm && member.phase === "live") member.armedUntil = armedUntil;
        delete active.activities?.[op.grant];
        kv.put("registration", active);
        await this.scheduleCleanup();
        if (rotated && cardPayload(card, nowSeconds())?.phase === "update") {
          const result = await this.pushCard(active, card);
          const latest = this.live("registration");
          if (result === "unregistered" && latest?.card?.token === card.token) {
            delete latest.card;
            kv.put("registration", latest);
          }
        }
        return status(204);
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
        if (active.muted) active.muted = active.muted.filter((grant) => grant !== op.grant);
        break;
    }
    kv.put("registration", active);
    return status(204);
  }

  private claim(
    sender: string,
    key: string,
    expiresAt: number,
    bucket: "history" | "liveHistory",
    priority: boolean,
  ) {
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
      history.priority = 0;
    }
    const attempts = history.attempts[sender] ?? 0;
    const total =
      Object.values(history.attempts).reduce((sum, count) => sum + count, 0) -
      (history.priority ?? 0);
    if (attempts >= 20 || (!priority && total >= 30))
      return new Response(null, {
        status: 429,
        headers: { "retry-after": String(history.window + 60 - now) },
      });
    history.attempts[sender] = attempts + 1;
    if (priority) history.priority = (history.priority ?? 0) + 1;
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
    if (op.type === "send" && active.muted?.includes(sender)) return status(204);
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
    const priority = op.type === "live" && (op.phase === "end" || op.urgent);
    const lease = this.claim(sender, key, providerDeadline, bucket, priority);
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
      message
        ? push(message, providerDeadline, op.type === "live" && op.phase === "update" && op.urgent)
        : ("accepted" as const),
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
    } else if (
      message &&
      "updates" in message &&
      message.phase === "end" &&
      latest.card &&
      Object.values(latest.card.members).every((member) => member.phase === "ended")
    ) {
      if (result === "accepted") delete latest.card;
      else latest.card.sweep = { attempts: 0, at: nowSeconds() + sweepRetry };
      this.storage.kv.put("registration", latest);
      await this.scheduleCleanup();
    }
    return status(deliveryStatus[result]);
  }
}
