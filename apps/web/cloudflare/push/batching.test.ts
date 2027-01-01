import { expect, it, vi } from "vite-plus/test";

import { scopedDigest } from "./index";
import { device, fixture, now, sender } from "./testing";

const android = { platform: "android", token: sender };
const channel = "l".repeat(43);
const token = "f".repeat(64);
const codes = async (responses: Promise<Response>[]) =>
  (await Promise.all(responses)).map(({ status }) => status);
const sealed = (letter: string) => ({
  eventId: letter.repeat(43),
  ciphertext: letter.repeat(678),
});

async function phone(target = device) {
  const gateway = fixture();
  const { installation } = await gateway.enroll(target);
  gateway.outbound.mockClear();
  const grantOf = (letter: string) => scopedDigest("send", letter.repeat(43));
  const grant = async (letter: string, alerts = true) =>
    gateway.call("grant", { installation, grant: await grantOf(letter), alerts });
  const revoke = async (letter: string) =>
    gateway.call("revoke", { installation, grant: await grantOf(letter) });
  const bind = async (letter: string, cardToken = token) =>
    gateway.call("activity-group", {
      installation,
      grant: await grantOf(letter),
      channel,
      token: cardToken,
    });
  const post =
    (path: string, letter: string, host = "s", fields: object = {}) =>
    () =>
      gateway.call(
        path,
        { installation, ...sealed(letter), expiresAt: now + 200, ...fields },
        host.repeat(43),
      );
  const complete = (letter: string, host?: string, fields?: object) =>
    post("completion", letter, host, fields);
  const live = (letter: string, host: string, fields: object = {}) =>
    post("live", letter, host, { channel, phase: "update", ...fields });
  const sent = () =>
    gateway.outbound.mock.calls.map(([url, init]) => ({
      url,
      headers: new Headers(init.headers),
      body: JSON.parse(String(init.body)),
      bytes: new TextEncoder().encode(String(init.body)).length,
    }));
  const cards = () =>
    sent().map(({ body }) =>
      body.aps["content-state"].updates.map(({ eventId }: { eventId: string }) => eventId[0]),
    );
  return { ...gateway, installation, grant, revoke, bind, post, complete, live, sent, cards };
}

it("sends five hosts' completions as one alert within the APNs limit", async () => {
  const { begin, grant, complete, sent } = await phone();
  const letters = ["a", "b", "c", "d", "e"];
  for (const letter of letters) await grant(letter);
  const requests = letters.map((letter, index) =>
    complete(letter, letter, { expiresAt: now + (index === 0 ? 3 : 200) }),
  );
  const waiting = [];
  for (const request of requests) waiting.push(...(await begin(request)));
  expect(await codes(waiting)).toEqual([204, 204, 204, 204, 204]);
  expect(sent()).toHaveLength(1);
  const [{ headers, body, bytes }] = sent() as [ReturnType<typeof sent>[number]];
  expect(headers.get("apns-push-type")).toBe("alert");
  expect(headers.get("apns-collapse-id")).toHaveLength(43);
  expect(headers.get("apns-expiration")).toBe(String(now + 200));
  const { moreCompletions, ...alert } = body;
  expect(alert).toEqual({
    aps: {
      alert: { title: "Supaterm", body: "You have an update" },
      "mutable-content": 1,
      sound: "default",
    },
    ...sealed("a"),
  });
  expect(JSON.parse(moreCompletions)).toEqual(["b", "c", "d", "e"].map(sealed));
  expect(bytes).toBeLessThanOrEqual(4096);
  expect(await codes(requests.map((request) => request()))).toEqual([204, 204, 204, 204, 204]);
  expect(sent()).toHaveLength(1);
});

it("sends five completions as string data within the FCM limit", async () => {
  const { begin, complete, sent } = await phone(android);
  const waiting = [];
  for (const letter of ["a", "b", "c", "d", "e"]) waiting.push(...(await begin(complete(letter))));
  expect(await codes(waiting)).toEqual([204, 204, 204, 204, 204]);
  expect(sent()).toHaveLength(1);
  const { message } = sent()[0]!.body;
  const { moreCompletions, ...first } = message.data;
  expect(first).toEqual(sealed("a"));
  expect(JSON.parse(moreCompletions)).toEqual(["b", "c", "d", "e"].map(sealed));
  expect(message.android).toMatchObject({ priority: "HIGH", ttl: "200s" });
  expect(Object.entries<string>(message.data).flat().join("").length).toBeLessThanOrEqual(4096);
});

