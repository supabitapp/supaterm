import { useAtomValue } from "@effect/atom-react";
import * as Linking from "expo-linking";
import { useMessages } from "gt-react-native";

import { useFormattingLocale } from "../i18n/formattingLocale";
import { publishUsageSpending } from "./publishWidget";
import { spendingAtom } from "./usageSpendingRefresh";
import { buildUsageSpendingSnapshot } from "./usageSpendingSnapshot";
import { useUsageSpendingWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";

function UsageSpendingPublisher() {
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const usage = useAtomValue(spendingAtom(null));
  const snapshot =
    usage &&
    buildUsageSpendingSnapshot({
      ...usage,
      url: Linking.createURL("settings/usage", { queryParams: { tab: "usage" } }),
      locale,
      resolve,
    });
  useWidgetPublisher(snapshot, publishUsageSpending);
  return null;
}

export function UsageSpendingCoordinator() {
  if (!useUsageSpendingWidgetInstalled()) return null;
  return <UsageSpendingPublisher />;
}
