import { parseInstaller } from "../../cdn/installer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createLatestReleaseLoader, fetchLatestRelease, installerUrl } from "./releases";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("routes a nightly AppImage by digest and keeps GitHub links for unsupported builds", () => {
  const tag = "v26.12.5-nightly.20261221.431";
  const name = "supaterm-nightly-x86_64.AppImage";
  const sha256 = "a".repeat(64);
  const github = `https://github.com/supabitapp/supaterm/releases/download/${tag}/${name}`;
  const release = {
    tag_name: tag,
    html_url: "https://github.com/supabitapp/supaterm/releases",
    published_at: "2026-12-21T00:00:00Z",
    assets: [{ name, digest: `sha256:${sha256}`, browser_download_url: github }],
  };
  const url = new URL(installerUrl(release, "x86_64.AppImage")!);
  expect(url.origin).toBe("https://cdn.supaterm.com");
  expect(parseInstaller(url.pathname, url.searchParams.get("sha256"))).toMatchObject({
    releaseKey: `nightly/${tag}`,
    name,
    sha256,
    origin: github,
  });
  expect(installerUrl({ ...release, tag_name: "desktop-preview" }, "x86_64.AppImage")).toBe(github);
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
