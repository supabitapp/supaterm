import { afterEach, expect, it, vi } from "vite-plus/test";

import { websiteFeed } from "../../cdn/installer";
import { createLatestReleaseLoader, releaseUrl } from "./releases";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("routes website downloads to the same channel and platform as the desktop updater", () => {
  for (const [channel, asset, file] of [
    ["stable", "arm64.dmg", "latest-mac.yml"],
    ["nightly", "x64.exe", "nightly.yml"],
    ["nightly", "x86_64.AppImage", "nightly-linux.yml"],
    ["stable", "arm64.deb", "latest-linux-arm64.yml"],
  ] as const) {
    const url = new URL(releaseUrl(channel, asset));
    expect(url.origin).toBe("https://cdn.supaterm.com");
    expect(websiteFeed(url.pathname)).toEqual({ file, asset });
  }
});

it("ignores an older load's failure once a newer load for the same channel resolved", async () => {
  const release = { version: "0.1.13", releaseDate: "2026-12-01T00:00:00Z" };
  const responses = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  let call = 0;
  vi.stubGlobal("fetch", () => responses[call++]!.promise);

  const loadLatestRelease = createLatestReleaseLoader();
  const first = loadLatestRelease("stable");
  const second = loadLatestRelease("stable");
  responses[1]!.resolve(Response.json(release));
  await expect(second).resolves.toEqual(release);
  responses[0]!.resolve(new Response("", { status: 503 }));
  await expect(first).resolves.toBeUndefined();
});
