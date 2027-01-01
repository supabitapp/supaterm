import { afterEach, expect, vi } from "vite-plus/test";

import gateway, { PushInstallation, scopedDigest } from "./index";

export const owner = "o".repeat(43);
export const sender = "s".repeat(43);
export const ciphertext = "c".repeat(100);
export const device = { platform: "ios", token: "a".repeat(64) };

export const now = 1_800_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

export function fixture(settings: Record<string, string> = {}) {
  vi.useFakeTimers({ now: now * 1000, toFake: ["Date", "setTimeout", "clearTimeout"] });
  const records = new Map<string, unknown>();
  const storage = {
    kv: {
      get: <T>(key: string) => structuredClone(records.get(key)) as T,
      put: (key: string, value: unknown) => records.set(key, structuredClone(value)),
      delete: (key: string) => records.delete(key),
    },
    setAlarm: async () => {},
    deleteAll: async () => records.clear(),
  };
  const issuer = {
    fetch: vi.fn(async (_url: string, _init?: RequestInit) => new Response("test-bearer")),
  };
  const providers = {
    APP_ID: "com.supaterm.mobile.preview",
    APNS_ENVIRONMENT: "sandbox" as const,
    APNS_KEY: "test",
    APNS_TEAM_ID: "test",
    APNS_KEY_ID: "test",
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: "test",
      client_email: "test@example.invalid",
      private_key: "test",
    }),
    ...settings,
    TOKENS: { getByName: () => issuer },
  };
  const phone = new PushInstallation({ storage }, providers);
  let arrived = () => {};
  const limit = async () => ({ success: true });
  const env = {
    ...providers,
    PHONES: {
      idFromName: () => "b".repeat(64),
      idFromString: (id: string) => id,
      get: () => ({
        fetch: async (request: Request) => {
          const command = await request.json();
          const response = phone.fetch(Object.assign(request, { json: async () => command }));
          arrived();
          return response;
        },
      }),
    },
    REQUESTS: { limit },
    ENROLLMENTS: { limit },
  };
  const outbound = vi.fn(
    async (_url: string, _options: RequestInit) => new Response(null, { status: 200 }),
  );
  vi.stubGlobal("fetch", outbound);
  const call = (path: string, data: object, bearer = owner) => {
    const body = JSON.stringify(data);
    return gateway.fetch(
      new Request("https://push.invalid/v1/" + path, {
        method: "POST",
        headers: { authorization: "Bearer " + bearer, "content-length": String(body.length) },
        body,
      }),
      env,
    );
  };
  /** Resolves once every request is waiting inside the phone's object, so timers can advance. */
  async function begin(...requests: Array<() => Promise<Response>>) {
    const reached = Promise.withResolvers<void>();
    let remaining = requests.length;
    arrived = () => {
      if (--remaining === 0) reached.resolve();
    };
    const responses = requests.map((request) => request());
    await reached.promise;
    await vi.advanceTimersByTimeAsync(0);
    return responses;
  }
  async function enroll(target = device) {
    const response = await call("register", target);
    expect(response.status).toBe(202);
    const { installation } = await response.json();
    const payload = JSON.parse(String(outbound.mock.lastCall?.[1].body));
    const challenge = payload.challenge ?? payload.message.data.challenge;
    expect((await call("confirm", { installation, challenge })).status).toBe(204);
    const grant = await scopedDigest("send", sender);
    expect((await call("grant", { installation, grant })).status).toBe(200);
    const event = {
      installation,
      eventId: "e".repeat(43),
      ciphertext,
      expiresAt: now + 200,
    };
    return { installation, grant, event };
  }
  return { call, begin, enroll, outbound, issuer, phone };
}