it("holds a completion for two seconds from the first and leaves other alerts immediate", async () => {
  const { begin, complete, post, sent } = await phone();
  const [first] = await begin(complete("a"));
  await vi.advanceTimersByTimeAsync(1500);
  const [second] = await begin(complete("b"));
  expect((await post("send", "c")()).status).toBe(204);
  expect(sent().map(({ body }) => body.eventId[0])).toEqual(["c"]);
  await vi.advanceTimersByTimeAsync(499);
  expect(sent()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await codes([first!, second!])).toEqual([204, 204]);
  expect(JSON.parse(sent()[1]!.body.moreCompletions)).toEqual([sealed("b")]);
  const [alone] = await begin(complete("d"));
  await vi.advanceTimersByTimeAsync(2000);
  expect((await alone!).status).toBe(204);
  expect(sent()[2]!.body).toEqual({ aps: sent()[1]!.body.aps, ...sealed("d") });
});

it("keeps a read-clear behind its host’s waiting completion", async () => {
  const { begin, complete, post, sent, grant } = await phone();
  await grant("b");
  const waiting = await begin(complete("a"));
  waiting.push(...(await begin(post("clear", "c"))));
  expect((await post("clear", "d", "b")()).status).toBe(204);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(waiting)).toEqual([204, 204]);
  expect(sent().map(({ body }) => body.eventId[0])).toEqual(["d", "a", "c"]);
});

it("refuses completions that are not compact, current or from a granted sender", async () => {
  const { complete, sent } = await phone();
  expect(
    await codes(
      [
        complete("a", "s", { ciphertext: "a".repeat(677) }),
        complete("a", "s", { expiresAt: now }),
        complete("a", "s", { expiresAt: now + 331 }),
        complete("a", "x"),
      ].map((request) => request()),
    ),
  ).toEqual([400, 400, 400, 403]);
  expect(sent()).toHaveLength(0);
});

it("drops completions revoked, muted or expired while they wait", async () => {
  const { begin, grant, revoke, complete, sent } = await phone();
  for (const letter of ["a", "b", "c"]) await grant(letter);
  const waiting = await begin(
    complete("a", "a"),
    complete("b", "b"),
    complete("c", "c", { expiresAt: now + 2 }),
    complete("d"),
  );
  await revoke("a");
  await grant("b", false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(waiting)).toEqual([403, 204, 400, 204]);
  expect(sent().map(({ body }) => body)).toEqual([{ aps: expect.any(Object), ...sealed("d") }]);
});

it("separates completions accepted before and after the phone changes owners", async () => {
  const { begin, call, grant, complete, installation, outbound, sent } = await phone();
  const before = await begin(complete("a"));
  const nextOwner = "n".repeat(43);
  expect((await call("register", device, nextOwner)).status).toBe(202);
  const { challenge } = sent()[0]!.body;
  expect((await call("confirm", { installation, challenge }, nextOwner)).status).toBe(204);
  expect((await grant("s")).status).toBe(403);
  const granted = { installation, grant: await scopedDigest("send", sender) };
  expect((await call("grant", granted, nextOwner)).status).toBe(200);
  outbound.mockClear();
  const after = await begin(complete("b"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(before)).toEqual([403]);
  expect(await codes(after)).toEqual([204]);
  expect(sent().map(({ body }) => body)).toEqual([{ aps: expect.any(Object), ...sealed("b") }]);
});

it("answers every waiting completion with the provider's result and lets failures retry", async () => {
  const { begin, complete, outbound, sent } = await phone();
  const attempt = async (a: string, b: string) => {
    const waiting = await begin(complete(a));
    waiting.push(...(await begin(complete(b), complete(a))));
    await vi.advanceTimersByTimeAsync(2000);
    return codes(waiting);
  };
  outbound.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await attempt("a", "b")).toEqual([503, 503, 503]);
  outbound.mockResolvedValueOnce(new Response(null, { status: 410 }));
  expect(await attempt("b", "a")).toEqual([410, 410, 410]);
  const ids = sent().map(({ headers }) => headers.get("apns-collapse-id"));
  expect(ids[1]).toBe(ids[0]);
  for (const { body } of sent()) expect(JSON.parse(body.moreCompletions)).toHaveLength(1);
  expect(await codes([complete("a")()])).toEqual([403]);
});

