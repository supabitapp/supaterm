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

it("offers builds from the new signing team only to Mac apps that accept them", async () => {
  useFeedCache();
  const latest = "https://github.com/supabitapp/supaterm/releases/latest/download";
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === `${latest}/latest-mac-48P5P2982K.yml`) return manifest("27.2.0");
    if (url === `${latest}/latest-mac.yml`) return manifest("27.1.9");
    return new Response(null, { status: 404 });
  });
  const bucket = { get: async () => null } as unknown as R2Bucket;
  const feed = (appVersion: string) =>
    updateManifest("/updates/latest-mac.yml", bucket, appVersion);

  expect(await (await feed("27.1.1")).text()).toContain("supaterm-27.2.0-arm64.dmg");
  const older = await feed("26.12.5-nightly.20261223.434");
  expect(older.status).toBe(404);
  expect(older.headers.get("Cache-Control")).toBe("no-store");
  const website = await updateManifest("/latest/arm64.dmg", bucket);
  expect(website.headers.get("Location")).toContain("supaterm-27.2.0-arm64.dmg");
});
