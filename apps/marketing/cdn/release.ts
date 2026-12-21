import { RELEASES_API_URL } from "./installer.ts";

interface Release {
  notes: string;
  digests: Record<string, string | null>;
}

export async function publishedRelease(bucket: R2Bucket, tag: string, releaseKey: string) {
  const key = `${releaseKey}/release.json`;
  const cached = await bucket.get(key);
  if (cached && Date.now() - cached.uploaded.getTime() < 300_000) return cached.json<Release>();

  const response = await fetch(`${RELEASES_API_URL}/tags/${tag}`, {
    headers: { "User-Agent": "supaterm-cdn" },
  });
  if (response.status === 404) return;
  if (!response.ok) return cached?.json<Release>();
  const { body, assets } = await response.json<{
    body: string;
    assets: { name: string; digest: string | null }[];
  }>();
  const release = {
    notes: body,
    digests: Object.fromEntries(assets.map((asset) => [asset.name, asset.digest])),
  };
  await bucket.put(key, JSON.stringify(release));
  return release;
}