it("releases waiting completions when provider credentials are unavailable", async () => {
  const { begin, complete, issuer, sent } = await phone();
  issuer.fetch.mockRejectedValueOnce(new Error("unavailable"));
  const failed = await begin(complete("a"), complete("b"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(failed)).toEqual([503, 503]);
  const retried = await begin(complete("a"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(retried)).toEqual([204]);
  expect(sent()).toHaveLength(1);
});

it("counts each batched completion against its sender's limit", async () => {
  const { begin, grant, complete, post, sent } = await phone();
  await grant("a");
  for (let index = 0; index < 19; index++) {
    const eventId = String(index).padStart(43, "0");
    expect((await post("send", "x", "s", { eventId })()).status).toBe(204);
  }
  const waiting = [];
  for (const request of [complete("a"), complete("b"), complete("c", "a")])
    waiting.push(...(await begin(request)));
  await vi.advanceTimersByTimeAsync(2000);
  expect(await codes(waiting)).toEqual([204, 429, 204]);
  expect(Number((await waiting[1]!).headers.get("retry-after"))).toBeGreaterThan(0);
  expect(JSON.parse(sent().at(-1)!.body.moreCompletions)).toEqual([sealed("c")]);
});

it("sends the first card update at once and the rest of the second together", async () => {
  const { begin, grant, bind, live, sent, cards } = await phone();
  const hosts = ["a", "b", "c", "d"];
  for (const host of hosts) {
    await grant(host);
    await bind(host);
  }
  expect((await live("a", "a")()).status).toBe(204);
  expect(cards()).toEqual([["a"]]);
  const waiting = [];
  for (const request of [
    live("b", "b"),
    live("c", "c", { urgent: true }),
    live("d", "d"),
    live("b", "b"),
  ])
    waiting.push(...(await begin(request)));
  expect(sent()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await codes(waiting)).toEqual([204, 204, 204, 204]);
  expect(cards()).toHaveLength(2);
  expect(cards()[1].toSorted()).toEqual(hosts);
  expect(sent().map(({ headers }) => headers.get("apns-priority"))).toEqual(["5", "10"]);
  expect(sent()[1]!.body.aps.timestamp).toBe(now + 1);
  expect((await live("c", "c")()).status).toBe(204);
  expect(sent()).toHaveLength(2);
});

it("rechecks grants for card updates waiting on the next second", async () => {
  const { begin, grant, revoke, bind, live, outbound, cards } = await phone();
  for (const host of ["a", "b", "c"]) {
    await grant(host);
    await bind(host);
  }
  expect((await live("a", "a")()).status).toBe(204);
  const waiting = await begin(live("b", "b"), live("c", "c"));
  await revoke("b");
  outbound.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await codes(waiting)).toEqual([403, 503]);
  expect(cards()[1].toSorted()).toEqual(["a", "c"]);
  const retried = await begin(live("c", "c"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await codes(retried)).toEqual([204]);
});

it("sends waiting card updates only to the card they were addressed to", async () => {
  const { begin, grant, bind, live, sent } = await phone();
  for (const host of ["a", "b"]) {
    await grant(host);
    await bind(host);
  }
  expect((await live("a", "a")()).status).toBe(204);
  const nextToken = "e".repeat(64);
  const waiting = await begin(live("b", "b"));
  const rotated = await begin(() => bind("b", nextToken));
  const current = await begin(live("c", "b"));
  await vi.advanceTimersByTimeAsync(3000);
  expect(await codes(waiting)).toEqual([409]);
  expect(await codes([...rotated, ...current])).toEqual([204, 204]);
  const urls = sent().map(({ url }) => url);
  expect(urls[0]).toContain(token);
  for (const url of urls.slice(1)) expect(url).toContain(nextToken);
  expect(sent().at(-1)!.body.aps["content-state"].updates).toContainEqual(sealed("c"));
});

it("dismisses the card once when its last hosts end together", async () => {
  const { begin, grant, bind, live, sent, phone: object } = await phone();
  for (const host of ["a", "b"]) {
    await grant(host);
    await bind(host);
  }
  await vi.advanceTimersByTimeAsync(121_000);
  const end = { phase: "end", expiresAt: now + 300 };
  expect((await live("a", "a", { expiresAt: now + 300 })()).status).toBe(204);
  const waiting = await begin(live("x", "a", end), live("y", "b", end));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await codes(waiting)).toEqual([204, 204]);
  expect(sent().map(({ body }) => body.aps.event)).toEqual(["update", "end"]);
  expect(sent()[1]!.headers.get("apns-priority")).toBe("10");
  await vi.advanceTimersByTimeAsync(60_000);
  await object.alarm();
  expect(sent()).toHaveLength(2);
});
