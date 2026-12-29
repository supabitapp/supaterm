import { afterEach, expect, it, vi } from "vite-plus/test";

import gateway, { clientKey, PushInstallation, PushProviderTokens, scopedDigest } from "./index";
import { providerFor, providerName } from "./providers";

const owner = "o".repeat(43);
const sender = "s".repeat(43);
const ciphertext = "c".repeat(100);
const device = { platform: "ios", token: "a".repeat(64) };

const now = 1_800_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture(settings: Record<string, string> = {}) {
  vi.useFakeTimers({ now: now * 1000, toFake: ["Date"] });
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
  const limit = async () => ({ success: true });
  const env = {
    ...providers,
    PHONES: {
      idFromName: () => "b".repeat(64),
      idFromString: (id: string) => id,
      get: () => phone,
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
  return { call, enroll, outbound, issuer, phone };
}

it("requires both the manager secret and the device challenge before issuing grants", async () => {
  const { call, outbound } = fixture();
  const response = await call("register", device);
  const { installation, challenge: exposed } = await response.json();
  expect(exposed).toBeUndefined();
  const { challenge, aps } = JSON.parse(String(outbound.mock.lastCall?.[1].body));
  expect(aps).toEqual({ "content-available": 1 });
  expect((await call("register", device)).status).toBe(429);
  expect((await call("confirm", { installation, challenge }, sender)).status).toBe(403);
  expect((await call("confirm", { installation, challenge: sender })).status).toBe(403);
  expect((await call("grant", { installation, grant: sender })).status).toBe(403);
  expect((await call("confirm", { installation, challenge })).status).toBe(204);
  expect((await call("confirm", { installation, challenge })).status).toBe(204);
});

it("forwards only the encrypted envelope and stops retries after revocation", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, grant, event } = await enroll();
  expect((await call("send", event, owner)).status).toBe(403);
  expect((await call("send", { ...event, expiresAt: 0 }, sender)).status).toBe(400);
  const request = { ...event, expiresAt: now + 330, title: "private" };
  expect((await call("send", request, sender)).status).toBe(204);
  const headers = new Headers(outbound.mock.lastCall?.[1].headers);
  expect(headers.get("apns-expiration")).toBe(String(now + 300));
  expect(headers.get("apns-collapse-id")).toBe(event.eventId);
  vi.setSystemTime((now + 310) * 1000);
  expect((await call("send", request, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(outbound.mock.lastCall?.[1].body))).toEqual({
    aps: {
      alert: { title: "Supaterm", body: "You have an update" },
      "mutable-content": 1,
      sound: "default",
    },
    eventId: event.eventId,
    ciphertext,
  });
  const clear = { ...event, eventId: "r".repeat(43), expiresAt: now + 86400 };
  expect((await call("send", clear, sender)).status).toBe(400);
  expect((await call("clear", clear, sender)).status).toBe(204);
  const silent = outbound.mock.lastCall?.[1];
  expect(new Headers(silent?.headers).get("apns-push-type")).toBe("background");
  expect(new Headers(silent?.headers).get("apns-priority")).toBe("5");
  expect(JSON.parse(String(silent?.body))).toEqual({
    aps: { "content-available": 1 },
    eventId: clear.eventId,
    ciphertext,
  });
  outbound.mockClear();
  expect((await call("grant", { installation, grant, alerts: false }, sender)).status).toBe(403);
  const mute = await call("grant", { installation, grant, alerts: false });
  expect(await mute.json()).toEqual({ alerts: false });
  const muted = { ...request, eventId: "m".repeat(43) };
  expect((await call("send", muted, sender)).status).toBe(204);
  expect((await call("clear", { ...clear, eventId: "q".repeat(43) }, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(0);
  expect((await call("grant", { installation, grant })).status).toBe(200);
  expect((await call("send", muted, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(1);
  expect((await call("revoke", { installation, grant }, sender)).status).toBe(403);
  expect((await call("revoke", { installation, grant })).status).toBe(204);
  expect((await call("send", request, sender)).status).toBe(403);
});

it("rechecks grants after acquiring provider credentials", async () => {
  const { call, enroll, outbound, issuer } = fixture();
  const { installation, grant, event } = await enroll();
  issuer.fetch.mockImplementationOnce(async () => {
    await call("revoke", { installation, grant });
    return new Response("test-bearer");
  });
  expect((await call("send", event, sender)).status).toBe(403);
  expect(outbound).toHaveBeenCalledTimes(1);
});

it("retries temporary FCM failures and removes only explicitly unregistered tokens", async () => {
  const { call, enroll, outbound } = fixture();
  const { event } = await enroll({ platform: "android", token: sender });
  outbound.mockResolvedValueOnce(Response.json({ error: {} }, { status: 404 }));
  expect((await call("send", event, sender)).status).toBe(503);
  const message = JSON.parse(String(outbound.mock.lastCall?.[1].body)).message;
  expect(message.notification).toBeUndefined();
  expect(message.android.restrictedPackageName).toBe("com.supaterm.mobile.preview");
  expect(message.data).toEqual({ eventId: event.eventId, ciphertext });
  outbound.mockResolvedValueOnce(
    Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 }),
  );
  expect((await call("send", event, sender)).status).toBe(410);
  expect((await call("send", event, sender)).status).toBe(403);
});

it("evicts a rejected FCM bearer and retries with the replacement", async () => {
  const { call, enroll, outbound, issuer } = fixture({ APP_ID: "com.supaterm.mobile.evicted" });
  let bearer = "test-bearer";
  issuer.fetch.mockImplementation(
    async () => new Response(bearer, { headers: { "x-expires-at": String(now + 600) } }),
  );
  const { event } = await enroll({ platform: "android", token: sender });
  outbound.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await call("send", event, sender)).status).toBe(503);
  const [, eviction] = issuer.fetch.mock.lastCall!;
  expect(eviction).toMatchObject({ method: "DELETE", body: "test-bearer" });
  bearer = "replacement-bearer";
  expect((await call("send", event, sender)).status).toBe(204);
  const headers = new Headers(outbound.mock.lastCall?.[1].headers);
  expect(headers.get("authorization")).toBe("Bearer replacement-bearer");
});

it("retires APNs tokens only when Apple rejects the token itself", async () => {
  const { call, enroll, outbound, issuer } = fixture();
  const { event } = await enroll();
  outbound.mockResolvedValueOnce(Response.json({ reason: "PayloadTooLarge" }, { status: 400 }));
  expect((await call("send", event, sender)).status).toBe(400);
  outbound.mockResolvedValueOnce(
    Response.json({ reason: "ExpiredProviderToken" }, { status: 403 }),
  );
  expect((await call("send", { ...event, eventId: "r".repeat(43) }, sender)).status).toBe(503);
  expect(issuer.fetch.mock.lastCall?.[1]).toMatchObject({ method: "DELETE" });
  expect((await call("send", { ...event, eventId: "q".repeat(43) }, sender)).status).toBe(204);
  outbound.mockResolvedValueOnce(Response.json({ reason: "BadDeviceToken" }, { status: 400 }));
  expect((await call("send", { ...event, eventId: "p".repeat(43) }, sender)).status).toBe(410);
  expect((await call("send", { ...event, eventId: "m".repeat(43) }, sender)).status).toBe(403);
});

it("keeps phones and separate connections while the app changes Apple teams", async () => {
  const { call, enroll, outbound } = fixture({ APNS_PORT: "2197", APNS_HANDOVER: "1" });
  const { event } = await enroll();
  outbound.mockResolvedValueOnce(Response.json({ reason: "BadDeviceToken" }, { status: 400 }));
  expect((await call("send", event, sender)).status).toBe(503);
  outbound.mockResolvedValueOnce(Response.json({ reason: "Unregistered" }, { status: 410 }));
  expect((await call("send", event, sender)).status).toBe(503);
  expect((await call("send", event, sender)).status).toBe(204);
  expect(new URL(outbound.mock.lastCall![0]).host).toBe("api.sandbox.push.apple.com:2197");
});

it("ignores late invalidation after a device changes owners", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, event, grant } = await enroll();
  const nextOwner = "n".repeat(43);
  outbound.mockImplementationOnce(async () => {
    expect((await call("register", device, nextOwner)).status).toBe(202);
    const { challenge } = JSON.parse(String(outbound.mock.lastCall?.[1].body));
    expect((await call("confirm", { installation, challenge }, nextOwner)).status).toBe(204);
    return new Response(null, { status: 410 });
  });
  expect((await call("send", event, sender)).status).toBe(403);
  expect((await call("send", event, sender)).status).toBe(403);
  expect((await call("grant", { installation, grant }, nextOwner)).status).toBe(200);
  expect((await call("send", event, sender)).status).toBe(204);
});

it("shares an APNs bearer until the signing window expires", async () => {
  vi.useFakeTimers({ now: now * 1000, toFake: ["Date"] });
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const bytes = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const values = new Map<string, { value: string; expiresAt: number }>();
  const state = {
    storage: {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: { value: string; expiresAt: number }) =>
        void values.set(key, value),
      delete: async (key: string) => values.delete(key),
    },
    blockConcurrencyWhile: <T>(operation: () => Promise<T>) => operation(),
  };
  const credentials = {
    APP_ID: "com.supaterm.mobile.preview",
    APNS_ENVIRONMENT: "sandbox",
    APNS_KEY: btoa(String.fromCharCode(...bytes)),
    APNS_KEY_ID: "test",
    APNS_TEAM_ID: "test",
  };
  const issuer = new PushProviderTokens(state, credentials);
  const url = "https://internal/ios?" + (await providerName(providerFor(credentials, "ios")!));
  const issue = async () => {
    const response = await issuer.fetch(new Request(url));
    expect(response.status).toBe(200);
    expect(Number(response.headers.get("x-expires-at"))).toBeGreaterThan(now + 60);
    return response.text();
  };
  const first = await issue();
  const [header, claims, signature] = first.split(".");
  expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
    alg: "ES256",
    kid: "test",
  });
  expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({
    iss: "test",
    iat: now,
  });
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.publicKey,
      new Uint8Array(Buffer.from(signature!, "base64url")),
      new TextEncoder().encode(header + "." + claims),
    ),
  ).toBe(true);
  expect(await issue()).toBe(first);
  const outdated = new PushProviderTokens(state, { ...credentials, APNS_TEAM_ID: "previous" });
  expect((await outdated.fetch(new Request(url))).status).toBe(503);
  const evict = (bearer: string) =>
    issuer.fetch(new Request(url, { method: "DELETE", body: bearer }));
  expect((await evict("stale")).status).toBe(204);
  await evict(first);
  expect(await issue()).toBe(first);
  vi.setSystemTime((now + 20 * 60) * 1000);
  await evict(first);
  const second = await issue();
  expect(second).not.toBe(first);
  vi.setSystemTime((now + 65 * 60) * 1000);
  expect(await issue()).not.toBe(second);
});

