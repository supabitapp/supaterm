import { base64url, configured, deliver, digest, type Device, type ProviderEnv } from "./providers";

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
const registrationLifetime = 90 * 86400;

type Operation =
  | { type: "register"; device: Device; challenge: string; proof: string }
  | { type: "confirm"; proof: string }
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

async function parseCommand(
  request: Request,
  bearer: string,
  phones: Env["PHONES"],
): Promise<Command | undefined> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return;
  const path = new URL(request.url).pathname;
  const auth = await digest((path === "/v1/send" ? "send:" : "manage:") + bearer);
  if (path === "/v1/register") {
    const device = parseDevice(body);
    if (!device) return;
    const installation = phones
      .idFromName(await digest(device.platform + ":" + device.token))
      .toString();
    const challenge = base64url(crypto.getRandomValues(new Uint8Array(32)));
    return {
      installation,
      auth,
      operation: { type: "register", device, challenge, proof: await digest(challenge) },
    };
  }
  const { installation, grant, challenge, eventId, ciphertext, expiresAt } = body;
  if (typeof installation !== "string" || !/^[a-f0-9]{64}$/.test(installation)) return;
  switch (path) {
    case "/v1/confirm":
      if (isId(challenge))
        return {
          installation,
          auth,
          operation: { type: "confirm", proof: await digest(challenge) },
        };
      return;
    case "/v1/grant":
    case "/v1/revoke":
      if (isId(grant))
        return {
          installation,
          auth,
          operation: { type: path === "/v1/grant" ? "grant" : "revoke", grant },
        };
      return;
    case "/v1/remove":
      return { installation, auth, operation: { type: "remove" } };
    case "/v1/send":
      if (
        isId(eventId) &&
        typeof ciphertext === "string" &&
        /^[A-Za-z0-9_-]{40,3500}$/.test(ciphertext) &&
        Number.isSafeInteger(expiresAt)
      ) {
        return { installation, auth, operation: { type: "send", eventId, ciphertext, expiresAt } };
      }
  }
}

function status(code: number) {
  return new Response(null, { status: code });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/health") return status(204);
    if (request.method !== "POST") return status(405);
    const bearer = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!bearer) return status(401);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 4096) return status(413);
    try {
      const key = request.headers.get("cf-connecting-ip") ?? "";
      if (!(await env.REQUESTS.limit({ key })).success) return status(429);
      const command = await parseCommand(request, bearer, env.PHONES);
      if (!command) return status(400);
      if (command.operation.type === "register") {
        if (!configured(env, command.operation.device.platform)) return status(503);
        if (!(await env.ENROLLMENTS.limit({ key })).success) return status(429);
      }
      let phoneId: PhoneId;
      try {
        phoneId = env.PHONES.idFromString(command.installation);
      } catch {
        return status(403);
      }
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
  until: number;
}
interface Registration {
  device: Device;
  owner: string;
  generation: string;
  grants: string[];
  expiresAt: number;
  events: Array<{ key: string; until: number; accepted: boolean }>;
  window: number;
  attempts: number;
}
interface PhoneStorage {
  kv: {
    get(key: "pending"): Pending | undefined;
    get(key: "registration"): Registration | undefined;
    put(key: "pending", value: Pending): void;
    put(key: "registration", value: Registration): void;
    delete(key: string): void;
  };
  setAlarm(time: number): Promise<void>;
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

  async alarm() {
    const { kv } = this.storage;
    const now = nowSeconds();
    const pending = kv.get("pending");
    const active = kv.get("registration");
    if (pending && pending.until <= now) kv.delete("pending");
    if (active && active.expiresAt <= now) kv.delete("registration");
    await this.scheduleCleanup();
  }

  private async scheduleCleanup() {
    const { kv } = this.storage;
    const deadline = Math.min(
      kv.get("pending")?.until ?? Infinity,
      kv.get("registration")?.expiresAt ?? Infinity,
    );
    if (Number.isFinite(deadline)) await this.storage.setAlarm(deadline * 1000);
  }

