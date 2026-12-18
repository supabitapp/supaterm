export const BRAND_ASSET_PATHS = {
  developmentIconComposerProject: "assets/dev/app-icon.icon",
  developmentIosIconPng: "assets/dev/blueprint-ios-1024.png",
  developmentUniversalIconPng: "assets/dev/blueprint-universal-1024.png",

  productionIconComposerProject: "assets/prod/app-icon.icon",
  productionIosIconPng: "assets/prod/black-ios-1024.png",
  productionMacIconPng: "assets/prod/black-macos-1024.png",
  productionLinuxIconPng: "assets/prod/black-universal-1024.png",
  productionWindowsIconIco: "assets/prod/supaterm-black-windows.ico",
  productionWebFaviconIco: "assets/prod/supaterm-black-web-favicon.ico",
  productionWebFavicon16Png: "assets/prod/supaterm-black-web-favicon-16x16.png",
  productionWebFavicon32Png: "assets/prod/supaterm-black-web-favicon-32x32.png",
  productionWebAppleTouchIconPng: "assets/prod/supaterm-black-web-apple-touch-180.png",
  productionWebIcon192Png: "assets/prod/supaterm-black-web-icon-192x192.png",
  productionWebIcon512Png: "assets/prod/supaterm-black-web-icon-512x512.png",

  nightlyIconComposerProject: "assets/nightly/app-icon.icon",
  nightlyIosIconPng: "assets/nightly/nightly-ios-1024.png",
  nightlyMacIconPng: "assets/nightly/nightly-macos-1024.png",
  nightlyLinuxIconPng: "assets/nightly/nightly-universal-1024.png",
  nightlyWindowsIconIco: "assets/nightly/nightly-windows.ico",
  nightlyWebFaviconIco: "assets/nightly/nightly-web-favicon.ico",
  nightlyWebFavicon16Png: "assets/nightly/nightly-web-favicon-16x16.png",
  nightlyWebFavicon32Png: "assets/nightly/nightly-web-favicon-32x32.png",
  nightlyWebAppleTouchIconPng: "assets/nightly/nightly-web-apple-touch-180.png",
  nightlyWebIcon192Png: "assets/nightly/nightly-web-icon-192x192.png",
  nightlyWebIcon512Png: "assets/nightly/nightly-web-icon-512x512.png",

  developmentDesktopIconPng: "assets/dev/blueprint-macos-1024.png",
  developmentWindowsIconIco: "assets/dev/blueprint-windows.ico",
  developmentWebFaviconIco: "assets/dev/blueprint-web-favicon.ico",
  developmentWebFavicon16Png: "assets/dev/blueprint-web-favicon-16x16.png",
  developmentWebFavicon32Png: "assets/dev/blueprint-web-favicon-32x32.png",
  developmentWebAppleTouchIconPng: "assets/dev/blueprint-web-apple-touch-180.png",
  developmentWebIcon192Png: "assets/dev/blueprint-web-icon-192x192.png",
  developmentWebIcon512Png: "assets/dev/blueprint-web-icon-512x512.png",

  productionWebBoltSvg: "assets/prod/supaterm-black-web-bolt.svg",
  nightlyWebBoltSvg: "assets/nightly/nightly-web-bolt.svg",
  developmentWebBoltSvg: "assets/dev/blueprint-web-bolt.svg",
  productionBoltPng: "assets/prod/supaterm-black-bolt-96.png",
  nightlyBoltPng: "assets/nightly/nightly-bolt-96.png",
  developmentBoltPng: "assets/dev/blueprint-bolt-96.png",
  productionSplashBoltLightPng: "assets/prod/supaterm-black-bolt-splash-light-1024.png",
  productionSplashBoltDarkPng: "assets/prod/supaterm-black-bolt-splash-dark-1024.png",
  nightlySplashBoltLightPng: "assets/nightly/nightly-bolt-splash-light-1024.png",
  nightlySplashBoltDarkPng: "assets/nightly/nightly-bolt-splash-dark-1024.png",
  developmentSplashBoltLightPng: "assets/dev/blueprint-bolt-splash-light-1024.png",
  developmentSplashBoltDarkPng: "assets/dev/blueprint-bolt-splash-dark-1024.png",
} as const;

export type WebAssetBrand = "development" | "nightly" | "production";

type WebAssetChannel = "latest" | "nightly";

export function resolveWebAssetBrandForChannel(channel: WebAssetChannel): WebAssetBrand {
  return channel === "nightly" ? "nightly" : "production";
}

export interface IconOverride {
  readonly sourceRelativePath: string;
  readonly targetRelativePath: string;
}

const WEB_ICON_TARGET_FILENAMES = {
  faviconIco: "favicon.ico",
  favicon16Png: "favicon-16x16.png",
  favicon32Png: "favicon-32x32.png",
  appleTouchIconPng: "apple-touch-icon.png",
  icon192Png: "icon-192x192.png",
  icon512Png: "icon-512x512.png",
  boltSvg: "bolt.svg",
} as const;

const WEB_ICON_SOURCE_PATHS_BY_BRAND = {
  development: {
    faviconIco: BRAND_ASSET_PATHS.developmentWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.developmentWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.developmentWebIcon512Png,
    boltSvg: BRAND_ASSET_PATHS.developmentWebBoltSvg,
  },
  nightly: {
    faviconIco: BRAND_ASSET_PATHS.nightlyWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
    boltSvg: BRAND_ASSET_PATHS.nightlyWebBoltSvg,
  },
  production: {
    faviconIco: BRAND_ASSET_PATHS.productionWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.productionWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.productionWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.productionWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.productionWebIcon512Png,
    boltSvg: BRAND_ASSET_PATHS.productionWebBoltSvg,
  },
} as const satisfies Record<WebAssetBrand, Record<keyof typeof WEB_ICON_TARGET_FILENAMES, string>>;

export function resolveWebIconOverrides(
  brand: WebAssetBrand,
  targetDirectory: string,
): ReadonlyArray<IconOverride> {
  const sourcePaths = WEB_ICON_SOURCE_PATHS_BY_BRAND[brand];
  return Object.entries(WEB_ICON_TARGET_FILENAMES).map(([icon, fileName]) => ({
    sourceRelativePath: sourcePaths[icon as keyof typeof WEB_ICON_TARGET_FILENAMES],
    targetRelativePath: `${targetDirectory}/${fileName}`,
  }));
}

export const DEVELOPMENT_ICON_OVERRIDES = resolveWebIconOverrides("development", "dist/client");

export const DEVELOPMENT_PUBLIC_ICON_OVERRIDES = resolveWebIconOverrides(
  "development",
  "apps/web/public",
);
