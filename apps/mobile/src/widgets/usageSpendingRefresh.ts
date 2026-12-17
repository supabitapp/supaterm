import { executeAtomQuery } from "@supaterm/client-runtime/state/runtime";
import { usageSummaryInput } from "@supaterm/client-runtime/state/usage";
import { AuthDiagnosticsReadScope, type EnvironmentId } from "@supaterm/contracts";
import { makeWindow } from "@supaterm/shared/usageFormat";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { isAppActive, subscribeAppState } from "../lib/appState";
import { appAtomRegistry } from "../state/atom-registry";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { refreshableEnvironmentsAtom } from "./useSubscriptionUsage";
import { USAGE_WIDGET_DAYS } from "./usageSpendingSnapshot";
import { usageSpendingWidgetPresence } from "./widgetPresence";
import { installGatedWidgetRefresh } from "./widgetRefreshGate";

/** The Usage screen's 90-day window, so the widgets and the screen share one cached summary. */
export const usageWidgetWindowAtom = Atom.make(makeWindow(USAGE_WIDGET_DAYS)).pipe(Atom.keepAlive);

function currentWindow() {
  const next = makeWindow(USAGE_WIDGET_DAYS);
  const current = appAtomRegistry.get(usageWidgetWindowAtom);
  if (next.untilDay !== current.untilDay || next.timeZone !== current.timeZone) {
    appAtomRegistry.set(usageWidgetWindowAtom, next);
  }
  return appAtomRegistry.get(usageWidgetWindowAtom);
}

export function installUsageSpendingRefresh(): () => void {
  return installGatedWidgetRefresh({
    isAppActive,
    isCatalogReady: () => appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady,
    getRefreshableEnvironments: () =>
      appAtomRegistry
        .get(refreshableEnvironmentsAtom)
        .filter(
          (environmentId) =>
            usageSpendingWidgetPresence.needs(environmentId) &&
            readEnvironmentScope(environmentId, AuthDiagnosticsReadScope),
        ),
    refreshEnvironment: (environmentId: EnvironmentId) => {
      const query = serverEnvironment.usageSummary({
        environmentId,
        input: usageSummaryInput(
          currentWindow(),
          appAtomRegistry.get(serverEnvironment.usageModelFilterAtom(environmentId)),
        ),
      });
      appAtomRegistry.refresh(query);
      return executeAtomQuery(appAtomRegistry, query, { reportFailure: false });
    },
    subscribeCatalog: (onChange) =>
      appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, onChange),
    subscribeEnvironments: (onChange) =>
      appAtomRegistry.subscribe(refreshableEnvironmentsAtom, onChange, { immediate: true }),
    subscribeAppState,
    widgetPresence: usageSpendingWidgetPresence,
  });
}
