import { useAtomValue } from "@effect/atom-react";
import { enumerateDays } from "@supaterm/shared/usageFormat";
import * as Linking from "expo-linking";
import { useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useUsage } from "../state/usage";
import { publishUsageSpending } from "./publishUsageSpending";
import { refreshableEnvironmentsAtom } from "./useSubscriptionUsage";
import { usageWidgetWindowAtom } from "./usageSpendingRefresh";
import {
  buildUsageSpendingSnapshot,
  usageReadAt,
  type UsageSpendingSnapshot,
} from "./usageSpendingSnapshot";
import { useUsageSpendingWidgetInstalled } from "./widgetPresence";
import { createWidgetTheme } from "./widgetTheme";

function UsageSpendingPublisher() {
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const {
    themeMode,
    themeAppearance,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const window = useAtomValue(usageWidgetWindowAtom);
  // Like the refresh worker, wait for a loaded thread list before asking for a usage scan.
  const ready = useAtomValue(refreshableEnvironmentsAtom).length > 0;
  const { merged, selectedEnvironments } = useUsage(window, null, ready);
  const readAt = usageReadAt(selectedEnvironments, merged.contributingEnvironments);
  const publishable = readAt !== null;
  // Usage re-derives on every presentation change; publishing only on new content spares WidgetKit reloads.
  const snapshot = JSON.stringify(
    buildUsageSpendingSnapshot({
      days: enumerateDays(window.sinceDay, window.untilDay),
      daily: readAt?.length ? merged.daily : null,
      checkedAt: Math.min(...(readAt ?? [])),
      url: Linking.createURL("settings/usage", { queryParams: { tab: "usage" } }),
      locale,
      resolve,
    }),
  );
  const androidAppearance = Platform.OS === "android" ? themeAppearance : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes spending and theme to the native home screen widgets
  useEffect(() => {
    if (!catalog.isReady || !appearanceReady || !publishable) return;
    void Promise.resolve()
      .then(() =>
        publishUsageSpending({
          ...(JSON.parse(snapshot) as UsageSpendingSnapshot),
          theme: createWidgetTheme(themeMode, themeVariablesByAppearance),
        }),
      )
      .catch((error: unknown) => {
        console.warn("Could not update spending widgets", error);
      });
  }, [
    catalog.isReady,
    appearanceReady,
    publishable,
    snapshot,
    themeMode,
    themeVariablesByAppearance,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Android stores resolved colors; System appearance changes must republish them.
    androidAppearance,
  ]);
  return null;
}

export function UsageSpendingCoordinator() {
  if (!useUsageSpendingWidgetInstalled()) return null;
  return <UsageSpendingPublisher />;
}
