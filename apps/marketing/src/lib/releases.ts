import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from "./site";

export function deviceDownload(userAgent: string, maxTouchPoints: number) {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Mac/i.test(userAgent) && maxTouchPoints > 1)) {
    return { label: "Get for iOS", store: IOS_APP_STORE_URL };
  }
  if (/Android/i.test(userAgent)) {
    return { label: "Get for Android", store: ANDROID_PLAY_STORE_URL };
  }
  if (/Win/i.test(userAgent)) {
    return { label: "Download for Windows", suffixes: ["-x64.exe"] };
  }
  if (/Mac/i.test(userAgent)) {
    return { label: "Download for macOS", suffixes: ["-installer.dmg", "-arm64.dmg"] };
  }
  if (/Linux/i.test(userAgent)) {
    const arch = /aarch64|arm64/i.test(userAgent) ? "arm64" : "x86_64";
    return { label: "Download for Linux", suffixes: [`-${arch}.AppImage`] };
  }
  return null;
}

const REPO = "supabitapp/supaterm";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;

const LATEST_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
// GitHub's latest endpoint excludes prereleases; the newest nightly comes from the ordered release list.
const LIST_API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=10`;

export type ReleaseChannel = "stable" | "nightly";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: ReleaseAsset[];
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
