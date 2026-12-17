import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { isAppActive, subscribeAppState } from "../lib/appState";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { environmentShell } from "../state/shell";
import { installGatedWidgetRefresh } from "./widgetRefreshGate";
import { subscriptionUsageWidgetPresence } from "./widgetPresence";

// A shell that failed never goes live, and its environment still needs fresh quotas.
export const shellDoneAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    return shell.status === "live" || Option.isSome(shell.error);
  }),
);

const refreshableEnvironmentsAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) =>
    presentation.connection.phase === "connected" && get(shellDoneAtom(environmentId))
      ? [environmentId]
      : [],
  ),
);

export function installUsageWidgetRefresh(
  widgetPresence: typeof subscriptionUsageWidgetPresence,
  refreshEnvironment: (id: EnvironmentId) => Promise<unknown>,
  canRefresh: (id: EnvironmentId) => boolean = () => true,
) {
  return installGatedWidgetRefresh({
    widgetPresence,
    refreshEnvironment,
    isAppActive,
    isCatalogReady: () => appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady,
    getRefreshableEnvironments: () =>
      appAtomRegistry
        .get(refreshableEnvironmentsAtom)
        .filter((id) => widgetPresence.needs(id) && canRefresh(id)),
    subscribeCatalog: (onChange) =>
      appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, onChange),
    subscribeEnvironments: (onChange) =>
      appAtomRegistry.subscribe(refreshableEnvironmentsAtom, onChange, { immediate: true }),
    subscribeAppState,
  });
}

export function installSubscriptionUsageRefresh() {
  return installUsageWidgetRefresh(subscriptionUsageWidgetPresence, (environmentId) =>
    runAtomCommand(
      appAtomRegistry,
      serverEnvironment.refreshProviders,
      { environmentId, input: { limitsOnly: true } },
      { label: serverEnvironment.refreshProviders.label, reportFailure: false },
    ),
  );
}