it("allows one replacement challenge without extending the enrollment window", async () => {
  const { call, outbound } = fixture();
  const { installation } = await (await call("register", device)).json();
  const first = JSON.parse(String(outbound.mock.lastCall?.[1].body)).challenge;
  vi.setSystemTime((now + 60) * 1000);
  expect((await call("register", device, sender)).status).toBe(429);
  expect((await call("register", device)).status).toBe(202);
  const second = JSON.parse(String(outbound.mock.lastCall?.[1].body)).challenge;
  expect((await call("confirm", { installation, challenge: first })).status).toBe(403);
  vi.setSystemTime((now + 120) * 1000);
  expect((await call("register", device)).status).toBe(429);
  vi.setSystemTime((now + 300) * 1000);
  expect((await call("confirm", { installation, challenge: second })).status).toBe(403);
  expect((await call("register", device, sender)).status).toBe(202);
});

it("binds encrypted activity updates to the owner's card without retiring ordinary alerts on expiry", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, grant, event } = await enroll();
  const channel = "l".repeat(43);
  const token = "f".repeat(64);
  const setup = { installation, grant, channel, token };
  const update = { ...event, channel, phase: "update", ciphertext: "x".repeat(678) };
  expect((await call("activity", setup)).status).toBe(400);
  expect((await call("activity-group", setup, sender)).status).toBe(403);
  expect((await call("live", update, sender)).status).toBe(410);
  expect((await call("activity-group", setup)).status).toBe(204);
  expect((await call("live", update, owner)).status).toBe(403);
  expect((await call("live", update, sender)).status).toBe(204);
  const [url, init] = outbound.mock.lastCall!;
  expect(url).toContain("/3/device/" + token);
  const headers = new Headers(init.headers);
  expect(headers.get("apns-push-type")).toBe("liveactivity");
  expect(headers.get("apns-priority")).toBe("5");
  expect(headers.get("apns-topic")).toBe("com.supaterm.mobile.preview.push-type.liveactivity");
  expect(JSON.parse(String(init.body))).toEqual({
    aps: {
      timestamp: now,
      event: "update",
      "content-state": {
        updates: [{ ciphertext: update.ciphertext, eventId: event.eventId }],
        more: false,
      },
      "stale-date": now + 600,
    },
  });
  vi.advanceTimersByTime(1100);
  outbound.mockResolvedValueOnce(new Response(null, { status: 410 }));
  expect((await call("live", { ...update, eventId: "z".repeat(43) }, sender)).status).toBe(410);
  expect((await call("live", update, sender)).status).toBe(410);
  expect((await call("send", event, sender)).status).toBe(204);
  expect(outbound.mock.lastCall?.[0]).toContain(device.token);
});

