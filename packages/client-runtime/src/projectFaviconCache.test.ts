import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import {
  createProjectFaviconCache,
  createProjectFaviconImageLoader,
  PROJECT_FAVICON_CACHE_MAX_BYTES,
  PROJECT_FAVICON_CACHE_MAX_ENTRIES,
  PROJECT_FAVICON_MAX_DATA_URL_LENGTH,
  type ProjectFaviconEntry,
  type ProjectFaviconSource,
  type ProjectFaviconStorage,
} from "./projectFaviconCache.ts";

const target = {
  environmentId: EnvironmentId.make("remote"),
  cwd: "/workspace",
  appearance: "light",
} as const;
const url = "https://remote.test/api/assets/token-a/vabc-icon.svg";
const image = "data:image/png;base64,aWNvbg==";
const source = (sourceUrl: string): ProjectFaviconSource => ({
  url: sourceUrl,
  tileIn: undefined,
  isThemed: false,
});
const shown = (shownUrl: string) => ({ url: shownUrl, tile: false });
const signal = () => new AbortController().signal;

function fixture() {
  const records = new Map<string, ProjectFaviconEntry>();
  const load = vi.fn(async () => image);
  const storage: ProjectFaviconStorage = {
    list: async () => [...records.values()],
    put: async (key, entry) => {
      records.set(key, entry);
    },
    remove: async (key) => {
      records.delete(key);
    },
  };
  return {
    storage,
    load,
    records,
    cache: createProjectFaviconCache({ storage, load }),
  };
}

