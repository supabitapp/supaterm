import type { EnvironmentId } from "@supaterm/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import {
  withWidgetBindings,
  createWidgetPresenceTracker,
  resolveWidgetInstalled,
} from "./widgetRefreshGate";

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

const subscriptionPresence = createWidgetPresenceTracker(() =>
  checkAnyWidgetInstalled(["SubscriptionUsage"]),
);

const spendingPresence = createWidgetPresenceTracker(() =>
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
  return useSyncExternalStore(subscriptionPresence.subscribe, subscriptionPresence.getSnapshot);
}

export function useUsageSpendingWidgetInstalled(): boolean {
  return useSyncExternalStore(spendingPresence.subscribe, spendingPresence.getSnapshot);
}

const homePresence = createWidgetPresenceTracker(() => checkAnyWidgetInstalled(["HomeWidget"]));

export function useHomeWidgetInstalled() {
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- widget placement happens outside the app
  useEffect(() => {
    void homePresence.refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void homePresence.refresh();
    });
    return () => subscription.remove();
  }, []);
  return useSyncExternalStore(homePresence.subscribe, homePresence.getSnapshot);
}

export const subscriptionUsageWidgetPresence =
  withWidgetBindings<EnvironmentId>(subscriptionPresence);
export const usageSpendingWidgetPresence = withWidgetBindings<EnvironmentId>(spendingPresence);
