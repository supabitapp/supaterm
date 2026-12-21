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
import { publishedRelease } from "./release.ts";

interface UpdateManifest extends ReleaseInfo {
  files: { url: string; sha512: string }[];
  path?: string;
  releaseNotes?: string | { version: string; note: string }[];
}

const feedPath = /^\/updates\/((?:latest|nightly)(?:-mac|-linux(?:-arm64)?)?\.yml)$/;

export async function updateManifest(path: string, bucket: R2Bucket) {
  const website = websiteFeed(path);
  const file = website?.file ?? feedPath.exec(path)?.[1];
  if (!file) return new Response(null, { status: 404 });

  const key = `https://${INSTALLER_HOST}/feed-cache/updates/${file}`;
  const cached = await caches.default.match(key);
  const body = cached
    ? await cached.text()
    : await buildManifest(file, file.startsWith("nightly"), bucket);
  if (!cached) {
    await caches.default.put(
      key,
      new Response(body, {
        headers: { "Cache-Control": "public, max-age=60" },
      }),
    );
  }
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
  const response = await fetch(`${RELEASES_URL}.atom`);
  if (!response.ok) throw new Error(`Release feed returned ${response.status}`);
  const parser = new XMLParser({ isArray: (name) => name === "entry", parseTagValue: false });
  const { feed } = parser.parse(await response.text()) as {
    feed: { entry: { id: string; content: string }[] };
  };
  return new Map(feed.entry.map(({ id, content }) => [id.slice(id.lastIndexOf("/") + 1), content]));
}

async function nightlyReleases() {
  const [pointer, notes] = await Promise.all([
    fetch(`${RELEASES_URL}/download/update-feed/nightly.json`),
    recentNotes().catch(() => new Map<string, string>()),
  ]);
  if (!pointer.ok) throw new Error(`Nightly pointer returned ${pointer.status}`);
  const release = await pointer.json<{ tag_name: string; body: string }>();
  if (!nightlyTag.test(release.tag_name)) throw new Error("Invalid nightly release tag");
  notes.set(release.tag_name, release.body);
  return [...notes]
    .filter(([tag]) => nightlyTag.test(tag))
    .sort(([a], [b]) => compareSemverVersions(b, a))
    .map(([tag, note]) => ({ version: tag.slice(1), note }));
}

async function buildManifest(file: string, nightly: boolean, bucket: R2Bucket) {
  const releases = nightly ? await nightlyReleases() : undefined;
  const tag = releases ? `v${releases[0]!.version}` : undefined;
  const source = tag ? `download/${tag}` : "latest/download";
  const response = await fetch(`${RELEASES_URL}/${source}/${file}`);
  if (!response.ok) throw new Error(`Release manifest returned ${response.status}`);
  const manifest = parse(await response.text()) as UpdateManifest;
  if (tag ? tag !== `v${manifest.version}` : !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error("Release version does not match the requested channel");
  }
  const assetUrl = (name: string) => {
    const asset = `/v${manifest.version}/${name}`;
    if (!parseInstaller(asset, null)) throw new Error("Invalid update asset");
    return `https://${INSTALLER_HOST}${asset}`;
  };
  if (!manifest.files?.length) throw new Error("Missing update files");
  for (const entry of manifest.files) {
    if (!entry.sha512) throw new Error("Missing update checksum");
    entry.url = assetUrl(entry.url);
  }
  if (manifest.path) manifest.path = assetUrl(manifest.path);
  if (!tag && !manifest.releaseNotes) {
    const stableTag = `v${manifest.version}`;
    const release = await publishedRelease(bucket, stableTag, `stable/${stableTag}`);
    const notes =
      release?.notes ??
      (await recentNotes()
        .then((entries) => entries.get(stableTag))
        .catch(() => undefined));
    if (notes) manifest.releaseNotes = notes;
  }
  if (releases) manifest.releaseNotes ??= releases;
  return stringify(manifest, { lineWidth: 0, compat: "yaml-1.1" });
}
