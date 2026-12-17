import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@supaterm/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { msg, useMessages } from "gt-react-native";
import { useCallback, useEffect, useMemo } from "react";
import { useFormattingLocale } from "../i18n/formattingLocale";
import type { MessageResolver } from "../i18n/messages";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { buildAgentActivitySnapshot } from "./agentActivitySnapshot";
import {
  buildHomeWidgetEntries,
  widgetSources,
  type HomeWidgetSource,
  type WidgetCatalog,
} from "./homeWidgetSnapshot";
import { publishHomeWidgets } from "./publishWidget";
import { subscriptionUsageReadings } from "./subscriptionUsageSnapshot";
import { spendingAtom } from "./usageSpendingRefresh";
import { spendingTotals } from "./usageSpendingSnapshot";
import { useWidgetPublisher } from "./useWidgetPublisher";
import { activitySourceAtom, readWidgetAccess } from "./widgetData";
import {
  subscriptionUsageWidgetPresence,
  usageSpendingWidgetPresence,
  useHomeWidgetInstalled,
} from "./widgetPresence";
import type { WidgetTheme } from "./widgetTheme";

function catalogAtom(locale: string, resolve: MessageResolver, installed: boolean) {
  return Atom.make((get) => {
    const retain: EnvironmentId[] = [];
    const spending: EnvironmentId[] = [];
    const quotas: EnvironmentId[] = [];
    const groups: HomeWidgetSource[] = [];
    const home = Linking.createURL("/");
    for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
      if (!presentation.entry.enabled) continue;
      const config = presentation.serverConfig;
      if (
        config &&
        (!config.environment.capabilities.homeWidgets || !config.settings.homeWidgetsEnabled)
      )
        continue;
      const access = readWidgetAccess(get, environmentId, AuthOrchestrationReadScope);
      if (access === "denied") continue;
      const list =
        config && access === "granted"
          ? AsyncResult.getOrElse(
              get(serverEnvironment.homeWidgetsLive({ environmentId, input: {} })),
              () => null,
            )
          : null;
      if (!list) {
        retain.push(environmentId);
        continue;
      }
      if (!list.widgets.length) continue;
      const sources = widgetSources(list.widgets);
      const data: HomeWidgetSource = {
        environmentId,
        environment: presentation.entry.target.label,
        widgets: list.widgets,
      };
      if (sources.has("activeAgents") || sources.has("needsAttention")) {
        const source = get(activitySourceAtom(environmentId));
        if (source.snapshot) {
          const { working, waiting } = buildAgentActivitySnapshot({
            sources: [source],
            resolve,
            now: Date.now(),
            home,
          });
          data.activity = { working, waiting };
        }
      }
      if (sources.has("sessionRemaining") || sources.has("weeklyRemaining")) {
        if (installed) quotas.push(environmentId);
        const provider = get(environmentPresentations.presentationsWithProvidersAtom).get(
          environmentId,
        );
        if (provider)
          data.limits = subscriptionUsageReadings(new Map([[environmentId, provider]]), resolve);
      }
      if (installed && (sources.has("spendingToday") || sources.has("spendingWeek"))) {
        spending.push(environmentId);
        const usage = get(spendingAtom(environmentId));
        if (usage?.daily) {
          data.spending = {
            ...spendingTotals(usage.days, usage.daily, locale, resolve),
            checkedAt: usage.checkedAt,
          };
        }
      }
      groups.push(data);
    }
    return { spending, quotas, update: { groups, retain, home } };
  }).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
}

export function HomeWidgetCoordinator() {
  const locale = useFormattingLocale();
  const resolve = useMessages();
  const installed = useHomeWidgetInstalled();
  const catalog = useMemo(
    () => catalogAtom(locale, resolve, installed),
    [locale, resolve, installed],
  );
  const { spending, quotas, update } = useAtomValue(catalog);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the app-lifetime refresh workers also serve built-in widgets
  useEffect(() => {
    subscriptionUsageWidgetPresence.setBindings(quotas);
    usageSpendingWidgetPresence.setBindings(spending);
  }, [quotas, spending]);
  const publish = useCallback(
    ({ groups, retain, home, theme }: typeof update & { theme: WidgetTheme }, now: number) => {
      const widgets: WidgetCatalog["widgets"] = {};
      for (const group of groups) {
        Object.assign(widgets, buildHomeWidgetEntries({ ...group, home, locale, resolve }, now));
      }
      return publishHomeWidgets({
        retain,
        widgets,
        theme,
        url: home,
        choose: resolve(msg("Choose a widget")),
        empty: resolve(msg`Open ${{ app: "Supaterm" }} to sync your widgets.`),
        missing: resolve(msg("Widget unavailable. Choose another widget.")),
        refresh: resolve(msg("Out of date")),
      });
    },
    [locale, resolve],
  );
  useWidgetPublisher(
    update,
    publish,
    update.groups.some((group) => group.activity !== undefined),
  );
  return null;
}
