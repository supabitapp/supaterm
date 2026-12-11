import {
  MOBILE_DEFAULT_THEME_ID,
  MOBILE_THEME_IDS,
  type MobileThemeId,
} from "@supaterm/shared/themePalettes";

import { SHOWCASE_SCENES, type ShowcaseScene } from "./mobile-showcase-environment.ts";
import type { ShowcaseFrame, ShowcaseSlide } from "./mobile-showcase-frame.ts";

export { SHOWCASE_SCENES };
export type { ShowcaseScene };

export type ShowcaseAppearance = "light" | "dark";

export const SHOWCASE_THEMES = MOBILE_THEME_IDS;
export const DEFAULT_SHOWCASE_THEME = MOBILE_DEFAULT_THEME_ID;
export type ShowcaseTheme = MobileThemeId;

export type ShowcaseStoreAssetSpec = {
  readonly directory: string;
  readonly width: number;
  readonly height: number;
  readonly minimumUploadCount: number;
  readonly maximumUploadCount: number;
  readonly maximumFileSizeBytes?: number;
} & (
  | { readonly store: "apple" }
  | {
      readonly store: "google-play";
      readonly screenshotType: "phoneScreenshots" | "sevenInchScreenshots" | "tenInchScreenshots";
    }
);

export interface ShowcaseIosDevice {
  readonly id: string;
  readonly platform: "ios";
  readonly simulator: string;
  readonly simulatorDeviceType?: string;
  readonly frame: ShowcaseFrame;
  readonly appearance: ShowcaseAppearance;
  readonly theme: ShowcaseTheme;
  readonly orientation?: "portrait" | "landscape";
  readonly fold?: "closed" | "open";
  readonly scenes: ReadonlyArray<ShowcaseScene>;
  readonly storeAsset: ShowcaseStoreAssetSpec;
}

export interface ShowcaseAndroidDevice {
  readonly id: string;
  readonly platform: "android";
  readonly avd: string;
  readonly frame: ShowcaseFrame;
  readonly appearance: ShowcaseAppearance;
  readonly theme: ShowcaseTheme;
  readonly abi?: "arm64-v8a" | "x86_64" | "x86" | "armeabi-v7a";
  readonly scenes: ReadonlyArray<ShowcaseScene>;
  readonly viewport?: {
    readonly width: number;
    readonly height: number;
    readonly density?: number;
  };
  readonly storeAsset: ShowcaseStoreAssetSpec;
}

export type ShowcaseDevice = ShowcaseIosDevice | ShowcaseAndroidDevice;

export interface ShowcaseConfig {
  readonly captureDirectory: string;
  readonly outputDirectory: string;
  readonly slides: Readonly<Record<ShowcaseScene, ShowcaseSlide>>;
  readonly metroPort: number;
  readonly settleDelayMs: number;
  readonly devices: ReadonlyArray<ShowcaseDevice>;
}

const ANDROID_ABIS = ["arm64-v8a", "x86_64", "x86", "armeabi-v7a"] as const;
const STORE_SCENES = ["threads", "thread", "review", "terminal", "environments"] as const;
// The iPad split view already shows the chat beside the list in `threads`.
const SPLIT_VIEW_STORE_SCENES = STORE_SCENES.filter((scene) => scene !== "thread");

function resolveShowcaseAndroidAbi(
  value: string | undefined,
): NonNullable<ShowcaseAndroidDevice["abi"]> {
  if (!value) return "arm64-v8a";
  if (ANDROID_ABIS.some((abi) => abi === value)) {
    return value as NonNullable<ShowcaseAndroidDevice["abi"]>;
  }
  throw new Error(
    `Unsupported SUPATERM_SHOWCASE_ANDROID_ABI '${value}'. Use ${ANDROID_ABIS.join(", ")}.`,
  );
}

