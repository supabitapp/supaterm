export type Platform = "ios" | "android";
export interface Device {
  platform: Platform;
  token: string;
}
export type ActivityUpdate = { eventId: string; ciphertext: string };
type Live = { phase: "update" | "end"; channel: string };
type Payload =
  | { challenge: string }
  | (ActivityUpdate & { moreCompletions?: string })
  | (Live & ActivityUpdate)
  | (Live & { updates: ActivityUpdate[]; more: boolean; staleAt: number });
const apnsRetiredTokens = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"]);
export type Result = "accepted" | "unregistered" | "retry" | "invalid" | "unauthorized";
export const deliveryStatus: Record<Result, number> = {
  accepted: 204,
  unregistered: 410,
  retry: 503,
  invalid: 400,
  unauthorized: 502,
};

interface Credentials {
  APP_ID?: string;
  APNS_ENVIRONMENT?: string;
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PORT?: string;
  FCM_SERVICE_ACCOUNT?: string;
}

export interface ProviderEnv extends Credentials {
  TOKENS: { getByName(name: string): { fetch(url: string, init: RequestInit): Promise<Response> } };
}

const encoder = new TextEncoder();
export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export async function digest(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

type Provider =
  | { platform: "ios"; key: string; keyId: string; teamId: string; host: string; topic: string }
  | { platform: "android"; key: string; email: string; project: string; packageName: string };

export function providerFor(env: Credentials, platform: Platform): Provider | undefined {
  const { APP_ID, FCM_SERVICE_ACCOUNT } = env;
  if (!APP_ID) return;
  if (platform === "ios") {
    const { APNS_ENVIRONMENT, APNS_KEY, APNS_KEY_ID, APNS_PORT, APNS_TEAM_ID } = env;
    if (!APNS_KEY || !APNS_KEY_ID || !APNS_TEAM_ID) return;
    if (APNS_ENVIRONMENT !== "sandbox" && APNS_ENVIRONMENT !== "production") return;
    const domain =
      APNS_ENVIRONMENT === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
    // Cloudflare reuses connections per host and port, and APNs refuses a second team's key on one.
    const host = APNS_PORT ? domain + ":" + APNS_PORT : domain;
    return {
      platform,
      key: APNS_KEY,
      keyId: APNS_KEY_ID,
      teamId: APNS_TEAM_ID,
      host,
      topic: APP_ID,
    };
  }
  if (!FCM_SERVICE_ACCOUNT) return;
  try {
    const {
      private_key: key,
      client_email: email,
      project_id: project,
    }: Record<string, unknown> = JSON.parse(FCM_SERVICE_ACCOUNT);
    if (
      typeof key === "string" &&
      key &&
      typeof email === "string" &&
      email &&
      typeof project === "string" &&
      project
    )
      return { platform, key, email, project, packageName: APP_ID };
  } catch {
    return;
  }
}

function encodePart(value: object) {
  return base64url(encoder.encode(JSON.stringify(value)));
}

async function sign(
  pem: string,
  header: { alg: "ES256"; kid: string } | { alg: "RS256"; typ: "JWT" },
  claims: object,
) {
  const bytes = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) =>
    c.charCodeAt(0),
  );
  const algorithm =
    header.alg === "ES256"
      ? { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }
      : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", bytes, algorithm, false, ["sign"]);
  const input = encodePart(header) + "." + encodePart(claims);
  const signature = await crypto.subtle.sign(algorithm, key, encoder.encode(input));
  return input + "." + base64url(new Uint8Array(signature));
}

const apnsBearerLifetime = 45 * 60;

interface Bearer {
  value: string;
  expiresAt: number;
}

const fresh = (bearer: Bearer | undefined, now: number): bearer is Bearer =>
  bearer !== undefined && bearer.expiresAt > now + 60;

