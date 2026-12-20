import { useSyncExternalStore } from "react";

import { createWidgetPresenceTracker } from "./widgetRefreshGate";

interface AndroidWidgetExpiryNativeModule {
  readonly hasInstalledWidget?: (name: string) => boolean;
}

async function checkAnyWidgetInstalled(names: readonly string[]): Promise<boolean> {
  // Load expo lazily so Node/Vitest unit suites importing useSubscriptionUsage do not evaluate Expo's RN setup.
  let requireOptionalNativeModule: (<T = unknown>(moduleName: string) => T | null) | undefined;
  try {
    ({ requireOptionalNativeModule } = await import("expo"));
  } catch {
    return false;
  }
  if (!requireOptionalNativeModule("ExpoWidgets")) return false;
  const expiry =
    requireOptionalNativeModule<AndroidWidgetExpiryNativeModule>("SupatermWidgetExpiry");
  return names.some((name) => expiry?.hasInstalledWidget?.(name) ?? true);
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
