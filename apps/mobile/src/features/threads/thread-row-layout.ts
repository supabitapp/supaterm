import { useAtomValue } from "@effect/atom-react";
import {
  COMPACT_THREAD_ROW_LAYOUT,
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  resolveThreadRows,
  sidebarRowLayoutEditedAt,
  withoutSidebarRowItem,
} from "@supaterm/client-runtime/thread-row-layout";
import type { SidebarThreadRows } from "@supaterm/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";

import type { Preferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { DEFAULT_THREAD_SWIPES } from "../../lib/threadSwipePreferences";

const EMPTY_LAYOUT = {};

/** The time to store with a row choice or layout edited on this device. */
export const threadRowLayoutEditedAt = (current: Pick<Preferences, "threadRowLayoutSetAt">) =>
  sidebarRowLayoutEditedAt(current.threadRowLayoutSetAt ?? "", new Date().toISOString());

export function useThreadRows() {
  const rows = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? resolveThreadRows(
          preferences.value.threadRows,
          preferences.value.threadRowLayout ?? EMPTY_LAYOUT,
        )
      : "compact",
  );
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // Counts as a layout edit, so a layout an agent set earlier cannot switch the rows back.
  const setRows = (threadRows: SidebarThreadRows) =>
    void savePreferences({
      transform: (current) => ({
        threadRows,
        threadRowLayoutSetAt: threadRowLayoutEditedAt(current),
      }),
    });
  return { rows, setRows };
}

/** What the thread list's rows show on this device: one fixed line, or the arranged layout. */
export function useThreadRowLayout() {
  const { rows } = useThreadRows();
  const stored = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadRowLayout ?? EMPTY_LAYOUT)
      : EMPTY_LAYOUT,
  );
  return useMemo(
    () =>
      rows === "compact"
        ? COMPACT_THREAD_ROW_LAYOUT
        : withoutSidebarRowItem(
            resolveSidebarRowLayout(stored, MOBILE_DEFAULT_STORED_LAYOUT),
            "terminals",
          ),
    [rows, stored],
  );
}

export function useThreadSwipes() {
  return useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadSwipes ?? DEFAULT_THREAD_SWIPES)
      : DEFAULT_THREAD_SWIPES,
  );
}
