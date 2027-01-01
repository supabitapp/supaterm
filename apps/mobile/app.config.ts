import type { ExpoConfig } from "expo/config";

import { KEY_FACE } from "@supaterm/brand/icon";
import { ICON, inChannel } from "@supaterm/brand/palette";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";
import { loadRepoEnv } from "../../scripts/lib/public-config.ts";

type AppVariant = "development" | "preview" | "production";

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
// Metro can remove the other variants' image imports before collecting assets.
process.env.EXPO_PUBLIC_APP_VARIANT = APP_VARIANT;
const isIosPersonalTeamBuild = repoEnv.SUPATERM_IOS_PERSONAL_TEAM === "1";
const runtimeVersionPolicy =
  process.env.MOBILE_VERSION_POLICY ??
  (APP_VARIANT === "development" ? "appVersion" : "fingerprint");

const personalTeamBundleIdentifier = repoEnv.SUPATERM_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim();
const IOS_BUNDLE_IDENTIFIER_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

const fromRepoRoot = (relativePath: string) => `../../${relativePath}`;
const androidAdaptiveForeground = "./assets/android-icon-foreground.png";
const androidAdaptiveBackgroundColor = KEY_FACE;
const androidMonochromeImage = "./assets/android-icon-monochrome.png";

if (
  isIosPersonalTeamBuild &&
  (!personalTeamBundleIdentifier ||
    !IOS_BUNDLE_IDENTIFIER_PATTERN.test(personalTeamBundleIdentifier))
) {
  throw new Error(
    "SUPATERM_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.supaterm when SUPATERM_IOS_PERSONAL_TEAM=1.",
  );
}

const DEVELOPMENT_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIconComposerProject),
  splashIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIosIconPng),
  androidIcon: "./assets/android-icon-dev.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor,
  androidMonochromeImage,
  notificationColor: inChannel(ICON, "dev").ink,
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-dev.png",
  androidSplashIcon: "./assets/android-splash-icon-dev.png",
} as const;

const PREVIEW_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIconComposerProject),
  splashIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng),
  androidIcon: "./assets/android-icon-nightly.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor,
  androidMonochromeImage,
  notificationColor: inChannel(ICON, "nightly").ink,
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-nightly.png",
  androidSplashIcon: "./assets/android-splash-icon-nightly.png",
} as const;

const RELEASE_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.productionIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.productionIconComposerProject),
  splashIcon: fromRepoRoot(BRAND_ASSET_PATHS.productionIosIconPng),
  androidIcon: "./assets/android-icon-prod.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor,
  androidMonochromeImage,
  notificationColor: inChannel(ICON, "prod").ink,
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-prod.png",
  androidSplashIcon: "./assets/android-splash-icon-prod.png",
} as const;

