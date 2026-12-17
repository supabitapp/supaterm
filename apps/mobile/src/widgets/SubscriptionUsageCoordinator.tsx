import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import * as Linking from "expo-linking";
import { Platform } from "react-native";
import { environmentPresentations } from "../state/presentation";
import { publishSubscriptionUsage } from "./publishWidget";
import { buildSubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";
import { useSubscriptionUsageWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";
import type { MessageResolver } from "../i18n/messages";

const snapshotAtom = Atom.family((resolve: MessageResolver) =>
  Atom.make((get) =>
    buildSubscriptionUsageSnapshot(
      get(environmentPresentations.presentationsWithProvidersAtom),
      Linking.createURL("settings/usage", { queryParams: { tab: "limits" } }),
      Platform.OS === "android" ? Infinity : 6,
      resolve,
    ),
  ).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b))),
);

function SubscriptionUsagePublisher() {
  const snapshot = useAtomValue(snapshotAtom(useMessages()));
  useWidgetPublisher(snapshot, publishSubscriptionUsage);
  return null;
}

export function SubscriptionUsageCoordinator() {
  return useSubscriptionUsageWidgetInstalled() ? <SubscriptionUsagePublisher /> : null;
}