async function issueBearer(provider: Provider, now: number): Promise<Bearer> {
  if (provider.platform === "ios") {
    return {
      value: await sign(
        provider.key,
        { alg: "ES256", kid: provider.keyId },
        { iss: provider.teamId, iat: now },
      ),
      expiresAt: now + apnsBearerLifetime,
    };
  }
  const aud = "https://oauth2.googleapis.com/token";
  const assertion = await sign(
    provider.key,
    { alg: "RS256", typ: "JWT" },
    {
      iss: provider.email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud,
      iat: now,
      exp: now + 3600,
    },
  );
  const response = await fetch(aud, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw new Error("FCM authorization failed");
  const data = await response.json();
  if (typeof data.access_token !== "string" || !Number.isFinite(data.expires_in))
    throw new Error("Invalid OAuth response");
  return { value: data.access_token, expiresAt: now + data.expires_in - 120 };
}

interface TokenState {
  storage: {
    get(key: string): Promise<Bearer | undefined>;
    put(key: string, bearer: Bearer): Promise<void>;
    delete(key: string): Promise<boolean>;
  };
  blockConcurrencyWhile<T>(operation: () => Promise<T>): Promise<T>;
}

export const providerName = (provider: Provider) => digest(JSON.stringify(provider));

export class PushProviderTokens {
  private retryAfter = 0;
  private evictedAt = 0;
  constructor(
    private readonly state: TokenState,
    private readonly env: Credentials,
  ) {}

  async fetch(request: Request) {
    const { pathname, search } = new URL(request.url);
    const platform = pathname.slice(1);
    if (platform !== "ios" && platform !== "android") return new Response(null, { status: 404 });
    const provider = providerFor(this.env, platform);
    // During a credential change this object can still run with the previous ones.
    if (!provider || search !== "?" + (await providerName(provider)))
      return new Response(null, { status: 503 });
    if (request.method === "DELETE") {
      const rejected = await request.text();
      return this.state.blockConcurrencyWhile(async () => {
        const cached = await this.state.storage.get(platform);
        const issuedLongAgo =
          platform !== "ios" ||
          (cached && cached.expiresAt - apnsBearerLifetime + 1200 <= Math.floor(Date.now() / 1000));
        if (cached?.value === rejected && issuedLongAgo && Date.now() >= this.evictedAt + 60_000) {
          this.evictedAt = Date.now();
          await this.state.storage.delete(platform);
        }
        return new Response(null, { status: 204 });
      });
    }
    return this.state.blockConcurrencyWhile(async () => {
      try {
        const now = Math.floor(Date.now() / 1000);
        if (Date.now() < this.retryAfter) return new Response(null, { status: 503 });
        const cached = await this.state.storage.get(platform);
        if (fresh(cached, now)) return bearerResponse(cached);
        const token = await issueBearer(provider, now);
        await this.state.storage.put(platform, token);
        return bearerResponse(token);
      } catch {
        this.retryAfter = Date.now() + 5000;
        return new Response(null, { status: 503 });
      }
    });
  }
}

function bearerResponse({ value, expiresAt }: Bearer) {
  return new Response(value, { headers: { "x-expires-at": String(expiresAt) } });
}

const bearers = new Map<string, Bearer>();
const evictions = new Map<string, number>();

export async function prepareDelivery(env: ProviderEnv, device: Device) {
  const provider = providerFor(env, device.platform);
  if (!provider) return;
  const name = await providerName(provider);
  const issuer = env.TOKENS.getByName(name);
  const issuerUrl = "https://internal/" + provider.platform + "?" + name;
  const cached = bearers.get(name);
  let bearer = fresh(cached, Math.floor(Date.now() / 1000)) ? cached.value : "";
  if (!bearer) {
    const generation = evictions.get(name) ?? 0;
    const response = await issuer.fetch(issuerUrl, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return;
    bearer = await response.text();
    const expiresAt = Number(response.headers.get("x-expires-at"));
    if (expiresAt && (evictions.get(name) ?? 0) === generation)
      bearers.set(name, { value: bearer, expiresAt });
  }
  const evict = async () => {
    await issuer
      .fetch(issuerUrl, {
        method: "DELETE",
        body: bearer,
        signal: AbortSignal.timeout(8000),
      })
      .catch(() => undefined);
    evictions.set(name, (evictions.get(name) ?? 0) + 1);
    if (bearers.get(name)?.value === bearer) bearers.delete(name);
  };

  return async (
    data: Payload,
    expiresAt: number,
    { urgent = false, silent = false, collapseId = "" } = {},
  ): Promise<Result> => {
    const ttl = expiresAt - Math.floor(Date.now() / 1000);
    if (ttl <= 0) return "invalid";
    const headers = new Headers({
      "content-type": "application/json",
      authorization: (provider.platform === "ios" ? "bearer " : "Bearer ") + bearer,
    });
    const background = silent || "challenge" in data;
    let url: string;
    let body: string;
    if (provider.platform === "ios") {
      url = "https://" + provider.host + "/3/device/" + device.token;
      headers.set("apns-topic", provider.topic);
      headers.set("apns-expiration", String(expiresAt));
      if ("updates" in data) {
        const timestamp = Math.floor(Date.now() / 1000);
        headers.set("apns-topic", provider.topic + ".push-type.liveactivity");
        headers.set("apns-push-type", "liveactivity");
        headers.set("apns-priority", data.phase === "end" || urgent ? "10" : "5");
        headers.set("apns-collapse-id", data.channel);
        body = JSON.stringify({
          aps: {
            timestamp,
            event: data.phase,
            "content-state": { updates: data.updates, more: data.more },
            ...(data.phase === "end"
              ? { "dismissal-date": timestamp - 1 }
              : { "stale-date": data.staleAt }),
          },
        });
      } else if (background) {
        headers.set("apns-push-type", "background");
        headers.set("apns-priority", "5");
        body = JSON.stringify({ aps: { "content-available": 1 }, ...data });
      } else {
        headers.set("apns-push-type", "alert");
        headers.set("apns-collapse-id", collapseId || data.eventId);
        body = JSON.stringify({
          aps: {
            alert: { title: "Supaterm", body: "You have an update" },
            "mutable-content": 1,
            sound: "default",
          },
          ...data,
        });
      }
    } else {
      url =
        "https://fcm.googleapis.com/v1/projects/" +
        encodeURIComponent(provider.project) +
        "/messages:send";
      body = JSON.stringify({
        message: {
          token: device.token,
          data,
          android: {
            priority: background ? "NORMAL" : "HIGH",
            ttl: ttl + "s",
            restrictedPackageName: provider.packageName,
          },
        },
      });
    }
    const result = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    }).catch(() => undefined);
    if (!result) return "retry";
    if (result.ok) return "accepted";
    if (provider.platform === "ios") {
      const reason = (await result.json().catch(() => null))?.reason;
      if (result.status === 410 || (result.status === 400 && apnsRetiredTokens.has(reason)))
        return "unregistered";
      if (result.status === 403 && reason === "ExpiredProviderToken") {
        await evict();
        return "retry";
      }
    } else {
      if (result.status === 401) {
        await evict();
        return "retry";
      }
      if (result.status === 404) {
        const details = (await result.json().catch(() => null))?.error?.details;
        if (
          Array.isArray(details) &&
          details.some((detail) => detail?.errorCode === "UNREGISTERED")
        )
          return "unregistered";
      }
    }
    if (result.status === 401 || result.status === 403) return "unauthorized";
    return result.status === 400 || result.status === 413 ? "invalid" : "retry";
  };
}
