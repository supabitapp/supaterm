import { resolveThreadRows } from "@supaterm/client-runtime/thread-row-layout";
import type { ClientSettings, SidebarThreadRows } from "@supaterm/contracts/settings";

import { localSidebarRowLayoutSetAt } from "../../hooks/useDefaultTheme";
import { updateClientSettings } from "../../hooks/useSettings";

/** Counts as a layout edit, so a layout an agent set earlier cannot switch the rows back. */
export function saveSidebarThreadRows(sidebarThreadRows: SidebarThreadRows) {
  return updateClientSettings({
    sidebarThreadRows,
    sidebarRowLayoutSetAt: localSidebarRowLayoutSetAt(),
  });
}

export function resolveSidebarThreadRows(
  settings: Pick<ClientSettings, "sidebarThreadRows" | "sidebarRowLayout">,
) {
  return resolveThreadRows(settings.sidebarThreadRows, settings.sidebarRowLayout);
}
