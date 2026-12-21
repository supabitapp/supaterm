import { parse, stringify } from "yaml";
import { INSTALLER_HOST, parseInstaller, RELEASES_URL } from "./installer.ts";
import { publishedRelease } from "./release.ts";

const feedPath = /^\/updates\/((latest|nightly)(?:-mac|-linux(?:-arm64)?)?\.yml)$/;

export async function updateManifest(path: string, bucket: R2Bucket) {
  const [, file, channel] = feedPath.exec(path) ?? [];
  if (!file) return new Response(null, { status: 404 });

  const key = `https://${INSTALLER_HOST}/feed-cache${path}`;
  const cached = await caches.default.match(key);
  const body = cached ? cached.body : await buildManifest(file, channel === "nightly", bucket);
  if (!cached) {
    await caches.default.put(
      key,
      new Response(body, {
        headers: { "Cache-Control": "public, max-age=60" },
      }),
    );
  }
  return new Response(body, {
    headers: { "Content-Type": "application/yaml", "Cache-Control": "no-store" },
  });
}

async function buildManifest(file: string, nightly: boolean, bucket: R2Bucket) {
  let tag: string | undefined;
  let notes: string | undefined;
  if (nightly) {
    const pointer = await fetch(`${RELEASES_URL}/download/update-feed/nightly.json`);
    if (!pointer.ok) throw new Error(`Nightly pointer returned ${pointer.status}`);
    const release = await pointer.json<{ tag_name: string; body: string }>();
    if (!/^v\d+\.\d+\.\d+-nightly\.\d+\.\d+$/.test(release.tag_name)) {
      throw new Error("Invalid nightly release tag");
    }
    tag = release.tag_name;
    notes = release.body;
  }

  const source = tag ? `download/${tag}` : "latest/download";
  const response = await fetch(`${RELEASES_URL}/${source}/${file}`);
  if (!response.ok) throw new Error(`Release manifest returned ${response.status}`);
  const manifest = parse(await response.text()) as {
    version: string;
    files?: { url: string; sha512: string }[];
    path?: string;
    releaseNotes?: string;
  };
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
    notes = release?.notes;
  }
  if (notes) manifest.releaseNotes ??= notes;
  return stringify(manifest, { lineWidth: 0, compat: "yaml-1.1" });
}
