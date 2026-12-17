import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useLocale, useMessages } from "gt-react-native";
import * as Linking from "expo-linking";
import { Platform } from "react-native";
import { environmentPresentations } from "../state/presentation";
import { publishSubscriptionUsage } from "./publishWidget";
import { buildSubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";
import { useSubscriptionUsageWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";
import type { MessageResolver } from "../i18n/messages";

// Isolate quota changes from the much busier thread/config presentation stream.
// One atom per UI language, so a language switch republishes the widget's copy.
const snapshotAtoms = new Map<string, ReturnType<typeof makeSnapshotAtom>>();

function makeSnapshotAtom(resolve: MessageResolver) {
  return Atom.make((get) =>
    buildSubscriptionUsageSnapshot(
      get(environmentPresentations.presentationsWithProvidersAtom),
      Linking.createURL("settings/usage", { queryParams: { tab: "limits" } }),
      Platform.OS === "android" ? Infinity : 6,
      resolve,
    ),
  ).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
}

function snapshotAtom(locale: string, resolve: MessageResolver) {
  let atom = snapshotAtoms.get(locale);
  if (atom === undefined) {
    atom = makeSnapshotAtom(resolve);
    snapshotAtoms.set(locale, atom);
  }
  return atom;
}

function SubscriptionUsagePublisher({
  locale,
  resolve,
}: {
  readonly locale: string;
  readonly resolve: MessageResolver;
}) {
  const snapshot = useAtomValue(snapshotAtom(locale, resolve));
  useWidgetPublisher(snapshot, publishSubscriptionUsage);
  return null;
}

export function SubscriptionUsageCoordinator() {
  const resolve = useMessages();
  const locale = useLocale();
  const widgetInstalled = useSubscriptionUsageWidgetInstalled();
  if (!widgetInstalled) return null;
  return <SubscriptionUsagePublisher locale={locale} resolve={resolve} />;
}
