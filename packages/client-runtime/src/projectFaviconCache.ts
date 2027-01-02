import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { mediaMimeType } from "@supaterm/shared/mediaPreview";
import {
  getProjectFaviconCacheKey,
  getProjectFaviconResourceKey,
  isProjectFaviconFallbackUrl,
} from "@supaterm/shared/projectFavicon";
import type { ThemeAppearance } from "@supaterm/shared/themePalettes";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const PROJECT_FAVICON_THUMBNAIL_SIZE = 96;
export const PROJECT_FAVICON_MAX_DATA_URL_LENGTH = 32 * 1024;
const PROJECT_FAVICON_MAX_SOURCE_BYTES = 4 * 1024 * 1024;
export const PROJECT_FAVICON_CACHE_MAX_BYTES = 1024 * 1024;
export const PROJECT_FAVICON_CACHE_MAX_ENTRIES = 128;

export interface ProjectFaviconTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly faviconPath?: string | null | undefined;
}

/** A project's icon as one theme shows it. */
export interface ThemedProjectFaviconTarget extends ProjectFaviconTarget {
  readonly appearance: ThemeAppearance;
}

/** An icon image the server offers for a theme. */
export interface ProjectFaviconSource {
  readonly url: string;
  /** The theme whose background would swallow the image. */
  readonly tileIn: ThemeAppearance | undefined;
  /** Whether the project ships this image for that theme only. */
  readonly isThemed: boolean;
}

export interface ProjectFaviconImage {
  readonly url: string;
  /** Whether to draw a contrasting tile behind the image. */
  readonly tile: boolean;
}

const Appearance = Schema.Literals(["light", "dark"]);
const ImageDataUrl = Schema.String.check(
  Schema.isMaxLength(PROJECT_FAVICON_MAX_DATA_URL_LENGTH),
  Schema.isPattern(
    /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]+={0,2}$/,
  ),
);
const Entry = Schema.Struct({
  environmentId: EnvironmentId,
  cwd: Schema.String,
  faviconPath: Schema.NullOr(Schema.String),
  revision: Schema.String,
  dataUrl: ImageDataUrl,
  /** The only theme this image is for. Without it, the image serves every theme. */
  appearance: Schema.optionalKey(Appearance),
  tileIn: Schema.optionalKey(Appearance),
});
export type ProjectFaviconEntry = typeof Entry.Type;
const decodeEntry = Schema.decodeUnknownOption(Entry);
const isImageDataUrl = Schema.is(ImageDataUrl);

function keyFor(target: ProjectFaviconTarget, appearance?: ThemeAppearance) {
  const key = getProjectFaviconResourceKey(target.environmentId, target.cwd, target.faviconPath);
  return appearance ? `${appearance}:${key}` : key;
}

export interface ProjectFaviconStorage {
  readonly list: () => Promise<ReadonlyArray<unknown>>;
  readonly put: (key: string, entry: ProjectFaviconEntry) => Promise<void>;
  readonly remove: (key: string, entry: ProjectFaviconEntry) => Promise<void>;
}

