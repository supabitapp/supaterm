import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createLatestReleaseLoader, fetchLatestRelease, getDownloadPlatform } from "./releases";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchLatestRelease", () => {
  it("rejects a GitHub API error response instead of returning it as a release", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("fetch", async () =>
      Response.json({ message: "API rate limit exceeded" }, { status: 403 }),
    );

    await expect(fetchLatestRelease("stable")).rejects.toThrow("403");
  });
});

describe("createLatestReleaseLoader", () => {
  it("ignores an older load's failure once a newer load for the same channel resolved", async () => {
    const release = {
      tag_name: "v0.1.13",
      html_url: "https://github.com/supabitapp/supaterm/releases/tag/v0.1.13",
      published_at: "2026-12-01T00:00:00Z",
      assets: [
        { name: "Supaterm-0.1.13-x64.exe", browser_download_url: "https://example.com/x64.exe" },
      ],
    };
    const responses = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    let call = 0;
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("fetch", () => responses[call++]!.promise);

    const loadLatestRelease = createLatestReleaseLoader();
    const first = loadLatestRelease("stable");
    const second = loadLatestRelease("stable");
    responses[1]!.resolve(Response.json(release));
    await expect(second).resolves.toEqual(release);
    responses[0]!.resolve(new Response("", { status: 503 }));

    await expect(first).resolves.toBeUndefined();
  });
});

describe("getDownloadPlatform", () => {
  it.each([
    ["Macintosh; Intel Mac OS X", 5, "iOS"],
    ["iPhone; CPU iPhone OS like Mac OS X", 1, "iOS"],
    ["Linux; Android 16", 5, "Android"],
  ])("routes %s to the mobile store", (userAgent, maxTouchPoints, name) => {
    expect(getDownloadPlatform({ userAgent, maxTouchPoints })).toMatchObject({
      name,
      store: expect.any(String),
    });
  });

  it.each([
    ["Macintosh; Intel Mac OS X", "installer.dmg"],
    ["Windows NT 10.0; Win64", "x64.exe"],
    ["X11; Linux x86_64", "x86_64.AppImage"],
    ["X11; Linux aarch64", "arm64.AppImage"],
  ])("selects a desktop installer for %s", (userAgent, suffix) => {
    expect(getDownloadPlatform({ userAgent, maxTouchPoints: 0 })?.suffix).toBe(suffix);
  });
});