describe("persistent project favicon cache", () => {
  it("isolates environments, workspaces, and icon selections", async () => {
    const { cache } = fixture();
    await cache.resolve(target, source(url), signal());
    expect(cache.peek({ ...target, faviconPath: null })).toEqual(shown(image));
    expect(cache.peek({ ...target, faviconPath: "brand.svg" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/other" })).toBeNull();
    expect(cache.peek({ ...target, environmentId: EnvironmentId.make("other") })).toBeNull();
  });

  it("keeps the images a project ships for each theme apart, and downloads each once", async () => {
    const { cache, load, records, storage } = fixture();
    const dark = { ...target, appearance: "dark" } as const;
    const darkImage = "data:image/png;base64,ZGFyaw==";
    const darkSource = { ...source(url.replace("vabc", "vdark")), isThemed: true };
    await cache.resolve(target, source(url), signal());
    load.mockResolvedValueOnce(darkImage);
    await cache.resolve(dark, darkSource, signal());
    await cache.resolve(target, source(url), signal());
    await cache.resolve(dark, darkSource, signal());
    expect(load).toHaveBeenCalledTimes(2);
    await cache.flush();
    expect(records.size).toBe(2);

    const reopened = createProjectFaviconCache({ storage, load });
    await reopened.hydrate();
    expect(reopened.peek(target)).toEqual(shown(image));
    expect(reopened.peek(dark)).toEqual(shown(darkImage));

    // The dark file is gone, and the image left over needs a tile there.
    const only = { ...source(url), tileIn: "dark" } as const;
    expect(await reopened.resolve(dark, only, signal())).toEqual({ url: image, tile: true });
    expect(await reopened.resolve(target, only, signal())).toEqual(shown(image));
    expect(load).toHaveBeenCalledTimes(2);
    await reopened.flush();
    expect(records.size).toBe(1);
  });

  it("bounds individual images, total bytes, and entry count in storage", async () => {
    const { cache, load, records } = fixture();
    load.mockResolvedValueOnce(
      `data:image/png;base64,${"a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH)}`,
    );
    expect(await cache.resolve(target, source(url), signal())).toEqual(shown(url));
    expect(cache.peek(target)).toBeNull();
    const large = `data:image/png;base64,${"a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH - 32)}`;
    load.mockResolvedValue(large);
    for (let i = 0; i < 40; i++) {
      await cache.resolve({ ...target, cwd: `/large-${i}` }, source(url), signal());
    }
    await cache.flush();
    expect(
      [...records.values()].reduce((total, entry) => total + entry.dataUrl.length, 0),
    ).toBeLessThanOrEqual(PROJECT_FAVICON_CACHE_MAX_BYTES);
    expect(cache.peek({ ...target, cwd: "/large-0" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/large-39" })).toEqual(shown(large));
    load.mockResolvedValue(image);
    for (let i = 0; i <= PROJECT_FAVICON_CACHE_MAX_ENTRIES; i++) {
      await cache.resolve({ ...target, cwd: `/small-${i}` }, source(url), signal());
    }
    await cache.flush();
    expect(records.size).toBe(PROJECT_FAVICON_CACHE_MAX_ENTRIES);
    expect(cache.peek({ ...target, cwd: "/small-0" })).toBeNull();
  });

  it("loads saved icons once storage recovers from a failed read, keeping newer ones", async () => {
    const { storage, records } = fixture();
    const saved = (cwd: string) => ({
      ...target,
      cwd,
      faviconPath: null,
      revision: "old",
      dataUrl: image,
    });
    records.set("target", saved(target.cwd));
    for (let i = 0; i < PROJECT_FAVICON_CACHE_MAX_ENTRIES; i++) {
      records.set(`old-${i}`, saved(`/old-${i}`));
    }
    const blocked = new Error("Project icon cache is blocked.");
    const fresh = "data:image/png;base64,bmV3";
    const cache = createProjectFaviconCache({
      storage: {
        ...storage,
        list: vi.fn(storage.list).mockRejectedValueOnce(blocked),
        put: vi.fn(storage.put).mockRejectedValueOnce(blocked),
      },
      load: async () => fresh,
    });
    expect(await cache.resolve(target, source(url), signal())).toEqual(shown(fresh));
    await cache.hydrate();
    expect(cache.peek(target)).toEqual(shown(fresh));
    expect(cache.peek({ ...target, cwd: "/old-0" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/old-1" })).toEqual(shown(image));
  });

  it.each(["environment", "all"] as const)(
    "gives no icon, and saves none, that was asked for before a clear (%s)",
    async (scope) => {
      const { storage, load, records, cache: lastLaunch } = fixture();
      await lastLaunch.resolve(target, source(url), signal());
      await lastLaunch.flush();
      expect(records.size).toBe(1);
      load.mockClear();
      const read = Promise.withResolvers<void>();
      const cache = createProjectFaviconCache({
        storage: { ...storage, list: () => read.promise.then(storage.list) },
        load,
      });
      // A launch asks for the icons before storage answers.
      const asked = [null, source(url)].map((value) => cache.resolve(target, value, signal()));
      // Lets them get as far as that read.
      await Promise.resolve();
      const clear = () =>
        scope === "all" ? cache.clearAll() : cache.clearEnvironment(target.environmentId);
      const cleared = [clear(), clear()];
      read.resolve();
      expect(await Promise.all(asked)).toEqual([null, null]);
      await Promise.all(cleared);
      await cache.flush();
      expect(load).not.toHaveBeenCalled();
      expect(cache.peek(target)).toBeNull();
      expect(records.size).toBe(0);
    },
  );

  it("saves no icon that was asked for between two clears", async () => {
    const { cache, load, records } = fixture();
    const first = cache.clearEnvironment(target.environmentId);
    const asked = cache.resolve(target, source(url), signal());
    const other = cache.resolve(
      { ...target, environmentId: EnvironmentId.make("other") },
      source(url),
      signal(),
    );
    const second = cache.clearEnvironment(target.environmentId);
    expect(await asked).toBeNull();
    // The clears are not about this one.
    expect(await other).toEqual(shown(image));
    await Promise.all([first, second]);
    await cache.flush();
    expect(load).toHaveBeenCalledOnce();
    expect([...records.values()].map(({ environmentId }) => environmentId)).toEqual(["other"]);

    // One that starts during the last clear waits for it and then loads.
    const last = cache.clearEnvironment(target.environmentId);
    expect(await cache.resolve(target, source(url), signal())).toEqual(shown(image));
    await last;
  });

  it("evicts a stale cached icon when the replacement exceeds cache limits while keeping it on transient failures", async () => {
    const svgHeaders = { "content-type": "image/svg+xml" };
    const fetch = vi.fn(async () => new Response("<svg/>", { headers: svgHeaders }));
    const { storage, records } = fixture();
    const load = createProjectFaviconImageLoader({ fetch, downscale: async () => image });
    const cache = createProjectFaviconCache({ storage, load });
    const urlV2 = url.replace("vabc", "v2");
    const urlV3 = url.replace("vabc-icon.svg", "v3-icon.png");
    const v1 = await cache.resolve(target, source(url), signal());
    await cache.flush();
    expect(cache.peek(target)?.url).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(records.size).toBe(1);
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await cache.resolve(target, source(urlV2), signal())).toEqual(v1);
    expect(cache.peek(target)).toEqual(v1);
    expect(records.size).toBe(1);
    fetch.mockResolvedValueOnce(
      new Response(new Uint8Array(PROJECT_FAVICON_MAX_DATA_URL_LENGTH), { headers: svgHeaders }),
    );
    expect(await cache.resolve(target, source(urlV2), signal())).toEqual(shown(urlV2));
    await cache.flush();
    expect(cache.peek(target)).toBeNull();
    expect(records.size).toBe(0);
    expect(await cache.resolve(target, source(url), signal())).toEqual(v1);
    const largePng = { "content-type": "image/png", "content-length": String(4 * 1024 * 1024 + 1) };
    fetch.mockResolvedValueOnce(new Response(null, { headers: largePng }));
    expect(await cache.resolve(target, source(urlV3), signal())).toEqual(shown(urlV3));
    await cache.flush();
    expect(cache.peek(target)).toBeNull();
    expect(records.size).toBe(0);
  });
});
