import { RELEASES_API_URL } from "./installer.ts";

interface Release {
  notes: string;
  digests: Record<string, string | null>;
}

export async function fetchPublished(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "supaterm-cdn" },
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404 || response.status === 410) return;
  if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${url}`);
  return response;
}

async function fetchRelease(tag: string) {
  const response = await fetchPublished(`${RELEASES_API_URL}/tags/${tag}`);
  if (!response) return;
  const { body, assets } = await response.json<{
    body: string;
    assets: { name: string; digest: string | null }[];
  }>();
  return {
    notes: body,
    digests: Object.fromEntries(assets.map((asset) => [asset.name, asset.digest])),
  };
}

export async function publishedRelease(bucket: R2Bucket, tag: string, releaseKey: string) {
  const key = `${releaseKey}/release.json`;
  const cached = await bucket.get(key).catch(() => null);
  if (cached && Date.now() - cached.uploaded.getTime() < 300_000) return cached.json<Release>();

  let release;
  try {
    release = await fetchRelease(tag);
  } catch {
    return cached?.json<Release>();
  }
  if (release) {
    await bucket.put(key, JSON.stringify(release)).catch((error) => {
      console.warn("Release cache write failed", tag, error);
    });
  }
  return release;
}