const VARIANT_CONFIG = {
  development: {
    appName: "Supaterm Dev",
    scheme: "supaterm-dev",
    iosBundleIdentifier: "com.supaterm.mobile.dev",
    androidPackage: "com.supaterm.mobile.dev",
    assets: DEVELOPMENT_ASSETS,
  },
  preview: {
    appName: "Supaterm Preview",
    scheme: "supaterm-preview",
    iosBundleIdentifier: "com.supaterm.mobile.preview",
    androidPackage: "com.supaterm.mobile.preview",
    assets: PREVIEW_ASSETS,
  },
  production: {
    appName: "Supaterm",
    scheme: "supaterm",
    iosBundleIdentifier: "com.supaterm.mobile",
    androidPackage: "com.supaterm.mobile",
    assets: RELEASE_ASSETS,
  },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const iosPush = APP_VARIANT !== "development" && !isIosPersonalTeamBuild;
const googleServicesFile =
  APP_VARIANT !== "development" && process.env.SUPATERM_GOOGLE_SERVICES_JSON;
const iosBundleIdentifier = isIosPersonalTeamBuild
  ? personalTeamBundleIdentifier!
  : variant.iosBundleIdentifier;
// The store app alone opens links on app.supaterm.com: that site names only its identifiers, and
// a second build claiming the links would compete with it on the same device.
const opensHostedLinks = APP_VARIANT === "production";
const HOSTED_LINK_HOST = "app.supaterm.com";
const iosAppGroup = `group.${iosBundleIdentifier}`;
const iosAppKeychainGroup = `$(AppIdentifierPrefix)${iosBundleIdentifier}`;
const iosCredentialGroup =
  APP_VARIANT === "production" &&
  !isIosPersonalTeamBuild &&
  repoEnv.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE !== "1" &&
  repoEnv.SUPATERM_SHOWCASE_CAPTURE_BUILD !== "1"
    ? `${iosAppGroup}.credentials`
    : null;

const codeFonts = {
  regular: "@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf",
  medium: "@expo-google-fonts/jetbrains-mono/500Medium/JetBrainsMono_500Medium.ttf",
  bold: "@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf",
} as const;

const dmSansFonts = {
  regular: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
  medium: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
  bold: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf",
} as const;

const mesloFonts = {
  regular: "./assets/fonts/MesloLGS-NF-Regular.ttf",
  bold: "./assets/fonts/MesloLGS-NF-Bold.ttf",
} as const;

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: iosAppGroup,
    frequentUpdates: iosPush,
    enableAndroid: true,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: "Subscription usage",
        description: "Subscription quotas from your connected Supaterm environments.",
        ios: {
          configuration: {
            title: "Subscription usage",
            description:
              "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // Embeds the layout in the APK so the widget renders before the app
          // has run once; the app replaces it with stored props on publish.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
      {
        name: "Spending",
        displayName: "Spending",
        description: "What your agents cost today, this week, or this month.",
        ios: {
          configuration: {
            title: "Spending",
            description: "Choose the period the widget totals.",
            parameters: {
              period: {
                title: "Period",
                type: "enum",
                default: "today",
                values: [
                  { name: "Today", value: "today" },
                  { name: "Last 7 days", value: "week" },
                  { name: "Last 30 days", value: "month" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
            "accessoryInline",
          ],
          initialLayout: "./src/widgets/Spending.tsx",
        },
        android: {
          minWidth: 180,
          minHeight: 110,
          minResizeWidth: 140,
          minResizeHeight: 110,
          targetCellWidth: 2,
          targetCellHeight: 2,
          resizeMode: "both",
          initialLayout: "./src/widgets/Spending.android.tsx",
        },
      },
      {
        name: "AgentActivity",
        displayName: "Agent activity",
        description: "Follow working threads and see which need you.",
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "systemLarge", "accessoryRectangular"],
          initialLayout: "./src/widgets/AgentActivity.tsx",
        },
        android: {
          minWidth: 250,
          minHeight: 110,
          minResizeWidth: 180,
          minResizeHeight: 110,
          targetCellWidth: 4,
          targetCellHeight: 2,
          resizeMode: "both",
          initialLayout: "./src/widgets/AgentActivity.android.tsx",
        },
      },
      {
        name: "UsageHeatmap",
        displayName: "Usage heatmap",
        description: "Daily spending across the last 90 days.",
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "systemLarge", "systemExtraLarge"],
          initialLayout: "./src/widgets/UsageHeatmap.tsx",
        },
        android: {
          minWidth: 250,
          minHeight: 150,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 2,
          resizeMode: "both",
          initialLayout: "./src/widgets/UsageHeatmap.android.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      // Personal Teams cannot sign App Groups or extension targets. Keep the
      // reduced-capability local build usable while release builds expose the
      // real system share target.
      enabled: !isIosPersonalTeamBuild,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: iosAppGroup,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

const microphonePermission =
  "Allow Supaterm to use your microphone for voice input and video recording.";

const config: ExpoConfig = {
  name: variant.appName,
  slug: "supaterm",
  platforms: ["ios", "android"],
  scheme: variant.scheme,
  version: "27.1.9",
  runtimeVersion: {
    // Development manifests resolve on every launch, so avoid fingerprint's
    // expensive native-project calculation there. Preview and production stay
    // fingerprinted so OTAs only reach binaries with matching native projects.
    policy: runtimeVersionPolicy,
  },
  orientation: "portrait",
  icon: variant.assets.appIcon,
  userInterfaceStyle: "automatic",
  updates: {
    enabled: repoEnv.SUPATERM_MOBILE_UPDATES_ENABLED !== "0",
    url: "https://u.expo.dev/c96e633c-2940-4aab-a40a-44777a9600c6",
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
  },
  ios: {
    icon: variant.assets.iosIcon,
    supportsTablet: true,
    requireFullScreen: process.env.SUPATERM_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    // Pin the team so non-interactive `expo run:ios` does not fall back to a personal team,
    // which cannot sign app groups.
    appleTeamId: "48P5P2982K",
    ...(opensHostedLinks && !isIosPersonalTeamBuild
      ? { associatedDomains: [`applinks:${HOSTED_LINK_HOST}`] }
      : {}),
    entitlements: {
      "keychain-access-groups": [iosAppKeychainGroup],
      ...(iosCredentialGroup
        ? { "com.apple.security.application-groups": [iosAppGroup, iosCredentialGroup] }
        : {}),
    },
    infoPlist: {
      ...(iosCredentialGroup
        ? {
            SupatermCredentialKeychainGroup: iosCredentialGroup,
            SupatermLegacyCredentialKeychainGroup: iosAppKeychainGroup,
          }
        : {}),
      // Native navigation owns visibility across full-screen preview transitions.
      UIViewControllerBasedStatusBarAppearance: true,
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription:
        "Your local network is usually the fastest way for Supaterm to connect to other Supaterm hosts.",
      NSPhotoLibraryAddUsageDescription:
        "Allow Supaterm to save images and videos to your photo library.",
      ITSAppUsesNonExemptEncryption: false,
      ...(process.env.SUPATERM_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            EXDevMenuShowsAtLaunch: false,
            EXDevMenuIsOnboardingFinished: true,
            EXDevMenuShowFloatingActionButton: false,
          }
        : {}),
      // The screenshot harness rotates the iPad from inside the app (CI denies osascript
      // Accessibility access), and iPadOS ignores programmatic orientation requests from
      // multitasking-capable apps, so the capture build opts out of multitasking.
      ...(process.env.SUPATERM_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            "UISupportedInterfaceOrientations~ipad": [
              "UIInterfaceOrientationPortrait",
              "UIInterfaceOrientationPortraitUpsideDown",
              "UIInterfaceOrientationLandscapeLeft",
              "UIInterfaceOrientationLandscapeRight",
            ],
          }
        : {}),
    },
  },
  android: {
    icon: variant.assets.androidIcon,
    package: variant.androidPackage,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    ...(opensHostedLinks
      ? {
          intentFilters: [
            {
              action: "VIEW",
              autoVerify: true,
              data: [{ scheme: "https", host: HOSTED_LINK_HOST, pathPattern: "/.*/.*" }],
              category: ["BROWSABLE", "DEFAULT"],
            },
          ],
        }
      : {}),
    versionCode: 3,
    adaptiveIcon: {
      backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
      backgroundImage: variant.assets.androidAdaptiveBackgroundImage,
      foregroundImage: variant.assets.androidAdaptiveForeground,
      monochromeImage: variant.assets.androidMonochromeImage,
    },
    // Opts into OnBackInvokedCallback-based back dispatch (Android 13+).
    // JS back handling survives it via react-native's Android 16 shim plus
    // withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
  web: {
    favicon: variant.assets.appIcon,
  },
  plugins: [
    "expo-asset",
    [
      "expo-font",
      {
        ios: {
          fonts: [
            codeFonts.regular,
            codeFonts.medium,
            codeFonts.bold,
            dmSansFonts.regular,
            dmSansFonts.medium,
            dmSansFonts.bold,
            mesloFonts.regular,
            mesloFonts.bold,
          ],
        },
        android: {
          fonts: [
            {
              fontFamily: "DMSans-Regular",
              fontDefinitions: [{ path: dmSansFonts.regular, weight: 400 }],
            },
            {
              fontFamily: "DMSans-Medium",
              fontDefinitions: [{ path: dmSansFonts.medium, weight: 500 }],
            },
            {
              fontFamily: "DMSans-Bold",
              fontDefinitions: [
                { path: dmSansFonts.bold, weight: 400 },
                { path: dmSansFonts.bold, weight: 700 },
              ],
            },
            {
              fontFamily: "MesloLGS-NF-Regular",
              fontDefinitions: [
                { path: mesloFonts.regular, weight: 400 },
                { path: mesloFonts.bold, weight: 700 },
              ],
            },
            {
              fontFamily: "JetBrainsMono",
              fontDefinitions: [
                { path: codeFonts.regular, weight: 400 },
                { path: codeFonts.medium, weight: 500 },
                { path: codeFonts.bold, weight: 700 },
              ],
            },
          ],
        },
      },
    ],
    [
      "expo-notifications",
      {
        mode: "production",
        icon: "./assets/android-notification-icon.png",
        color: variant.assets.notificationColor,
        sounds: [
          fromRepoRoot("assets/sounds/glass_completion.wav"),
          fromRepoRoot("assets/sounds/glass_input.wav"),
        ],
        enableRemoteNotifications: iosPush,
        enableBackgroundRemoteNotifications: iosPush,
      },
    ],
    "expo-secure-store",
    "expo-sqlite",
    ...(isIosPersonalTeamBuild
      ? [sharingPlugin]
      : ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]),
    [
      "expo-quick-actions",
      {
        // Adaptive launcher-shortcut icon; referenced by resource name from
        // the shortcut items set in src/features/shortcuts.
        androidIcons: {
          shortcut_icon: {
            foregroundImage: variant.assets.androidAdaptiveForeground,
            backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
            backgroundImage: variant.assets.androidAdaptiveBackgroundImage,
          },
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: false,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission:
          "Allow Supaterm to use your camera to scan pairing QR codes and capture photos and videos to attach.",
        microphonePermission,
        barcodeScannerEnabled: true,
        recordAudioAndroid: true,
      },
    ],
    // `false` here would block RECORD_AUDIO on Android, which voice input needs.
    ["expo-image-picker", { photosPermission: false, microphonePermission }],
    [
      "expo-splash-screen",
      {
        image: variant.assets.splashIcon,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
        imageWidth: 220,
        dark: {
          image: variant.assets.splashIcon,
          backgroundColor: "#0a0a0a",
        },
        android: {
          image: variant.assets.androidSplashIcon,
          backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
          imageWidth: 288,
          dark: {
            image: variant.assets.androidSplashIcon,
            backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
          },
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          // Keep the supported floor explicit.
          minSdkVersion: 24,
          // kotlinx-io uses Kotlin 2.3's annotation-only return-value checker; SDK 58 is on 2.2.
          // R8 full mode strips WorkManager 2.9's InputMerger constructors, so no work request
          // starts and the widget stays on "Loading widget".
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
        },
      },
    ],
    "./plugins/withIroh.cjs",
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Only the accelerometer is used (device viewer shake). Compile out the
    // pedometer so iOS needs no motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    ...(!isIosPersonalTeamBuild ? [widgetsPlugin] : []),
    ...(iosPush ? ["./plugins/withPushNotificationService.cjs"] : []),
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidBaselineProfile.cjs",
    "./plugins/withAndroidOptionalHardwareFeatures.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidEdgeToEdgeBars.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidScrollView.cjs",
    "./plugins/withAndroidLayoutDirection.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidHardwareKeyboard.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
    ...(opensHostedLinks ? ["./plugins/withAndroidAppLinkStatements.cjs"] : []),
    ...(isIosPersonalTeamBuild ? ["./plugins/withoutIosPersonalTeamCapabilities.cjs"] : []),
  ],
  extra: {
    appVariant: APP_VARIANT,
    push: { scheme: variant.scheme, ios: iosPush },
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    eas: {
      projectId: "c96e633c-2940-4aab-a40a-44777a9600c6",
    },
  },
  owner: "supabitapp",
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

// Apple only takes builds newer than the live App Store version. Months end at 12, so YY.99.0 stays ahead.
if (process.env.IOS_TESTFLIGHT === "1") {
  const year = Math.max(27, Number.parseInt(config.version ?? "", 10));
  config.ios = { ...config.ios, version: `${year}.99.0` };
}

export default config;
