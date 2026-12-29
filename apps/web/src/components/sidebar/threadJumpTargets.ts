import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@supaterm/contracts/keybindings";
import { useSyncExternalStore } from "react";

import { createThreadPickerSource } from "@supaterm/client-runtime/thread-jump-hints";
import type { SidebarListItem, SidebarRow } from "../Sidebar.logic";

export const sidebarPickerSource = createThreadPickerSource<readonly SidebarListItem[]>();

let targets: ReadonlyArray<SidebarRow> = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishThreadJumpTargets(orderedRows: ReadonlyArray<SidebarRow>): void {
  const next = orderedRows.slice(0, THREAD_JUMP_KEYBINDING_COMMANDS.length);
  if (next.length === targets.length && next.every((row, index) => row.key === targets[index]?.key))
    return;
  targets = next;
  for (const listener of listeners) listener();
}

/** The rows the jump shortcuts open, in shortcut order, as the sidebar last rendered them. */
export function useThreadJumpTargets(): ReadonlyArray<SidebarRow> {
  return useSyncExternalStore(subscribe, () => targets);
}
