import { useAtomValue } from "@effect/atom-react";
import type { UsageProviderKind } from "@supaterm/contracts";
import { enumerateDays } from "@supaterm/shared/usageFormat";
import * as Linking from "expo-linking";
import { useMessages } from "gt-react-native";

import { useFormattingLocale } from "../i18n/formattingLocale";
import { useUsage } from "../state/usage";
import { publishUsageSpending } from "./publishWidget";
import { environmentsSettledAtom } from "./useSubscriptionUsage";
import { usageWidgetWindowAtom } from "./usageSpendingRefresh";
import { buildUsageSpendingSnapshot, usageReadAt } from "./usageSpendingSnapshot";
import { useUsageSpendingWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

function UsageSpendingPublisher() {
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const window = useAtomValue(usageWidgetWindowAtom);
  const { merged, selectedEnvironments } = useUsage(
    window,
    null,
    NO_HIDDEN_PROVIDERS,
    useAtomValue(environmentsSettledAtom),
  );
  const readAt = usageReadAt(selectedEnvironments, merged);
  const publishable = readAt !== null;
  // Usage re-derives on every presentation change; publishing only on new content spares WidgetKit reloads.
  const snapshot = buildUsageSpendingSnapshot({
    days: enumerateDays(window.sinceDay, window.untilDay),
    daily: readAt?.length ? merged.daily : null,
    checkedAt: Math.min(...(readAt ?? [])),
    url: Linking.createURL("settings/usage", { queryParams: { tab: "usage" } }),
    locale,
    resolve,
  });
  useWidgetPublisher(publishable ? snapshot : null, publishUsageSpending);
  return null;
}

export function UsageSpendingCoordinator() {
  if (!useUsageSpendingWidgetInstalled()) return null;
  return <UsageSpendingPublisher />;
}