it("retries against the replacement when an old card token expires in flight", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, grant, event } = await enroll();
  const channel = "l".repeat(43);
  const replacement = "a".repeat(64);
  const setup = { installation, grant, channel, token: "f".repeat(64) };
  const update = { ...event, channel, phase: "update", ciphertext: "x".repeat(678) };
  expect((await call("activity-group", setup)).status).toBe(204);
  outbound.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(1100);
    expect((await call("activity-group", { ...setup, token: replacement })).status).toBe(204);
    return new Response(null, { status: 410 });
  });
  expect((await call("live", update, sender)).status).toBe(409);
  expect(outbound.mock.lastCall?.[0]).toContain(replacement);
  vi.advanceTimersByTime(1100);
  expect((await call("live", { ...update, eventId: "r".repeat(43) }, sender)).status).toBe(204);
  expect(outbound.mock.lastCall?.[0]).toContain(replacement);
});

it("deduplicates Android ongoing updates separately and stops them when the device opts out", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, grant, event } = await enroll({ platform: "android", token: sender });
  const channel = "l".repeat(43);
  expect((await call("activity", { installation, grant, channel })).status).toBe(204);
  const update = { ...event, channel, phase: "update" };
  expect((await call("live", update, sender)).status).toBe(204);
  const { message } = JSON.parse(String(outbound.mock.lastCall?.[1].body));
  expect(message.data).toEqual({ eventId: event.eventId, ciphertext, phase: "update", channel });
  expect(message.notification).toBeUndefined();
  expect(message.android.priority).toBe("HIGH");
  expect(message.android.collapse_key).toBeUndefined();
  expect((await call("activity", { installation, grant, channel: null })).status).toBe(204);
  expect((await call("live", update, sender)).status).toBe(410);
  expect((await call("send", event, sender)).status).toBe(204);
});

