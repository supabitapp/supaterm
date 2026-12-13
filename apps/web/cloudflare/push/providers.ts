export type Platform = "ios" | "android";
export interface Device {
  platform: Platform;
  token: string;
}
type Payload = { challenge: string } | { eventId: string; ciphertext: string };
type Result = "accepted" | "unregistered" | "retry" | "invalid";

interface Credentials {
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  FCM_SERVICE_ACCOUNT?: string;
}

export interface ProviderEnv extends Credentials {
  APP_ID: string;
  APNS_ENVIRONMENT: "sandbox" | "production";
  TOKENS: { getByName(name: string): { fetch(url: string): Promise<Response> } };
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

export function configured(env: ProviderEnv, platform: Platform) {
  return Boolean(
    env.APP_ID &&
    (platform === "ios"
      ? env.APNS_KEY &&
        env.APNS_KEY_ID &&
        env.APNS_TEAM_ID &&
        (env.APNS_ENVIRONMENT === "production" || env.APNS_ENVIRONMENT === "sandbox")
      : env.FCM_SERVICE_ACCOUNT),
  );
}

function encodePart(value: object) {
  return base64url(encoder.encode(JSON.stringify(value)));
}

async function sign(pem: string, header: { alg: "ES256" | "RS256"; kid?: string }, claims: object) {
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

interface Bearer {
  value: string;
  expiresAt: number;
}

async function issueBearer(env: Credentials, platform: Platform, now: number): Promise<Bearer> {
  if (platform === "ios") {
    if (!env.APNS_KEY || !env.APNS_KEY_ID || !env.APNS_TEAM_ID) throw new Error("APNs disabled");
    return {
      value: await sign(
        env.APNS_KEY,
        { alg: "ES256", kid: env.APNS_KEY_ID },
        { iss: env.APNS_TEAM_ID, iat: now },
      ),
      expiresAt: now + 45 * 60,
    };
  }
  const account = JSON.parse(env.FCM_SERVICE_ACCOUNT ?? "{}");
  const aud = "https://oauth2.googleapis.com/token";
  const assertion = await sign(
    account.private_key,
    { alg: "RS256" },
    {
      iss: account.client_email,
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
  };
  blockConcurrencyWhile<T>(operation: () => Promise<T>): Promise<T>;
}

export class PushProviderTokens {
  constructor(
    private readonly state: TokenState,
    private readonly env: Credentials,
  ) {}

  async fetch(request: Request) {
    const platform = new URL(request.url).pathname === "/ios" ? "ios" : "android";
    return this.state.blockConcurrencyWhile(async () => {
      try {
        const now = Math.floor(Date.now() / 1000);
        const cached = await this.state.storage.get(platform);
        if (cached && cached.expiresAt > now) return new Response(cached.value);
        const token = await issueBearer(this.env, platform, now);
        await this.state.storage.put(platform, token);
        return new Response(token.value);
      } catch {
        return new Response(null, { status: 503 });
      }
    });
  }
}

export async function deliver(
  env: ProviderEnv,
  device: Device,
  data: Payload,
  expiresAt: number,
  authorized: () => boolean,
): Promise<Result> {
  if (!configured(env, device.platform)) return "retry";
  try {
    const ios = device.platform === "ios";
    const credentials = ios
      ? [env.APNS_KEY_ID, env.APNS_TEAM_ID, env.APNS_KEY]
      : [env.FCM_SERVICE_ACCOUNT];
    const issuer = env.TOKENS.getByName(await digest(JSON.stringify(credentials)));
    const auth = await issuer.fetch("https://internal/" + device.platform);
    if (!auth.ok) return "retry";
    const bearer = await auth.text();
    const ttl = expiresAt - Math.floor(Date.now() / 1000);
    if (ttl <= 0 || !authorized()) return "invalid";
    const headers = new Headers({
      "content-type": "application/json",
      authorization: "Bearer " + bearer,
    });
    let url: string;
    let body: string;
    if (ios) {
      const host =
        env.APNS_ENVIRONMENT === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
      url = "https://" + host + "/3/device/" + device.token;
      headers.set("apns-topic", env.APP_ID);
      headers.set("apns-push-type", "alert");
      headers.set("apns-expiration", String(expiresAt));
      body = JSON.stringify({
        aps: {
          alert: { title: "Supaterm", body: "You have an update" },
          "mutable-content": 1,
          sound: "default",
        },
        ...data,
      });
    } else {
      const project = JSON.parse(env.FCM_SERVICE_ACCOUNT ?? "{}").project_id;
      url =
        "https://fcm.googleapis.com/v1/projects/" + encodeURIComponent(project) + "/messages:send";
      body = JSON.stringify({
        message: {
          token: device.token,
          data,
          android: { priority: "HIGH", ttl: ttl + "s", restricted_package_name: env.APP_ID },
        },
      });
    }
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return "accepted";
    if (ios && response.status === 410) return "unregistered";
    if (!ios && response.status === 404) {
      const details = (await response.json()).error?.details;
      if (Array.isArray(details) && details.some((detail) => detail?.errorCode === "UNREGISTERED"))
        return "unregistered";
    }
    return response.status === 400 || response.status === 413 ? "invalid" : "retry";
  } catch {
    return "retry";
  }
}
