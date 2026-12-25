import { parseInstaller } from "./installer.ts";
import { publishedRelease } from "./release.ts";
import { updateManifest } from "./updates.ts";

type Installer = NonNullable<ReturnType<typeof parseInstaller>>;

async function publishedDigest(bucket: R2Bucket, { tag, name, releaseKey }: Installer) {
  const release = await publishedRelease(bucket, tag, releaseKey);
  return /^sha256:([a-f0-9]{64})$/.exec(release?.digests[name] ?? "")?.[1];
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
    if (!installer) {
      try {
        return await updateManifest(
          pathname,
          INSTALLERS,
          request.headers.get("X-Supaterm-Version"),
        );
      } catch (error) {
        console.error("Update feed failed", pathname, error);
        return new Response("Release temporarily unavailable. Please try again.", {
          status: 502,
          headers: { "Cache-Control": "no-store" },
        });
      }
    }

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