it("lets an urgent update through when other hosts used the phone's shared budget", async () => {
  const { call, enroll, issuer } = fixture();
  const { installation, event } = await enroll({ platform: "android", token: sender });
  const channel = "l".repeat(43);
  const live = async (letter: string, index: number, urgent = false) => {
    const bearer = letter.repeat(43);
    const grant = await scopedDigest("send", bearer);
    expect((await call("grant", { installation, grant })).status).toBe(200);
    expect((await call("activity", { installation, grant, channel })).status).toBe(204);
    const eventId = (letter + String(index).padStart(2, "0")).padEnd(43, "x");
    return call("live", { ...event, eventId, channel, phase: "update", urgent }, bearer);
  };
  for (let index = 0; index < 15; index++) {
    expect((await live("a", index)).status).toBe(204);
    expect((await live("b", index)).status).toBe(204);
  }
  const credentialLookups = issuer.fetch.mock.calls.length;
  const limited = await live("c", 0);
  expect(limited.status).toBe(429);
  expect(issuer.fetch).toHaveBeenCalledTimes(credentialLookups);
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  expect((await live("c", 1, true)).status).toBe(204);
  vi.advanceTimersByTime(61_000);
  for (let index = 2; index < 17; index++) {
    expect((await live("a", index, true)).status).toBe(204);
    expect((await live("b", index, true)).status).toBe(204);
  }
  expect((await live("c", 20)).status).toBe(204);
});

