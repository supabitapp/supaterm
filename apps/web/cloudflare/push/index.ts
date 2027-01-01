import {
  type ActivityCard,
  applyBind,
  applyLive,
  cardPayload,
  expireMembers,
  settleCard,
  startSweep,
} from "./card";
import {
  base64url,
  providerFor,
  prepareDelivery,
  deliveryStatus,
  digest,
  type Device,
  type ProviderEnv,
  type Result,
} from "./providers";

export { PushProviderTokens } from "./providers";

function sameCard(a: Registration, b: Registration) {
  return (
    a.generation === b.generation &&
    a.card?.channel === b.card?.channel &&
    a.card?.token === b.card?.token
  );
}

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
const maxSilentAge = 86400;
const clockSkew = 30;
const challengeLifetime = 300;
const challengeRetry = 60;
const registrationLifetime = 90 * 86400;
const completionWindowMs = 2000;
const maxCompletions = 5;

type Envelope = { eventId: string; ciphertext: string; expiresAt: number };
type LiveTarget = { channel: string };
const compactCiphertextLength = 678;

type SendOperation = { type: "send"; silent: boolean } & Envelope;
type CompletionOperation = { type: "completion" } & Envelope;
type LiveOperation = {
  type: "live";
  channel: string;
  phase: "update" | "end";
  urgent: boolean;
  attention: boolean;
} & Envelope;
type DeliveryOperation = SendOperation | CompletionOperation | LiveOperation;

