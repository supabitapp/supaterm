import { compareSemverVersions } from "@supaterm/shared/semver";
import { XMLParser } from "fast-xml-parser";
import { parse, stringify } from "yaml";
import {
  INSTALLER_HOST,
  parseInstaller,
  RELEASES_URL,
  websiteFeed,
  type ReleaseInfo,
} from "./installer.ts";
import { fetchPublished, publishedRelease } from "./release.ts";

type NightlyRelease = { version: string; note: string };

interface UpdateManifest extends ReleaseInfo {
  files: { url: string; sha512: string }[];
  path?: string;
  releaseNotes?: string | NightlyRelease[];
}

// Mac apps before this version install only builds signed by the original Apple team. Releases
// signed by its successor name their own manifest after that team, and `<channel>-mac.yml` keeps
// describing the last build the older apps accept.
const FIRST_VERSION_ACCEPTING_SUCCESSOR = "26.12.5-nightly.20261223.437";
const SUCCESSOR_TEAM_ID = "48P5P2982K";

const feedPath = /^\/updates\/((?:latest|nightly)(?:-mac|-linux(?:-arm64)?)?\.yml)$/;

export async function updateManifest(
  path: string,
  bucket: R2Bucket,
  appVersion: string | null = null,
) {
  const website = websiteFeed(path);
  const file = website?.file ?? feedPath.exec(path)?.[1];
  if (!file) return new Response(null, { status: 404 });

  const acceptsSuccessor =
    website !== undefined ||
    (appVersion !== null &&
      compareSemverVersions(appVersion, FIRST_VERSION_ACCEPTING_SUCCESSOR) >= 0);
  const names =
    file.endsWith("-mac.yml") && acceptsSuccessor
      ? [file.replace(".yml", `-${SUCCESSOR_TEAM_ID}.yml`), file]
      : [file];
  const body = await loadManifest(names, bucket);
  if (!website) {
    return new Response(body, {
      headers: { "Content-Type": "application/yaml", "Cache-Control": "no-store" },
    });
  }

  const { version, releaseDate, files } = parse(body) as UpdateManifest;
  if (website.asset === "release.json") {
    return Response.json(
      { version, releaseDate },
      {
        headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      },
    );
  }
  const installer = files.find(({ url }) => url.endsWith(`-${website.asset}`));
  if (!installer) return new Response("Installer unavailable", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: installer.url, "Cache-Control": "no-store" },
  });
}

const nightlyTag = /^v\d+\.\d+\.\d+-nightly\.\d+\.\d+$/;

async function recentNotes() {
  const response = await fetchPublished(`${RELEASES_URL}.atom`);
  if (!response) throw new Error("Release feed unavailable");
  const parser = new XMLParser({ isArray: (name) => name === "entry", parseTagValue: false });
  const { feed } = parser.parse(await response.text()) as {
    feed: { entry: { id: string; content: string }[] };
  };
  return new Map(feed.entry.map(({ id, content }) => [id.slice(id.lastIndexOf("/") + 1), content]));
}

async function nightlyPointer() {
  const response = await fetchPublished(`${RELEASES_URL}/download/update-feed/nightly.json`);
  if (!response) return;
  const release = await response.json<{ tag_name: string; body: string }>();
  if (!nightlyTag.test(release.tag_name)) throw new Error("Invalid nightly release tag");
  return release;
}

async function nightlyReleases(lastServed: string | null | undefined) {
  const [pointer, notes] = await Promise.all([
    nightlyPointer().catch(() => undefined),
    recentNotes().catch(() => new Map<string, string>(lastServed ? [[`v${lastServed}`, ""]] : [])),
  ]);
  if (pointer) notes.set(pointer.tag_name, pointer.body);
  return [...notes]
    .filter(([tag]) => nightlyTag.test(tag))
    .sort(([a], [b]) => compareSemverVersions(b, a))
    .map(([tag, note]) => ({ version: tag.slice(1), note }));
}