it("keeps one encrypted iOS card until the last environment ends", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, event } = await enroll();
  const channel = "g".repeat(43);
  const token = "d".repeat(64);
  const payload = () => JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps;
  const priority = () => new Headers(outbound.mock.lastCall?.[1].headers).get("apns-priority");
  const send = async (letter: string, phase = "update", urgent = false) => {
    const bearer = letter.repeat(43);
    const grant = await scopedDigest("send", bearer);
    if (phase === "update") {
      expect((await call("grant", { installation, grant })).status).toBe(200);
      const binding = { installation, grant, channel, token };
      expect((await call("activity-group", binding)).status).toBe(204);
    }
    const data = {
      ...event,
      channel,
      phase,
      ...(urgent ? { urgent } : {}),
      eventId: (phase === "end" ? "z" : letter).repeat(43),
      ciphertext: letter.repeat(678),
    };
    vi.advanceTimersByTime(1100);
    expect((await call("live", data, bearer)).status).toBe(204);
    expect(String(outbound.mock.lastCall?.[1].body).length).toBeLessThan(4096);
    return { eventId: data.eventId, ciphertext: data.ciphertext };
  };
  const a = await send("a");
  expect(priority()).toBe("5");
  const b = await send("b", "update", true);
  expect(priority()).toBe("10");
  const c = await send("c");
  expect(priority()).toBe("5");
  expect(payload()["content-state"].updates).toEqual([c, b, a]);
  const d = await send("d");
  const e = await send("e");
  const f = await send("f");
  expect(payload()["content-state"]).toEqual({ updates: [f, e, d, c, b], more: true });
  vi.advanceTimersByTime(120_000);
  await send("d", "end");
  expect(payload()["content-state"]).toEqual({ updates: [f, e, c, b, a], more: false });
  await send("e", "end");
  await send("f", "end");
  await send("b", "end");
  expect(payload().event).toBe("update");
  expect(payload()["content-state"].updates).toEqual([c, a]);
  await send("a", "end");
  expect(priority()).toBe("5");
  expect(payload()["content-state"].updates).toEqual([c]);
  await send("c", "end");
  expect(priority()).toBe("10");
  expect(payload().event).toBe("end");
  expect(payload()["dismissal-date"]).toBeLessThan(payload().timestamp);
});

it("ranks a waiting host ahead of newer routine updates and holds it for a day", async () => {
  const { call, enroll, outbound, phone } = fixture();
  const { installation, event } = await enroll();
  const channel = "g".repeat(43);
  const token = "d".repeat(64);
  const aps = () => JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps;
  const send = async (letter: string, attention = false) => {
    const bearer = letter.repeat(43);
    const grant = await scopedDigest("send", bearer);
    expect((await call("grant", { installation, grant })).status).toBe(200);
    expect((await call("activity-group", { installation, grant, channel, token })).status).toBe(
      204,
    );
    vi.advanceTimersByTime(1100);
    const data = { ...event, channel, phase: "update", attention, eventId: letter.repeat(43) };
    expect((await call("live", { ...data, ciphertext: letter.repeat(678) }, bearer)).status).toBe(
      204,
    );
    return { eventId: data.eventId, ciphertext: letter.repeat(678) };
  };
  const waiting = await send("a", true);
  const rest = [];
  for (const letter of ["b", "c", "d", "e", "f"]) rest.unshift(await send(letter));
  expect(aps()["content-state"]).toEqual({ updates: [waiting, ...rest.slice(0, 4)], more: true });
  expect(aps()["stale-date"]).toBe(now + 1 + 600);
  vi.setSystemTime((now + 700) * 1000);
  await phone.alarm();
  expect(aps()["content-state"].updates).toEqual([waiting]);
  expect(aps()["stale-date"]).toBe(now + 700);
  vi.setSystemTime((now + 86_402) * 1000);
  await phone.alarm();
  expect(aps().event).toBe("end");
});

