import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { createWidgetPresenceTracker, resolveWidgetInstalled } from "./widgetRefreshGate";

interface AndroidWidgetExpiryNativeModule {
  readonly hasInstalledWidget?: (name: string) => boolean;
}

interface IosNativeControlsWidgetModule {
  readonly hasInstalledWidget?: (kind: string) => Promise<boolean>;
}

async function checkAnyWidgetInstalled(names: readonly string[]): Promise<boolean> {
  // Load expo lazily so Node/Vitest unit suites importing useSubscriptionUsage do not evaluate Expo's RN setup.
  let requireOptionalNativeModule: (<T = unknown>(moduleName: string) => T | null) | undefined;
  try {
    ({ requireOptionalNativeModule } = await import("expo"));
  } catch {
    return false;
  }
  const hasExpoWidgets = requireOptionalNativeModule("ExpoWidgets") !== null;
  const androidModule =
    Platform.OS === "android"
      ? requireOptionalNativeModule<AndroidWidgetExpiryNativeModule>("SupatermWidgetExpiry")
      : null;
  const iosModule =
    Platform.OS === "ios"
      ? requireOptionalNativeModule<IosNativeControlsWidgetModule>("SupatermNativeControls")
      : null;
  return resolveWidgetInstalled({
    hasExpoWidgets,
    platform: Platform.OS,
    ...(typeof androidModule?.hasInstalledWidget === "function"
      ? {
          checkAndroid: () =>
            names.some((name) => androidModule.hasInstalledWidget?.(name) ?? true),
        }
      : {}),
    ...(typeof iosModule?.hasInstalledWidget === "function"
      ? {
          checkIos: async () =>
            (
              await Promise.all(
                names.map((name) => iosModule.hasInstalledWidget?.(name) ?? Promise.resolve(true)),
              )
            ).includes(true),
        }
      : {}),
  });
}

export const subscriptionUsageWidgetPresence = createWidgetPresenceTracker(() =>
  checkAnyWidgetInstalled(["SubscriptionUsage"]),
);

export const usageSpendingWidgetPresence = createWidgetPresenceTracker(() =>
  checkAnyWidgetInstalled(["Spending", "UsageHeatmap"]),
);

export const agentActivityWidgetPresence = createWidgetPresenceTracker(() =>
  checkAnyWidgetInstalled(["AgentActivity"]),
);

export function useAgentActivityWidgetInstalled(): boolean {
  return useSyncExternalStore(
    agentActivityWidgetPresence.subscribe,
    agentActivityWidgetPresence.getSnapshot,
  );
}

export function useSubscriptionUsageWidgetInstalled(): boolean {
  return useSyncExternalStore(
    subscriptionUsageWidgetPresence.subscribe,
    subscriptionUsageWidgetPresence.getSnapshot,
  );
}

export function useUsageSpendingWidgetInstalled(): boolean {
  return useSyncExternalStore(
    usageSpendingWidgetPresence.subscribe,
    usageSpendingWidgetPresence.getSnapshot,
  );
}