async function fetchFirst(baseUrl: string, names: string[]) {
  for (const name of names) {
    const response = await fetchPublished(`${baseUrl}/${name}`);
    if (response) return response;
  }
}

async function fetchManifest(names: string[], releases: NightlyRelease[] | undefined) {
  if (!releases) return fetchFirst(`${RELEASES_URL}/latest/download`, names);
  while (releases.length) {
    const response = await fetchFirst(`${RELEASES_URL}/download/v${releases[0]!.version}`, names);
    if (response) return response;
    releases.shift();
  }
}

/** Reads the first of `names` that the newest release has. */
async function loadManifest(names: string[], bucket: R2Bucket) {
  const file = names[0]!;
  const key = `https://${INSTALLER_HOST}/feed-cache/updates/${file}`;
  const cache = caches.default;
  const cached = await cache.match(key).catch(() => undefined);
  if (cached && Date.now() - Number(cached.headers.get("X-Refreshed-At")) < 60_000) {
    return cached.text();
  }

  const version = cached?.headers.get("X-Nightly-Version");
  const releases = file.startsWith("nightly") ? await nightlyReleases(version) : undefined;
  let body;
  try {
    const response = await fetchManifest(names, releases);
    if (response) body = await buildManifest(await response.text(), releases, bucket);
  } catch (error) {
    if (!cached) throw error;
    if (!releases || releases.some((release) => release.version === version)) {
      console.warn("Serving cached update feed after refresh failed", file, error);
      return cached.text();
    }
  }
  if (!body) {
    if (cached) await cache.delete(key).catch(() => {});
    throw new Error("No published release manifest");
  }
  try {
    await cache.put(
      key,
      new Response(body, {
        headers: {
          "Cache-Control": "public, max-age=3600",
          "X-Refreshed-At": String(Date.now()),
          ...(releases && { "X-Nightly-Version": releases[0]!.version }),
        },
      }),
    );
  } catch (error) {
    console.warn("Update cache write failed", file, error);
  }
  return body;
}

async function buildManifest(
  yaml: string,
  releases: NightlyRelease[] | undefined,
  bucket: R2Bucket,
) {
  const manifest = parse(yaml) as UpdateManifest;
  // A manifest carried forward from an earlier release links to that release's assets.
  const earlierRelease = `../v${manifest.version}/`;
  const carriedForward = manifest.files?.[0]?.url.startsWith(earlierRelease);
  const matchesChannel = releases
    ? nightlyTag.test(`v${manifest.version}`) &&
      (carriedForward || releases[0]!.version === manifest.version)
    : /^\d+\.\d+\.\d+$/.test(manifest.version);
  if (!matchesChannel) throw new Error("Release version does not match the requested channel");
  const assetUrl = (name: string) => {
    const asset = `/v${manifest.version}/${name.replace(earlierRelease, "")}`;
    if (!parseInstaller(asset, null)) throw new Error("Invalid update asset");
    return `https://${INSTALLER_HOST}${asset}`;
  };
  if (!manifest.files?.length) throw new Error("Missing update files");
  for (const entry of manifest.files) {
    if (!entry.sha512) throw new Error("Missing update checksum");
    entry.url = assetUrl(entry.url);
  }
  if (manifest.path) manifest.path = assetUrl(manifest.path);
  if (!releases && !manifest.releaseNotes) {
    const stableTag = `v${manifest.version}`;
    const release = await publishedRelease(bucket, stableTag, `stable/${stableTag}`).catch(
      () => undefined,
    );
    const notes =
      release?.notes ??
      (await recentNotes()
        .then((entries) => entries.get(stableTag))
        .catch(() => undefined));
    if (notes) manifest.releaseNotes = notes;
  }
  if (releases) {
    manifest.releaseNotes ??= releases.filter(
      ({ version }) => compareSemverVersions(version, manifest.version) <= 0,
    );
  }
  return stringify(manifest, { lineWidth: 0, compat: "yaml-1.1" });
}