it("rotates the whole card token and drops revoked snapshots without losing peer updates", async () => {
  const { call, enroll, outbound } = fixture();
  const { installation, grant, event } = await enroll();
  const channel = "g".repeat(43);
  const token = "d".repeat(64);
  const nextToken = "f".repeat(64);
  const peer = "p".repeat(43);
  const peerGrant = await scopedDigest("send", peer);
  const bind = { installation, grant, channel, token };
  const update = { ...event, channel, phase: "update", ciphertext: "x".repeat(678) };
  expect((await call("activity-group", bind, sender)).status).toBe(403);
  expect((await call("activity-group", bind)).status).toBe(204);
  expect((await call("grant", { installation, grant: peerGrant })).status).toBe(200);
  expect((await call("activity-group", { ...bind, grant: peerGrant })).status).toBe(204);
  expect((await call("live", { ...update, phase: "end" }, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(1);
  expect((await call("live", update, peer)).status).toBe(204);
  vi.advanceTimersByTime(1100);
  expect((await call("activity-group", { ...bind, token: nextToken })).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(3);
  expect(outbound.mock.lastCall?.[0]).toContain(nextToken);
  expect(new Headers(outbound.mock.lastCall?.[1].headers).get("apns-priority")).toBe("5");
  expect(JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps["content-state"]).toEqual({
    updates: [{ eventId: update.eventId, ciphertext: update.ciphertext }],
    more: false,
  });
  expect((await call("activity-group", { ...bind, token: nextToken })).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(1100);
  expect((await call("live", { ...update, eventId: "n".repeat(43) }, peer)).status).toBe(204);
  expect(outbound.mock.lastCall?.[0]).toContain(nextToken);
  expect((await call("revoke", { installation, grant: peerGrant })).status).toBe(204);
  vi.advanceTimersByTime(1100);
  expect((await call("live", { ...update, eventId: "t".repeat(43) }, sender)).status).toBe(204);
  const aps = JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps;
  expect(aps["content-state"].updates).toEqual([
    { eventId: "t".repeat(43), ciphertext: update.ciphertext },
  ]);
});

it("ends a card from the alarm once a silent peer's grace expires", async () => {
  const { call, enroll, outbound, phone } = fixture();
  const { installation, grant, event } = await enroll();
  const channel = "g".repeat(43);
  const binding = { installation, grant, channel, token: "d".repeat(64) };
  const update = { ...event, channel, phase: "update", ciphertext: "x".repeat(678) };
  expect((await call("activity-group", binding)).status).toBe(204);
  expect((await call("live", update, sender)).status).toBe(204);
  const peer = await scopedDigest("send", "p".repeat(43));
  expect((await call("grant", { installation, grant: peer })).status).toBe(200);
  expect((await call("activity-group", { ...binding, grant: peer })).status).toBe(204);
  const end = { ...update, eventId: "z".repeat(43), phase: "end" };
  vi.advanceTimersByTime(1100);
  expect((await call("live", end, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(118_000);
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(2000);
  outbound.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(30_000);
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(4);
  expect(new Headers(outbound.mock.lastCall?.[1].headers).get("apns-priority")).toBe("10");
  expect(JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps.event).toBe("end");
  vi.advanceTimersByTime(30_000);
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(4);
});

it("keeps a rebound card through a late end from the previous run", async () => {
  const { call, enroll, outbound, phone } = fixture();
  const { installation, grant, event } = await enroll();
  const channel = "g".repeat(43);
  const binding = { installation, grant, channel, token: "d".repeat(64) };
  const update = { ...event, channel, phase: "update", ciphertext: "x".repeat(678) };
  expect((await call("activity-group", binding)).status).toBe(204);
  expect((await call("live", update, sender)).status).toBe(204);
  vi.advanceTimersByTime(120_000);
  expect((await call("activity-group", binding)).status).toBe(204);
  vi.advanceTimersByTime(1100);
  const end = { ...update, eventId: "z".repeat(43), phase: "end" };
  expect((await call("live", end, sender)).status).toBe(204);
  expect(JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps.event).toBe("end");
  expect((await call("activity-group", { ...binding, arm: true })).status).toBe(204);
  expect((await call("live", { ...update, eventId: "y".repeat(43) }, sender)).status).toBe(204);
  expect((await call("activity-group", { ...binding, arm: true })).status).toBe(204);
  vi.advanceTimersByTime(1100);
  const calls = outbound.mock.calls.length;
  expect((await call("live", { ...end, eventId: "w".repeat(43) }, sender)).status).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(calls);
  vi.advanceTimersByTime(120_000);
  await phone.alarm();
  expect(JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps.event).toBe("end");
  const armed = { ...binding, channel: "h".repeat(43), arm: true };
  const fresh = {
    ...update,
    channel: armed.channel,
    eventId: "v".repeat(43),
    expiresAt: now + 500,
  };
  expect((await call("activity-group", armed)).status).toBe(204);
  vi.advanceTimersByTime(1100);
  expect((await call("live", fresh, sender)).status).toBe(204);
  vi.advanceTimersByTime(5000);
  const sent = outbound.mock.calls.length;
  expect(
    (await call("live", { ...fresh, eventId: "u".repeat(43), phase: "end" }, sender)).status,
  ).toBe(204);
  expect(outbound).toHaveBeenCalledTimes(sent);
});

it("re-arms a pending card for the full grace when the user sends again", async () => {
  const { call, enroll, outbound, phone } = fixture();
  const { installation, grant } = await enroll();
  const binding = { installation, grant, channel: "g".repeat(43), token: "d".repeat(64) };
  expect((await call("activity-group", binding)).status).toBe(204);
  vi.advanceTimersByTime(115_000);
  expect((await call("activity-group", { ...binding, arm: true })).status).toBe(204);
  vi.advanceTimersByTime(6000);
  const sent = outbound.mock.calls.length;
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(sent);
});

it("drops a host that stops renewing and dismisses the card when the last one does", async () => {
  const { call, enroll, outbound, phone } = fixture();
  const { installation, event } = await enroll();
  const channel = "g".repeat(43);
  const token = "d".repeat(64);
  const at = (seconds: number) => vi.setSystemTime((now + seconds) * 1000);
  const send = async (letter: string, seconds: number) => {
    const bearer = letter.repeat(43);
    const grant = await scopedDigest("send", bearer);
    expect((await call("grant", { installation, grant })).status).toBe(200);
    expect((await call("activity-group", { installation, grant, channel, token })).status).toBe(
      204,
    );
    at(seconds);
    const data = { ...event, channel, phase: "update", eventId: letter.repeat(43) };
    const live = { ...data, ciphertext: letter.repeat(678), expiresAt: now + seconds + 200 };
    expect((await call("live", live, bearer)).status).toBe(204);
  };
  await send("a", 1);
  await send("b", 302);
  at(602);
  await phone.alarm();
  const aps = () => JSON.parse(String(outbound.mock.lastCall?.[1].body)).aps;
  expect(aps().event).toBe("update");
  expect(aps()["content-state"].updates).toEqual([
    { eventId: "b".repeat(43), ciphertext: "b".repeat(678) },
  ]);
  expect(new Headers(outbound.mock.lastCall?.[1].headers).get("apns-priority")).toBe("5");
  at(903);
  await phone.alarm();
  expect(aps().event).toBe("end");
  const calls = outbound.mock.calls.length;
  at(963);
  await phone.alarm();
  expect(outbound).toHaveBeenCalledTimes(calls);
});

it("rate limits a whole IPv6 /64 as one client", () => {
  expect(clientKey("2001:db8:1:2::1")).toBe(clientKey("2001:db8:1:2:ffff:0:0:9"));
  expect(clientKey("2001:db8:1:2::1")).not.toBe(clientKey("2001:db8:1:3::1"));
  expect(clientKey("2001:db8::1")).toBe(clientKey("2001:0db8:0:0:ab::2"));
  expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
});

it("reuses a provider bearer from memory until it nears expiry", async () => {
  const { call, enroll, issuer } = fixture({ APP_ID: "com.supaterm.mobile.cached" });
  let clock = now;
  issuer.fetch.mockImplementation(
    async () => new Response("test-bearer", { headers: { "x-expires-at": String(clock + 600) } }),
  );
  const { event } = await enroll();
  const lookups = issuer.fetch.mock.calls.length;
  const send = (letter: string) =>
    call("send", { ...event, eventId: letter.repeat(43), expiresAt: clock + 200 }, sender);
  expect((await send("f")).status).toBe(204);
  expect(issuer.fetch).toHaveBeenCalledTimes(lookups);
  clock = now + 541;
  vi.setSystemTime(clock * 1000);
  expect((await send("g")).status).toBe(204);
  expect((await send("h")).status).toBe(204);
  expect(issuer.fetch).toHaveBeenCalledTimes(lookups + 1);
});
