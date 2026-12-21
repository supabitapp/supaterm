import {
  INSTALLER_HOST,
  RELEASES_URL,
  type InstallerAsset,
  type ReleaseInfo,
} from "../../cdn/installer";

export { RELEASES_URL };
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;
export type ReleaseChannel = "stable" | "nightly";

export function releaseUrl(channel: ReleaseChannel, asset: InstallerAsset | "release.json") {
  return `https://${INSTALLER_HOST}/${channel === "stable" ? "latest" : "nightly"}/${asset}`;
}

export function createLatestReleaseLoader() {
  let latest = 0;
  return async (channel: ReleaseChannel): Promise<ReleaseInfo | undefined> => {
    const load = ++latest;
    try {
      const response = await fetch(releaseUrl(channel, "release.json"));
      if (!response.ok) throw new Error(`Release metadata returned ${response.status}`);
      const release = (await response.json()) as ReleaseInfo;
      return load === latest ? release : undefined;
    } catch (error) {
      if (load === latest) throw error;
    }
  };
}
