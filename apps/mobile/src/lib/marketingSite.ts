const DEFAULT_MARKETING_SITE_URL = "https://supaterm.com";

function resolveMarketingSiteUrl(override: string | undefined): URL {
  try {
    const url = new URL(override?.trim() || DEFAULT_MARKETING_SITE_URL);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return new URL(DEFAULT_MARKETING_SITE_URL);
    }

    url.search = "";
    url.hash = "";
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
    return url;
  } catch {
    return new URL(DEFAULT_MARKETING_SITE_URL);
  }
}

const MARKETING_SITE_URL = resolveMarketingSiteUrl(process.env.EXPO_PUBLIC_MARKETING_SITE_URL);

/** A page of the website, which `EXPO_PUBLIC_MARKETING_SITE_URL` can point at another host. */
export function marketingSiteUrl(path: string): string {
  return new URL(path, MARKETING_SITE_URL).toString();
}
