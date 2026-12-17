import { useAtomValue } from "@effect/atom-react";
import { sessionDeniesScope } from "@supaterm/client-runtime/state/session";
import { usageSummaryInput } from "@supaterm/client-runtime/state/usage";
import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  USAGE_CONTRACT_VERSION,
  type EnvironmentId,
} from "@supaterm/contracts";
import { enumerateDays } from "@supaterm/shared/usageFormat";
import { mergeUsage } from "@supaterm/shared/usageMerge";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { msg, useMessages } from "gt-react-native";
import { useMemo, useEffect } from "react";
import { useFormattingLocale } from "../i18n/formattingLocale";
import type { MessageResolver } from "../i18n/messages";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { environmentSession, sessionHasScope } from "../state/session";
import { environmentShell } from "../state/shell";
import { workspaceConnections } from "../state/workspace";
import { buildAgentActivitySnapshot } from "./agentActivitySnapshot";
import { buildHomeWidgetEntries, widgetSources, type WidgetCatalog } from "./homeWidgetSnapshot";
import { publishHomeWidgets } from "./publishWidget";
import { buildSubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";
import { buildUsageSpendingSnapshot } from "./usageSpendingSnapshot";
import { usageWidgetWindowAtom } from "./usageSpendingRefresh";
import { useWidgetPublisher } from "./useWidgetPublisher";
import {
  subscriptionUsageWidgetPresence,
  usageSpendingWidgetPresence,
  useHomeWidgetInstalled,
} from "./widgetPresence";

function catalogAtom(locale: string, resolve: MessageResolver, installed: boolean) {
  return Atom.make((get) => {
    const enabled = get(workspaceConnections.environmentsAtom)
      .filter((e) => e.isEnabled)
      .map((e) => e.environmentId);
    const offline: EnvironmentId[] = [];
    const spending: EnvironmentId[] = [];
    const quotas: EnvironmentId[] = [];
    const widgets: WidgetCatalog["widgets"] = {};
    const home = Linking.createURL("/");
    const presentations = get(environmentPresentations.presentationsAtom);
    for (const environmentId of enabled) {
      const presentation = presentations.get(environmentId);
      const config = get(serverEnvironment.configValueAtom(environmentId));
      const session = get(environmentSession.sessionStateAtom(environmentId));
      if (
        sessionDeniesScope(session, AuthOrchestrationReadScope) ||
        (config && config.homeWidgets !== true)
      )
        continue;
      if (
        presentation?.connection.phase !== "connected" ||
        !config ||
        !sessionHasScope(session, AuthOrchestrationReadScope)
      ) {
        offline.push(environmentId);
        continue;
      }
      const result = get(serverEnvironment.homeWidgetsLive({ environmentId, input: {} }));
      const list = AsyncResult.getOrElse(result, () => null);
      if (!list) {
        offline.push(environmentId);
        continue;
      }
      if (!list.widgets.length) continue;
      const sources = widgetSources(list.widgets);
      const environment = presentation.entry.target.label;
      const url = (id?: string) =>
        id
          ? Linking.createURL(
              `threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(id)}`,
            )
          : home;
      const data: Parameters<typeof buildHomeWidgetEntries>[0] = {
        environmentId,
        environment,
        locale,
        resolve,
        url,
        widgets: list.widgets,
      };
      if (sources.has("activeAgents") || sources.has("needsAttention")) {
        const shell = get(environmentShell.stateValueAtom(environmentId));
        const now = Math.floor(Date.now() / 60000) * 60000;
        if (shell.status === "live" && Option.isSome(shell.snapshot)) {
          data.activity = {
            ...buildAgentActivitySnapshot({
              sources: [{ environmentId, snapshot: shell.snapshot.value }],
              resolve,
              now,
              home,
              threadUrl: (_, id) => url(id),
            }),
            checkedAt: now,
          };
        }
      }
      if (sources.has("sessionRemaining") || sources.has("weeklyRemaining")) {
        if (installed) quotas.push(environmentId);
        const provider = get(environmentPresentations.presentationsWithProvidersAtom).get(
          environmentId,
        );
        if (provider)
          data.limits = buildSubscriptionUsageSnapshot(
            new Map([[environmentId, provider]]),
            home,
            6,
            resolve,
          );
      }
      if (
        installed &&
        (sources.has("spendingToday") || sources.has("spendingWeek")) &&
        sessionHasScope(session, AuthDiagnosticsReadScope)
      ) {
        spending.push(environmentId);
        const window = get(usageWidgetWindowAtom);
        const input = usageSummaryInput(
          window,
          get(serverEnvironment.usageModelFilterAtom(environmentId)),
        );
        const summary = AsyncResult.getOrElse(
          get(serverEnvironment.usageSummary({ environmentId, input })),
          () => null,
        );
        if (summary) {
          const merged = mergeUsage(
            [{ environmentId, label: environment, summary }],
            USAGE_CONTRACT_VERSION,
          );
          if (!merged.contractMismatches.length) {
            data.spentAt = Date.parse(summary.readAt);
            data.spending = buildUsageSpendingSnapshot({
              days: enumerateDays(window.sinceDay, window.untilDay),
              daily: merged.daily,
              checkedAt: data.spentAt,
              url: home,
              locale,
              resolve,
            });
          }
        }
      }
      Object.assign(widgets, buildHomeWidgetEntries(data));
    }
    return {
      spending,
      quotas,
      update: {
        enabled,
        offline,
        widgets,
        url: home,
        choose: resolve(msg("Choose a widget")),
        empty: resolve(msg`Open ${{ app: "Supaterm" }} to sync your widgets.`),
        missing: resolve(msg("Widget unavailable. Choose another widget.")),
        refresh: resolve(msg("Out of date")),
      },
    };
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
  useWidgetPublisher(update, publishHomeWidgets);
  return null;
}
