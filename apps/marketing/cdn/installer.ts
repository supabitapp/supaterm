const REPO = "supabitapp/supaterm";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const RELEASES_API_URL = `https://api.github.com/repos/${REPO}/releases`;
export const INSTALLER_HOST = "cdn.supaterm.com";

const installerPath =
  /^\/(v\d+\.\d+\.\d+(-nightly\.\d+\.\d+)?)\/(supaterm-[\w.-]+\.(?:dmg|exe|deb|AppImage))$/;

export function parseInstaller(path: string, sha256: string | null) {
  const match = installerPath.exec(path);
  if (!match || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return;
  const [, tag, nightly, name] = match;
  return {
    tag,
    name,
    sha256,
    key: `${nightly ? "nightly" : "stable"}${path}/${sha256}`,
    origin: `${RELEASES_URL}/download${path}`,
  };
}
