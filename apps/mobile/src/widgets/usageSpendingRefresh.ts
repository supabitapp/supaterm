import { executeAtomQuery } from "@supaterm/client-runtime/state/runtime";
import { usageSummaryInput } from "@supaterm/client-runtime/state/usage";
import {
  AuthDiagnosticsReadScope,
  USAGE_CONTRACT_VERSION,
  type EnvironmentId,
} from "@supaterm/contracts";
import { enumerateDays, makeWindow } from "@supaterm/shared/usageFormat";
import { mergeUsage } from "@supaterm/shared/usageMerge";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { readWidgetAccess } from "./widgetData";
import { installUsageWidgetRefresh, shellDoneAtom } from "./useSubscriptionUsage";
import { USAGE_WIDGET_DAYS, usageReadAt, type WidgetUsage } from "./usageSpendingSnapshot";
import { usageSpendingWidgetPresence } from "./widgetPresence";

/** The Usage screen's 90-day window, so the widgets and the screen share one cached summary. */
const usageWidgetWindowAtom = Atom.make(makeWindow(USAGE_WIDGET_DAYS)).pipe(Atom.keepAlive);

const usageQueryAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    serverEnvironment.usageSummary({
      environmentId,
      input: usageSummaryInput(
        get(usageWidgetWindowAtom),
        get(serverEnvironment.usageModelFilterAtom(environmentId)),
      ),
    }),
  ),
);

const spendingAccessAtom = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => readWidgetAccess(get, id, AuthDiagnosticsReadScope)),
);

const usageAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): WidgetUsage => {
    const access = get(spendingAccessAtom(environmentId));
    if (access !== "granted") return access;
    if (!get(shellDoneAtom(environmentId))) return "pending";
    const result = get(get(usageQueryAtom(environmentId)));
    if (!AsyncResult.isSuccess(result))
      return AsyncResult.isFailure(result) ? "offline" : "pending";
    const label =
      get(environmentPresentations.presentationAtom(environmentId))?.entry.target.label ??
      environmentId;
    return { environmentId, label, summary: result.value };
  }),
);

export const spendingAtom = Atom.family((id: EnvironmentId | null) =>
  Atom.make((get) => {
    const sources =
      id === null
        ? [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, host]) =>
            host.entry.enabled ? [get(usageAtom(environmentId))] : [],
          )
        : [get(usageAtom(id))];
    const merged = mergeUsage(
      sources.filter((source) => typeof source !== "string"),
      USAGE_CONTRACT_VERSION,
    );
    const dates = usageReadAt(sources, merged);
    if (dates === null) return null;
    const window = get(usageWidgetWindowAtom);
    return {
      days: enumerateDays(window.sinceDay, window.untilDay),
      daily: dates.length ? merged.daily : null,
      checkedAt: dates.length ? Math.min(...dates) : 0,
    };
  }),
);

function updateWindow() {
  const next = makeWindow(USAGE_WIDGET_DAYS);
  const current = appAtomRegistry.get(usageWidgetWindowAtom);
  if (next.untilDay !== current.untilDay || next.timeZone !== current.timeZone) {
    appAtomRegistry.set(usageWidgetWindowAtom, next);
  }
}

export function installUsageSpendingRefresh() {
  return installUsageWidgetRefresh(
    usageSpendingWidgetPresence,
    (environmentId) => {
      updateWindow();
      const query = appAtomRegistry.get(usageQueryAtom(environmentId));
      appAtomRegistry.refresh(query);
      return executeAtomQuery(appAtomRegistry, query, { reportFailure: false });
    },
    (id) => appAtomRegistry.get(spendingAccessAtom(id)) === "granted",
  );
}