type Operation =
  | { type: "register"; device: Device }
  | { type: "confirm"; challenge: string }
  | { type: "grant"; grant: string; alerts: boolean }
  | { type: "revoke"; grant: string }
  | { type: "remove" }
  | { type: "activity"; grant: string; target: LiveTarget | null }
  | { type: "bindCard"; grant: string; channel: string; token: string; arm: boolean }
  | DeliveryOperation;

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
      if (path === "/v1/activity")
        return token === undefined ? { type: "activity", grant, target: { channel } } : undefined;
      if (typeof token !== "string" || !/^[a-fA-F0-9]{64,512}$/.test(token)) return;
      const { arm = false } = body;
      if (typeof arm === "boolean") return { type: "bindCard", grant, channel, token, arm };
      return;
    }
    case "/v1/remove":
      return { type: "remove" };
    case "/v1/live":
    case "/v1/clear":
    case "/v1/completion":
    case "/v1/send":
      if (
        isId(eventId) &&
        typeof ciphertext === "string" &&
        /^[A-Za-z0-9_-]{40,3500}$/.test(ciphertext) &&
        typeof expiresAt === "number" &&
        Number.isSafeInteger(expiresAt)
      ) {
        if (path === "/v1/completion")
          return ciphertext.length === compactCiphertextLength
            ? { type: "completion", eventId, ciphertext, expiresAt }
            : undefined;
        if (path !== "/v1/live")
          return { type: "send", silent: path === "/v1/clear", eventId, ciphertext, expiresAt };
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

export function clientKey(ip: string) {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":");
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
      const key = clientKey(request.headers.get("cf-connecting-ip") ?? "");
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
        operation.type === "send" || operation.type === "completion" || operation.type === "live"
          ? "send"
          : "manage",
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

const isCard = (target: ActivityCard | LiveTarget): target is ActivityCard => "members" in target;

function liveTarget(registration: Registration, sender: string) {
  const { card } = registration;
  return card?.members[sender] ? card : registration.activities?.[sender];
}

interface Attempt<Op extends DeliveryOperation = DeliveryOperation> {
  sender: string;
  key: string;
  op: Op;
  priority: boolean;
  deadline: number;
  rememberUntil: number;
}
type Attempts<Op extends DeliveryOperation> = Map<string, Attempt<Op>>;
type Responses = Map<string, Response>;
interface Batch<Op extends DeliveryOperation> {
  active: Registration;
  attempts: Attempts<Op>;
  result: Promise<Responses>;
}

function replaced(active: Registration, next: Registration, { sender, op }: Attempt) {
  if (op.type !== "live") return false;
  return (
    liveTarget(next, sender)?.channel !== op.channel || next.card?.token !== active.card?.token
  );
}

async function join<Op extends DeliveryOperation>(batch: Batch<Op>, attempt: Attempt<Op>) {
  if (!batch.attempts.has(attempt.key)) batch.attempts.set(attempt.key, attempt);
  return (await batch.result).get(attempt.key)?.clone() ?? status(503);
}

type Delivery = { key: string; expiresAt: number; state: "inflight" | "accepted" };
type Bucket = "history" | "liveHistory";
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

function windowed(stored: History | undefined, now: number): History {
  const history = stored ?? { events: [], window: now, attempts: {} };
  history.events = history.events.filter((event) => event.expiresAt > now);
  if (now >= history.window + 60) {
    history.window = now;
    history.attempts = {};
    history.priority = 0;
  }
  return history;
}

function refusal(history: History, sender: string, key: string, priority: boolean, now: number) {
  const prior = history.events.find((event) => event.key === key);
  if (prior) return status(prior.state === "accepted" ? 204 : 409);
  const attempts = history.attempts[sender] ?? 0;
  const total =
    Object.values(history.attempts).reduce((sum, count) => sum + count, 0) -
    (history.priority ?? 0);
  if (attempts >= 20 || (!priority && total >= 30))
    return new Response(null, {
      status: 429,
      headers: { "retry-after": String(history.window + 60 - now) },
    });
}

export class PushInstallation {
  private readonly storage: PhoneStorage;
  private completions: (Batch<CompletionOperation> & { close: () => void }) | undefined;
  private cardUpdates: Batch<LiveOperation> | undefined;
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
    else if (active.card) await this.sweepCard(active);
    for (const bucket of ["history", "liveHistory"] as const) {
      const history = kv.get(bucket);
      if (!history) continue;
      history.events = history.events.filter((event) => event.expiresAt > nowSeconds());
      if (history.events.length || history.window + 60 > nowSeconds()) kv.put(bucket, history);
      else kv.delete(bucket);
    }
    await this.scheduleCleanup();
  }

  private async sweepCard(active: Registration) {
    const now = nowSeconds();
    const swept = expireMembers(active.card!, now);
    if (!swept.due || !cardPayload(swept.card, now)) {
      const { sweep: _done, ...card } = swept.card;
      active.card = swept.due ? card : swept.card;
      this.storage.kv.put("registration", active);
      return;
    }
    active.card = startSweep(swept.card, now);
    this.storage.kv.put("registration", active);
    this.settle(active, await this.pushCard(active));
  }

  private settle(active: Registration, result: Awaited<ReturnType<PushInstallation["pushCard"]>>) {
    const latest = this.live("registration");
    if (result === null || !latest?.card || !sameCard(latest, active)) return;
    const card = settleCard(latest.card, result, nowSeconds());
    if (card) latest.card = card;
    else delete latest.card;
    this.storage.kv.put("registration", latest);
  }

  private async paced() {
    let current = this.live("registration");
    while (current?.card?.lastSent && current.card.lastSent >= nowSeconds()) {
      const delay = (current.card.lastSent + 1) * 1000 - Date.now();
      await new Promise((resolve) => setTimeout(resolve, delay));
      current = this.live("registration");
    }
    return current;
  }

  private async pushCard(active: Registration) {
    const push = await prepareDelivery(this.env, { platform: "ios", token: active.card!.token });
    if (!push) return "retry";
    const deadline = nowSeconds() + maxDeliveryAge;
    const current = await this.paced();
    if (!current?.card || !sameCard(current, active)) return null;
    const message = cardPayload(current.card, nowSeconds());
    if (!message) return null;
    current.card.lastSent = nowSeconds();
    this.storage.kv.put("registration", current);
    return push(message, deadline, { urgent: message.phase === "end" });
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
      case "completion":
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
        const prior: ActivityCard =
          active.card?.channel === op.channel
            ? active.card
            : { channel: op.channel, token: op.token, members: {} };
        const card = applyBind({ ...prior, token: op.token }, op.grant, op.arm, nowSeconds());
        active.card = card;
        delete active.activities?.[op.grant];
        kv.put("registration", active);
        await this.scheduleCleanup();
        if (prior.token !== op.token && cardPayload(card, nowSeconds())?.phase === "update")
          this.settle(active, await this.pushCard(active));
        return status(204);
      }
      case "activity":
        if (!active.grants.includes(op.grant)) return status(403);
        if (!op.target) delete active.activities?.[op.grant];
        else {
          if (active.device.platform === "ios") return status(400);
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

  private claim(sender: string, key: string, expiresAt: number, bucket: Bucket, priority: boolean) {
    const { kv } = this.storage;
    const now = nowSeconds();
    if (expiresAt <= now) return status(400);
    const history = windowed(kv.get(bucket), now);
    const refused = refusal(history, sender, key, priority, now);
    if (refused) return refused;
    history.attempts[sender] = (history.attempts[sender] ?? 0) + 1;
    if (priority) history.priority = (history.priority ?? 0) + 1;
    const lease = Math.min(now + 30, expiresAt);
    history.events.push({ key, expiresAt: lease, state: "inflight" });
    kv.put(bucket, history);
    return lease;
  }

  private async send(sender: string, op: DeliveryOperation) {
    // A read can race the two-second hold. Keep this host's clear behind its pending alert.
    const pending = this.completions;
    if (
      op.type === "send" &&
      op.silent &&
      pending &&
      [...pending.attempts.values()].some((attempt) => attempt.sender === sender)
    )
      await pending.result;
    const active = this.live("registration");
    if (!active?.grants.includes(sender)) return status(403);
    if (op.type !== "live" && active.muted?.includes(sender)) return status(204);
    const now = nowSeconds();
    const silent = op.type === "send" && op.silent;
    const maxAge = silent ? maxSilentAge : maxDeliveryAge;
    if (op.expiresAt <= now || op.expiresAt > now + maxAge + clockSkew) return status(400);
    const target = op.type === "live" ? liveTarget(active, sender) : undefined;
    if (op.type === "live" && target?.channel !== op.channel) return status(410);
    const grouped = target !== undefined && isCard(target);
    if (grouped && op.ciphertext.length !== compactCiphertextLength) return status(400);
    const bucket = op.type === "live" ? "liveHistory" : "history";
    const key = sender + ":" + op.eventId;
    const priority = op.type === "live" && (op.phase === "end" || op.urgent);
    const refused = refusal(windowed(this.storage.kv.get(bucket), now), sender, key, priority, now);
    if (refused) return refused;
    const attempt = {
      sender,
      key,
      priority,
      deadline: Math.min(op.expiresAt, now + maxAge),
      rememberUntil: Math.min(op.expiresAt, now + maxDeliveryAge + clockSkew),
    };
    if (op.type === "completion") return this.joinCompletions(active, { ...attempt, op });
    if (op.type === "live" && grouped) return this.joinCard(active, { ...attempt, op });
    const push = await prepareDelivery(this.env, active.device);
    if (!push) return status(503);
    const { eventId, ciphertext } = op;
    const message =
      op.type === "live"
        ? { eventId, ciphertext, phase: op.phase, channel: op.channel }
        : { eventId, ciphertext };
    const responses = await this.deliver(active, bucket, [{ ...attempt, op }], () =>
      push(message, attempt.deadline, { silent }),
    );
    return responses.get(key)!;
  }

  private joinCompletions(active: Registration, attempt: Attempt<CompletionOperation>) {
    let batch = this.completions;
    if (batch?.active.generation !== active.generation) {
      const attempts: Attempts<CompletionOperation> = new Map();
      const closed = Promise.withResolvers<void>();
      const close = () => {
        clearTimeout(timer);
        if (this.completions?.attempts === attempts) this.completions = undefined;
        closed.resolve();
      };
      const timer = setTimeout(close, completionWindowMs);
      const result = this.runCompletions(active, attempts, closed.promise);
      batch = this.completions = { active, attempts, close, result };
    }
    const response = join(batch, attempt);
    if (batch.attempts.size >= maxCompletions) batch.close();
    return response;
  }

  private async runCompletions(
    active: Registration,
    attempts: Attempts<CompletionOperation>,
    closed: Promise<void>,
  ) {
    const [push] = await Promise.all([prepareDelivery(this.env, active.device), closed]);
    if (!push) return new Map<string, Response>();
    const muted = new Set(this.live("registration")?.muted);
    const pending = [...attempts.values()];
    const responses = await this.deliver(
      active,
      "history",
      pending.filter(({ sender }) => !muted.has(sender)),
      async (claimed) => {
        const [first, ...more] = claimed.map(({ op: { eventId, ciphertext } }) => ({
          eventId,
          ciphertext,
        }));
        // A retry can arrive in a different order after the provider response is lost.
        const collapseId =
          more.length && active.device.platform === "ios"
            ? await digest(
                claimed
                  .map(({ key }) => key)
                  .sort()
                  .join(","),
              )
            : first!.eventId;
        return push(
          { ...first!, ...(more.length ? { moreCompletions: JSON.stringify(more) } : {}) },
          // Phones discard expired entries individually. A retry must not shorten a fresh alert.
          Math.max(...claimed.map(({ deadline }) => deadline)),
          { collapseId },
        );
      },
    );
    for (const { key, sender } of pending) if (muted.has(sender)) responses.set(key, status(204));
    return responses;
  }

  private joinCard(active: Registration, attempt: Attempt<LiveOperation>) {
    let batch = this.cardUpdates;
    if (!batch || !sameCard(batch.active, active)) {
      const attempts: Attempts<LiveOperation> = new Map();
      batch = this.cardUpdates = { active, attempts, result: this.runCard(active, attempts) };
    }
    return join(batch, attempt);
  }

  private async runCard(active: Registration, attempts: Attempts<LiveOperation>) {
    let push: Awaited<ReturnType<typeof prepareDelivery>>;
    try {
      push = await prepareDelivery(this.env, { platform: "ios", token: active.card!.token });
      if (push) await this.paced();
    } finally {
      if (this.cardUpdates?.attempts === attempts) this.cardUpdates = undefined;
    }
    if (!push) return new Map<string, Response>();
    const send = push;
    return this.deliver(active, "liveHistory", [...attempts.values()], async (claimed) => {
      const current = this.live("registration")!;
      const now = nowSeconds();
      const card = claimed.reduce(
        (next, { sender, op }) => applyLive(next, sender, op, now),
        current.card!,
      );
      const message = cardPayload(card, now);
      current.card = message ? { ...card, lastSent: now } : card;
      this.storage.kv.put("registration", current);
      if (!message) return "accepted";
      return send(message, Math.max(...claimed.map(({ deadline }) => deadline)), {
        urgent: claimed.some(({ op }) => op.phase === "update" && op.urgent),
      });
    });
  }

  private async deliver<Op extends DeliveryOperation>(
    active: Registration,
    bucket: Bucket,
    attempts: Attempt<Op>[],
    push: (claimed: Attempt<Op>[]) => Promise<Result>,
  ) {
    const { kv } = this.storage;
    const responses: Responses = new Map();
    const refused = (registration: Registration | undefined, attempt: Attempt<Op>) => {
      if (registration?.generation !== active.generation) return 403;
      if (!registration.grants.includes(attempt.sender)) return 403;
      return replaced(active, registration, attempt) ? 409 : undefined;
    };
    const current = this.live("registration");
    const claimed = attempts.flatMap((attempt) => {
      const code = refused(current, attempt);
      const lease = code
        ? status(code)
        : this.claim(attempt.sender, attempt.key, attempt.deadline, bucket, attempt.priority);
      if (!(lease instanceof Response)) return [{ ...attempt, lease }];
      responses.set(attempt.key, lease);
      return [];
    });
    if (!claimed.length) return responses;
    const [result] = await Promise.all([push(claimed), this.scheduleCleanup()]);
    const latest = this.live("registration");
    for (const attempt of claimed)
      responses.set(attempt.key, status(refused(latest, attempt) ?? deliveryStatus[result]));
    if (latest?.generation !== active.generation) return responses;
    const grouped = bucket === "liveHistory" && active.card !== undefined;
    if (result === "unregistered" && !grouped) {
      this.retire();
      await this.scheduleCleanup();
      return responses;
    }
    const history = kv.get(bucket);
    if (history) {
      for (const attempt of claimed) {
        const event = history.events.find(
          ({ key, expiresAt }) => key === attempt.key && expiresAt === attempt.lease,
        );
        if (!event) continue;
        if (result === "accepted" && !replaced(active, latest, attempt)) {
          event.state = "accepted";
          event.expiresAt = attempt.rememberUntil;
        } else history.events = history.events.filter((entry) => entry !== event);
      }
      kv.put(bucket, history);
    }
    const ended = claimed.some(({ op }) => op.type === "live" && op.phase === "end");
    if (grouped && (result === "unregistered" || ended)) {
      this.settle(active, result);
      await this.scheduleCleanup();
    }
    return responses;
  }
}
