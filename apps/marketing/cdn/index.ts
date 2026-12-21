import { parseInstaller, RELEASES_API_URL } from "./installer.ts";

type Installer = NonNullable<ReturnType<typeof parseInstaller>>;

async function publishedDigest(bucket: R2Bucket, { tag, name, releaseKey }: Installer) {
  const key = `${releaseKey}/digests.json`;
  const cached = await bucket.get(key);
  let digests = await cached?.json<Record<string, string | null>>();
  if (!cached || Date.now() - cached.uploaded.getTime() > 300_000) {
    const metadata = await fetch(`${RELEASES_API_URL}/tags/${tag}`, {
      headers: { "User-Agent": "supaterm-cdn" },
    });
    if (metadata.status === 404) return;
    if (metadata.ok) {
      const release = await metadata.json<{ assets: { name: string; digest: string | null }[] }>();
      digests = Object.fromEntries(release.assets.map((asset) => [asset.name, asset.digest]));
      await bucket.put(key, JSON.stringify(digests));
    }
  }
  return /^sha256:([a-f0-9]{64})$/.exec(digests?.[name] ?? "")?.[1];
}

async function cachedAsset(bucket: R2Bucket, installer: Installer) {
  const sha256 = installer.sha256 ?? (await publishedDigest(bucket, installer));
  if (!sha256) return;
  const key = `${installer.releaseKey}/${installer.name}/${sha256}`;
  let object = await bucket.get(key);
  if (!object) {
    if (installer.sha256 && (await publishedDigest(bucket, installer)) !== sha256) return;
    const response = await fetch(installer.origin);
    if (response.status !== 200 || !response.body) return;
    await bucket.put(key, response.body, { sha256 });
    object = await bucket.get(key);
  }
  if (object) return { object, sha256 };
}

export default {
  async fetch(request: Request, { INSTALLERS }: { INSTALLERS: R2Bucket }) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const { pathname, searchParams } = new URL(request.url);
    const installer = parseInstaller(pathname, searchParams.get("sha256"));
    if (!installer) return new Response(null, { status: 404 });

    const { origin, name } = installer;
    try {
      const cached = await cachedAsset(INSTALLERS, installer);
      if (cached) {
        const { object, sha256 } = cached;
        return new Response(object.body, {
          headers: {
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600, no-transform",
            "Content-Disposition": `attachment; filename="${name}"`,
            "Content-Length": String(object.size),
            "Content-Type": "application/octet-stream",
            ETag: `"${sha256}"`,
          },
        });
      }
    } catch (error) {
      console.error("Installer cache failed", pathname, error);
    }
    return new Response(null, {
      status: 302,
      headers: { Location: origin, "Cache-Control": "no-store" },
    });
  },
};