const config: ShowcaseConfig = {
  captureDirectory: "artifacts/app-store/captures",
  outputDirectory: "artifacts/app-store/screenshots",
  slides: {
    threads: { eyebrow: "Threads", title: ["Your coding agents,", "in your *pocket*."] },
    thread: { eyebrow: "Chat", title: ["Unblock agents", "from *anywhere*."] },
    review: { eyebrow: "Review", title: ["Read every *diff*", "before it ships."] },
    terminal: { eyebrow: "Terminal", title: ["A real *terminal*,", "one tap away."] },
    environments: { eyebrow: "Environments", title: ["Every machine,", "*one* app."] },
  },
  // Dedicated port so the harness cannot attach to a normal mobile dev server
  // (or a second worktree) and capture the wrong bundle.
  metroPort: 8199,
  settleDelayMs: 2_500,
  devices: [
    {
      id: "iphone-6.9",
      platform: "ios",
      simulator: "Supaterm Showcase iPhone 17 Pro Max",
      frame: "iphone",
      simulatorDeviceType: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max",
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      scenes: STORE_SCENES,
      storeAsset: {
        store: "apple",
        directory: "apple/iphone-6.9",
        width: 1320,
        height: 2868,
        minimumUploadCount: 1,
        maximumUploadCount: 10,
      },
    },
    {
      id: "iphone-6.3",
      platform: "ios",
      simulator: "Supaterm Showcase iPhone 17 Pro",
      frame: "iphone",
      simulatorDeviceType: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro",
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      scenes: STORE_SCENES,
      storeAsset: {
        store: "apple",
        directory: "apple/iphone-6.3",
        width: 1206,
        height: 2622,
        minimumUploadCount: 1,
        maximumUploadCount: 10,
      },
    },
    {
      id: "iphone-6.5",
      platform: "ios",
      simulator: "Supaterm Showcase iPhone 14 Plus",
      frame: "iphone",
      simulatorDeviceType: "com.apple.CoreSimulator.SimDeviceType.iPhone-14-Plus",
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      scenes: STORE_SCENES,
      storeAsset: {
        store: "apple",
        directory: "apple/iphone-6.5",
        width: 1284,
        height: 2778,
        minimumUploadCount: 1,
        maximumUploadCount: 10,
      },
    },
    ...(["closed", "open"] as const).map((fold): ShowcaseIosDevice => ({
      id: `iphone-duo-${fold}`,
      platform: "ios",
      simulator: `Supaterm Showcase iPhone Duo ${fold}`,
      frame: "iphone-duo",
      simulatorDeviceType: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo",
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      orientation: fold === "closed" ? "portrait" : "landscape",
      fold,
      // Both poses share one ten-image App Store slot.
      scenes: ["thread", "terminal", "review", "threads", "environments"],
      storeAsset: {
        store: "apple",
        directory: `apple/iphone-duo-${fold}`,
        width: fold === "closed" ? 1398 : 2853,
        height: fold === "closed" ? 2034 : 2007,
        minimumUploadCount: 1,
        maximumUploadCount: 5,
      },
    })),
    {
      id: "ipad-13",
      platform: "ios",
      simulator: "iPad Pro 13-inch (M5)",
      frame: "ipad",
      simulatorDeviceType: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-16GB",
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      orientation: "landscape",
      scenes: SPLIT_VIEW_STORE_SCENES,
      storeAsset: {
        store: "apple",
        directory: "apple/ipad-13",
        width: 2752,
        height: 2064,
        minimumUploadCount: 1,
        maximumUploadCount: 10,
      },
    },
    {
      id: "pixel",
      platform: "android",
      avd: "Pixel_10_Pro",
      frame: "android",
      // Apple Silicon uses ARM64 locally; CI overrides this with x86_64 so its
      // Linux runner can use KVM acceleration.
      abi: resolveShowcaseAndroidAbi(process.env.SUPATERM_SHOWCASE_ANDROID_ABI),
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      viewport: {
        width: 1080,
        height: 1920,
        density: 420,
      },
      scenes: STORE_SCENES,
      storeAsset: {
        store: "google-play",
        screenshotType: "phoneScreenshots",
        directory: "google-play/phone",
        width: 1080,
        height: 1920,
        minimumUploadCount: 2,
        maximumUploadCount: 8,
        maximumFileSizeBytes: 8 * 1024 * 1024,
      },
    },
    {
      id: "android-tablet-7",
      platform: "android",
      avd: "Pixel_10_Pro",
      frame: "android-tablet",
      abi: resolveShowcaseAndroidAbi(process.env.SUPATERM_SHOWCASE_ANDROID_ABI),
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      viewport: {
        width: 1080,
        height: 1920,
        density: 288,
      },
      scenes: STORE_SCENES,
      storeAsset: {
        store: "google-play",
        screenshotType: "sevenInchScreenshots",
        directory: "google-play/tablet-7",
        width: 1080,
        height: 1920,
        minimumUploadCount: 4,
        maximumUploadCount: 8,
        maximumFileSizeBytes: 8 * 1024 * 1024,
      },
    },
    {
      id: "android-tablet-10",
      platform: "android",
      avd: "Pixel_10_Pro",
      frame: "android-tablet",
      abi: resolveShowcaseAndroidAbi(process.env.SUPATERM_SHOWCASE_ANDROID_ABI),
      appearance: "dark",
      theme: DEFAULT_SHOWCASE_THEME,
      viewport: {
        width: 1440,
        height: 2560,
        density: 288,
      },
      scenes: STORE_SCENES,
      storeAsset: {
        store: "google-play",
        screenshotType: "tenInchScreenshots",
        directory: "google-play/tablet-10",
        width: 1440,
        height: 2560,
        minimumUploadCount: 4,
        maximumUploadCount: 8,
        maximumFileSizeBytes: 8 * 1024 * 1024,
      },
    },
  ],
};

export default config;
