import { afterEach, expect, it, vi } from "vite-plus/test";

import { updateManifest } from "./updates.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function manifest(version: string) {
  return Response.json({
    version,
    files: [{ url: `supaterm-${version}-arm64.dmg`, sha512: "hash" }],
  });
}

function useFeedCache() {
  vi.useFakeTimers();
  let cached: Response | undefined;
  vi.stubGlobal("caches", {
    default: {
      match: async () => cached?.clone(),
      put: async (_key: string, value: Response) => {
        cached = value;
      },
      delete: async () => {
        cached = undefined;
      },
    },
  });
}

it("keeps the website and updater on the last good feed during an outage, until withdrawal", async () => {
  useFeedCache();
  let status = 200;
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith(".yml")) throw new Error("No release notes");
    return status === 200 ? manifest("1.2.3") : new Response(null, { status });
  });
  const bucket = { get: async () => null } as unknown as R2Bucket;
  const feed = () => updateManifest("/updates/latest-mac.yml", bucket);
  const original = await (await feed()).text();
  vi.advanceTimersByTime(61_000);
  status = 503;
  expect(await (await feed()).text()).toBe(original);
  const download = await updateManifest("/latest/arm64.dmg", bucket);
  expect(download.headers.get("Location")).toBe(
    "https://cdn.supaterm.com/v1.2.3/supaterm-1.2.3-arm64.dmg",
  );
  status = 404;
  await expect(feed()).rejects.toThrow();
  status = 503;
  await expect(feed()).rejects.toThrow();
});

it("skips a withdrawn nightly still listed in Atom when the pointer is gone", async () => {
  useFeedCache();
  let offline = false;
  const withdrawn = "1.2.4-nightly.20261221.2";
  const previous = "1.2.4-nightly.20261220.1";
  vi.stubGlobal("fetch", async (url: string) => {
    if (offline && !url.endsWith("nightly.json")) return new Response(null, { status: 503 });
    if (url.endsWith(".atom")) {
      return new Response(`<feed><entry><id>/v${withdrawn}</id><content>bad</content></entry>
        <entry><id>/v${previous}</id><content>good</content></entry></feed>`);
    }
    if (url.endsWith(`/v${previous}/nightly-mac.yml`)) return manifest(previous);
    return new Response(null, { status: 404 });
  });
  const feed = () => updateManifest("/updates/nightly-mac.yml", {} as R2Bucket);
  const yaml = await (await feed()).text();
  expect(yaml).toContain(`https://cdn.supaterm.com/v${previous}/`);
  expect(yaml).not.toContain(withdrawn);

  vi.advanceTimersByTime(61_000);
  offline = true;
  expect(await (await feed()).text()).toBe(yaml);
});

it("sends Mac apps that accept only the original signing team to the last build it signed", async () => {
  const carriedForward = (version: string) =>
    Response.json({
      version,
      files: [{ url: `../v${version}/supaterm-${version}-arm64.dmg`, sha512: "hash" }],
    });
  const lastOriginal = "27.1.9-nightly.20270110.500";
  const newest = "27.1.9-nightly.20270111.501";
  const base = "https://github.com/supabitapp/supaterm/releases";
  const published = new Map<string, () => Response>([
    [`${base}/latest/download/latest-mac.yml`, () => carriedForward("27.1.8")],
    [`${base}/latest/download/latest-mac-48P5P2982K.yml`, () => manifest("27.2.0")],
    [`${base}/download/v${newest}/nightly-mac.yml`, () => carriedForward(lastOriginal)],
    [`${base}/download/v${newest}/nightly-mac-48P5P2982K.yml`, () => manifest(newest)],
    [
      `${base}/download/update-feed/nightly.json`,
      () => Response.json({ tag_name: `v${newest}`, body: "newest" }),
    ],
  ]);
  vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
  vi.stubGlobal(
    "fetch",
    async (url: string) => published.get(url)?.() ?? new Response(null, { status: 404 }),
  );
  const bucket = { get: async () => null } as unknown as R2Bucket;
  const offered = async (channel: string, appVersion: string | null) =>
    /^version: "?([^"\n]+)/.exec(
      await (await updateManifest(`/updates/${channel}-mac.yml`, bucket, appVersion)).text(),
    )?.[1];

  expect(await offered("latest", null)).toBe("27.1.8");
  expect(await offered("latest", "27.1.1")).toBe("27.2.0");
  expect(await offered("nightly", "26.12.5-nightly.20261223.434")).toBe(lastOriginal);
  expect(await offered("nightly", "26.12.5-nightly.20261223.437")).toBe(newest);

  const older = await (await updateManifest("/updates/nightly-mac.yml", bucket)).text();
  expect(older).toContain(
    `https://cdn.supaterm.com/v${lastOriginal}/supaterm-${lastOriginal}-arm64.dmg`,
  );
  const website = await updateManifest("/latest/arm64.dmg", bucket);
  expect(website.headers.get("Location")).toBe(
    "https://cdn.supaterm.com/v27.2.0/supaterm-27.2.0-arm64.dmg",
  );
});