async function readBounded(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const bytes = new Uint8Array<ArrayBuffer>(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) return null;
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) return null;
      chunks.push(value);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array<ArrayBuffer>(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Larger bitmaps go through the platform downscaler; larger SVGs stay remote because rasterizing
 * them without intrinsic dimensions is unreliable.
 */
export function createProjectFaviconImageLoader(input: {
  readonly fetch?: typeof fetch;
  readonly downscale: (
    image: {
      readonly url: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array<ArrayBuffer>;
    },
    signal: AbortSignal,
  ) => Promise<string>;
}) {
  const fetchImpl = input.fetch ?? globalThis.fetch;
  return async (url: string, signal: AbortSignal): Promise<string | null> => {
    const response = await fetchImpl(url, { signal });
    if (!response.ok) throw new Error(`Project icon request failed with ${response.status}.`);
    const contentType = response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    const mimeType = contentType?.startsWith("image/") ? contentType : mediaMimeType(url);
    if (!mimeType) throw new Error("Project icon has no image type.");
    const bytes = await readBounded(response, PROJECT_FAVICON_MAX_SOURCE_BYTES);
    signal.throwIfAborted();
    if (!bytes) return null;
    const dataUrl = `data:${mimeType};base64,${Base64.encode(bytes)}`;
    if (isImageDataUrl(dataUrl)) return dataUrl;
    if (mimeType === "image/svg+xml") return null;
    return input.downscale({ url, mimeType, bytes }, signal);
  };
}

export function createProjectFaviconCache(input: {
  readonly storage: ProjectFaviconStorage;
  readonly load: (url: string, signal: AbortSignal) => Promise<string | null>;
}) {
  const entries = new Map<string, ProjectFaviconEntry>();
  const environmentRevisions = new Map<EnvironmentId, number>();
  let generation = 0;
  let hydration: Promise<void> | undefined;
  let clearing: Promise<void> | undefined;
  const pending = new Set<Promise<void>>();

  const persist = (operation: () => Promise<void>) => {
    const task: Promise<void> = operation()
      .catch(() => {})
      .finally(() => pending.delete(task));
    pending.add(task);
  };

  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    persist(() => input.storage.remove(key, entry));
  };

  const trim = () => {
    let bytes = 0;
    for (const entry of entries.values()) bytes += entry.dataUrl.length;
    while (
      entries.size > PROJECT_FAVICON_CACHE_MAX_ENTRIES ||
      bytes > PROJECT_FAVICON_CACHE_MAX_BYTES
    ) {
      const oldest = entries.entries().next().value;
      if (!oldest) break;
      bytes -= oldest[1].dataUrl.length;
      remove(oldest[0]);
    }
  };

  const hydrate = () =>
    (hydration ??= (async () => {
      const records = await input.storage.list();
      const loaded = [...entries];
      for (const record of records) {
        const entry = decodeEntry(record);
        if (Option.isSome(entry)) {
          entries.set(keyFor(entry.value, entry.value.appearance), entry.value);
        }
      }
      // Icons loaded while storage was failing are newer than their saved copies.
      for (const [key] of loaded) entries.delete(key);
      for (const [key, entry] of loaded) entries.set(key, entry);
      trim();
    })().catch(() => (hydration = undefined)));

  const peek = (target: ThemedProjectFaviconTarget): ProjectFaviconImage | null => {
    const { appearance } = target;
    const entry = entries.get(keyFor(target, appearance)) ?? entries.get(keyFor(target));
    return entry ? { url: entry.dataUrl, tile: entry.tileIn === appearance } : null;
  };

  const resolve = async (
    target: ThemedProjectFaviconTarget,
    source: ProjectFaviconSource | null,
    signal: AbortSignal,
  ): Promise<ProjectFaviconImage | null> => {
    // From before the wait: another clear can come during it, and holds for this icon too.
    const startGeneration = generation;
    const startRevision = environmentRevisions.get(target.environmentId) ?? 0;
    const isCleared = () =>
      startGeneration !== generation ||
      startRevision !== (environmentRevisions.get(target.environmentId) ?? 0);
    while (clearing) await clearing;
    await hydrate();
    if (isCleared()) {
      // The clear waits for the same read, and only then removes what it brought.
      while (clearing) await clearing;
      return peek(target);
    }
    if (signal.aborted || source === null) return peek(target);
    const { appearance } = target;
    const { url, tileIn, isThemed } = source;
    const tile = tileIn === appearance;
    const key = keyFor(target, isThemed ? appearance : undefined);
    if (isProjectFaviconFallbackUrl(url)) {
      for (const theme of [undefined, "light", "dark"] as const) remove(keyFor(target, theme));
      return null;
    }
    // The project no longer ships an image for this theme.
    if (!isThemed) remove(keyFor(target, appearance));
    const revision = getProjectFaviconCacheKey(target.environmentId, target.cwd, url);
    const save = (dataUrl: string) => {
      const entry: ProjectFaviconEntry = {
        environmentId: target.environmentId,
        cwd: target.cwd,
        faviconPath: target.faviconPath || null,
        revision,
        dataUrl,
        ...(isThemed ? { appearance } : {}),
        ...(tileIn ? { tileIn } : {}),
      };
      entries.set(key, entry);
      persist(() => input.storage.put(key, entry));
    };
    const cached = entries.get(key);
    if (cached) {
      entries.delete(key);
      entries.set(key, cached);
      if (cached.revision === revision) {
        if (cached.tileIn !== tileIn) save(cached.dataUrl);
        return { url: cached.dataUrl, tile };
      }
    }
    try {
      const dataUrl = await input.load(url, signal);
      if (signal.aborted || isCleared()) return peek(target);
      if (isImageDataUrl(dataUrl)) {
        save(dataUrl);
        trim();
        return { url: dataUrl, tile };
      }
      if (cached && entries.get(key) === cached) remove(key);
      return { url, tile };
    } catch {}
    return peek(target) ?? { url, tile };
  };

  const flush = async () => {
    await Promise.all(pending);
  };

  // A download that started before the clear sees the revision change and is discarded;
  // one that starts during the clear waits for it, so it cannot repopulate storage.
  const clear = async (environmentId?: EnvironmentId) => {
    if (environmentId === undefined) generation += 1;
    else
      environmentRevisions.set(environmentId, (environmentRevisions.get(environmentId) ?? 0) + 1);
    const previous = clearing;
    const task = (async () => {
      await previous;
      await hydrate();
      for (const [key, entry] of entries) {
        if (environmentId === undefined || entry.environmentId === environmentId) remove(key);
      }
      await flush();
    })().finally(() => {
      if (clearing === task) clearing = undefined;
    });
    clearing = task;
    await task;
  };

  return {
    hydrate,
    peek,
    resolve,
    clearEnvironment: (environmentId: EnvironmentId) => clear(environmentId),
    clearAll: () => clear(),
    flush,
  };
}

export type ProjectFaviconCache = ReturnType<typeof createProjectFaviconCache>;
