import {
  INSTALLER_HOST,
  parseInstaller,
  RELEASES_API_URL,
  RELEASES_URL,
} from "../../cdn/installer";

export { RELEASES_URL };
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;

const LATEST_API_URL = `${RELEASES_API_URL}/latest`;
// GitHub's latest endpoint excludes prereleases; the newest nightly comes from the ordered release list.
const LIST_API_URL = `${RELEASES_API_URL}?per_page=10`;

export type ReleaseChannel = "stable" | "nightly";

interface ReleaseAsset {
  digest?: string | null;
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: ReleaseAsset[];
}

export function installerUrl(release: Release, suffix: string) {
  const asset = release.assets?.find((asset) => asset.name.endsWith(`-${suffix}`));
  if (!asset) return;
  const path = `/${release.tag_name}/${asset.name}`;
  const sha256 = asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : null;
  return sha256 && parseInstaller(path, sha256)
    ? `https://${INSTALLER_HOST}${path}?sha256=${sha256}`
    : asset.browser_download_url;
}

function cacheKey(channel: ReleaseChannel) {
  return `supaterm-${channel}-release`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
  return response.json();
}

async function fetchStable(): Promise<Release> {
  return fetchJson(LATEST_API_URL);
}

async function fetchNightly(): Promise<Release> {
  const list = await fetchJson<Release[]>(LIST_API_URL);
  const nightly = Array.isArray(list)
    ? list.find((release) => release.tag_name?.includes("-nightly."))
    : undefined;
  if (!nightly) throw new Error("No nightly release in the latest page");
  return nightly;
}

export async function fetchLatestRelease(channel: ReleaseChannel = "stable"): Promise<Release> {
  const key = cacheKey(channel);
  let cached: string | null = null;
  try {
    cached = sessionStorage.getItem(key);
  } catch {}
  if (cached) return JSON.parse(cached);

  const data = channel === "nightly" ? await fetchNightly() : await fetchStable();

  if (data?.assets) {
    try {
      sessionStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }

  return data;
}

// A load superseded by a newer one resolves undefined, even for the same channel.
export function createLatestReleaseLoader() {
  let latest = 0;
  return async (channel: ReleaseChannel): Promise<Release | undefined> => {
    const load = ++latest;
    try {
      const release = await fetchLatestRelease(channel);
      return load === latest ? release : undefined;
    } catch (error) {
      if (load === latest) throw error;
    }
  };
}
