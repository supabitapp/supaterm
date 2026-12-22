import type { ClientSettings, SidebarThreadRows } from "@supaterm/contracts/settings";
import { msg } from "gt-react";

import { localSidebarRowLayoutSetAt } from "../../hooks/useDefaultTheme";
import { updateClientSettings } from "../../hooks/useSettings";

export const SIDEBAR_THREAD_ROWS_OPTIONS = [
  { value: "compact", label: msg({ context: "one-line sidebar rows" })`Compact` },
  { value: "detailed", label: msg({ context: "two-line sidebar rows" })`Detailed` },
] as const satisfies ReadonlyArray<{ value: SidebarThreadRows; label: unknown }>;

/** Counts as a layout edit, so a layout an agent set earlier cannot switch the rows back. */
export function saveSidebarThreadRows(sidebarThreadRows: SidebarThreadRows) {
  return updateClientSettings({
    sidebarThreadRows,
    sidebarRowLayoutSetAt: localSidebarRowLayoutSetAt(),
  });
}

/** Rows someone arranged keep their details until they choose Compact. */
export function resolveSidebarThreadRows(
  settings: Pick<ClientSettings, "sidebarThreadRows" | "sidebarRowLayout">,
): SidebarThreadRows {
  return (
    settings.sidebarThreadRows ??
    (Object.keys(settings.sidebarRowLayout).length > 0 ? "detailed" : "compact")
  );
}
