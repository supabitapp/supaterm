import { parseInstaller, RELEASES_API_URL } from "./installer.ts";

async function fill(bucket: R2Bucket, installer: NonNullable<ReturnType<typeof parseInstaller>>) {
  const { tag, name, sha256, origin, key } = installer;
  const metadata = await fetch(`${RELEASES_API_URL}/tags/${tag}`, {
    headers: { "User-Agent": "supaterm-cdn" },
  });
  if (!metadata.ok) return;
  const release = await metadata.json<{ assets: { name: string; digest: string | null }[] }>();
  if (!release.assets.some((asset) => asset.name === name && asset.digest === `sha256:${sha256}`))
    return;

  const response = await fetch(origin);
  if (response.status !== 200 || !response.body) return;
  await bucket.put(key, response.body, { sha256 });
  return bucket.get(key);
}

export default {
  async fetch(request: Request, { INSTALLERS }: { INSTALLERS: R2Bucket }) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const { pathname, searchParams } = new URL(request.url);
    const installer = parseInstaller(pathname, searchParams.get("sha256"));
    if (!installer) return new Response(null, { status: 404 });

    const { key, origin, name, sha256 } = installer;
    try {
      const object = (await INSTALLERS.get(key)) ?? (await fill(INSTALLERS, installer));
      if (object) {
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