  async fetch(request: Request): Promise<Response> {
    const { auth, installation, operation: op }: Command = await request.json();
    const { kv } = this.storage;
    const now = nowSeconds();
    const active = kv.get("registration");
    const pending = kv.get("pending");
    if (op.type === "register") {
      if (active?.owner === auth && active.expiresAt > now) {
        kv.put("registration", { ...active, expiresAt: now + registrationLifetime });
        await this.scheduleCleanup();
        return Response.json({ installation });
      }
      if (pending && pending.until > now) return status(429);
      const until = now + 300;
      kv.put("pending", { device: op.device, owner: auth, proof: op.proof, until });
      await this.scheduleCleanup();
      const result = await deliver(
        this.env,
        op.device,
        { challenge: op.challenge },
        until,
        () => kv.get("pending")?.proof === op.proof,
      );
      if (result !== "accepted") {
        if (kv.get("pending")?.proof === op.proof) kv.delete("pending");
        return status(result === "retry" ? 503 : 400);
      }
      return Response.json({ installation }, { status: 202 });
    }
    if (op.type === "confirm") {
      if (!pending || pending.owner !== auth || pending.proof !== op.proof || pending.until <= now)
        return status(403);
      kv.delete("pending");
      kv.put("registration", {
        device: pending.device,
        owner: auth,
        generation: pending.proof,
        grants: [],
        events: [],
        expiresAt: now + registrationLifetime,
        window: now,
        attempts: 0,
      });
      await this.scheduleCleanup();
      return status(204);
    }
    if (!active || active.expiresAt <= now) return status(403);
    if (op.type === "send") return this.send(active, auth, op, now);
    if (active.owner !== auth) return status(403);
    if (op.type === "remove") {
      kv.delete("registration");
      kv.delete("pending");
      return status(204);
    }
    if (op.type === "grant") {
      if (!active.grants.includes(op.grant)) {
        if (active.grants.length >= 32) return status(409);
        active.grants.push(op.grant);
      }
    } else {
      active.grants = active.grants.filter((grant) => grant !== op.grant);
    }
    kv.put("registration", active);
    return status(204);
  }

  private async send(
    active: Registration,
    auth: string,
    op: Extract<Operation, { type: "send" }>,
    now: number,
  ) {
    const { kv } = this.storage;
    if (!active.grants.includes(auth)) return status(403);
    if (op.expiresAt <= now || op.expiresAt > now + maxDeliveryAge) return status(400);
    active.events = active.events.filter((event) => event.until > now);
    const key = auth + ":" + op.eventId;
    const prior = active.events.find((event) => event.key === key);
    if (prior) return status(prior.accepted ? 204 : 409);
    if (now >= active.window + 60) {
      active.window = now;
      active.attempts = 0;
    }
    if (active.attempts >= 30) return status(429);
    active.attempts++;
    const lease = Math.min(now + 30, op.expiresAt);
    active.events.push({ key, until: lease, accepted: false });
    kv.put("registration", active);
    const result = await deliver(
      this.env,
      active.device,
      { eventId: op.eventId, ciphertext: op.ciphertext },
      op.expiresAt,
      () => {
        const latest = kv.get("registration");
        return (
          latest?.generation === active.generation &&
          latest.expiresAt > nowSeconds() &&
          latest.grants.includes(auth)
        );
      },
    );
    const current = kv.get("registration");
    if (current?.generation !== active.generation) return status(403);
    if (result === "unregistered") {
      kv.delete("registration");
      return status(410);
    }
    const event = current.events.find((entry) => entry.key === key && entry.until === lease);
    if (event) {
      if (result === "accepted") {
        event.accepted = true;
        event.until = op.expiresAt;
      } else current.events = current.events.filter((entry) => entry !== event);
      kv.put("registration", current);
    }
    if (!current.grants.includes(auth)) return status(403);
    return status(result === "accepted" ? 204 : result === "retry" ? 503 : 400);
  }
}
