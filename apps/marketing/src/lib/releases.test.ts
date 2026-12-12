import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createLatestReleaseLoader, deviceDownload, fetchLatestRelease } from "./releases";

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

describe("deviceDownload", () => {
  it("sends mobile browsers with desktop OS identifiers to their app store", () => {
    expect(deviceDownload("Macintosh; Intel Mac OS X", 5)?.store).toContain("apps.apple.com");
    expect(deviceDownload("Linux; Android 14", 5)?.store).toContain("play.google.com");
  });

  it("prefers the universal installer on Macs and uses the reported Linux architecture", () => {
    expect(deviceDownload("Macintosh; Intel Mac OS X", 0)?.suffixes).toEqual([
      "-installer.dmg",
      "-arm64.dmg",
    ]);
    expect(deviceDownload("X11; Linux aarch64", 0)?.suffixes).toEqual(["-arm64.AppImage"]);
    expect(deviceDownload("X11; Linux x86_64", 0)?.suffixes).toEqual(["-x86_64.AppImage"]);
  });
});
