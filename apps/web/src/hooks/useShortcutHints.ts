import { useSyncExternalStore } from "react";
import { createStore } from "zustand/vanilla";
import { deadlineAfter, deadlineStore, type ClockStore } from "@supaterm/client-runtime/clock";
import { isMacPlatform } from "@supaterm/shared/keybindings";
import { shortcutModifierStore } from "../shortcutModifierState";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { isTerminalFocused, subscribeToTerminalFocusChanges } from "../lib/terminalFocus";
import { isModelPickerOpen, subscribeToModelPickerVisibility } from "../modelPickerVisibility";
import {
  isRecentThreadSwitcherOpen,
  subscribeToRecentThreadSwitcherOpen,
} from "../components/recentThreads/recentThreadVisitsStore";

const openShortcutPickers = createStore(() => 0);

export function registerShortcutPicker() {
  openShortcutPickers.setState((count) => count + 1);
  return () => openShortcutPickers.setState((count) => count - 1);
}

/** Whether the current modifier combination, including none, has been held unchanged for `delayMs`. */
function createModifierHoldStore(delayMs: number): ClockStore<boolean> {
  const listeners = new Set<() => void>();
  let held = false;
  let stopDeadline = () => {};
  let stopModifiers: (() => void) | null = null;

  const setHeld = (next: boolean) => {
    if (held === next) return;
    held = next;
    for (const listener of listeners) listener();
  };
  const onModifiersChange = () => {
    stopDeadline();
    const deadline = deadlineStore(deadlineAfter(delayMs));
    stopDeadline = deadline.subscribe(() => setHeld(true));
    // A deadline another subscriber already passed never notifies a late joiner.
    setHeld(deadline.getSnapshot());
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      if (stopModifiers === null) {
        stopModifiers = shortcutModifierStore.subscribe(onModifiersChange);
        onModifiersChange();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopModifiers?.();
        stopModifiers = null;
        stopDeadline();
        stopDeadline = () => {};
        held = false;
      };
    },
    getSnapshot: () => held,
  };
}

const modifierHold = createModifierHoldStore(200);

export function subscribeToHintInputs(listener: () => void): () => void {
  const unsubscribeHold = modifierHold.subscribe(listener);
  // The snapshot reads the modifiers; the hold stays silent when it is true across a change.
  const unsubscribeModifiers = shortcutModifierStore.subscribe(listener);
  const unsubscribeFocus = subscribeToTerminalFocusChanges(listener);
  const unsubscribePalette = useCommandPaletteStore.subscribe(listener);
  const unsubscribePicker = openShortcutPickers.subscribe(listener);
  const unsubscribeModelPicker = subscribeToModelPickerVisibility(listener);
  const unsubscribeSwitcher = subscribeToRecentThreadSwitcherOpen(listener);
  return () => {
    unsubscribeHold();
    unsubscribeModifiers();
    unsubscribeFocus();
    unsubscribePalette();
    unsubscribePicker();
    unsubscribeModelPicker();
    unsubscribeSwitcher();
  };
}

export function shortcutHintsAvailable() {
  return (
    modifierHold.getSnapshot() &&
    !isRecentThreadSwitcherOpen() &&
    !useCommandPaletteStore.getState().open &&
    !isModelPickerOpen() &&
    openShortcutPickers.getState() === 0 &&
    !isTerminalFocused()
  );
}

export function useShortcutHints(allowAlt = false) {
  return useSyncExternalStore(subscribeToHintInputs, () => {
    if (!shortcutHintsAvailable()) return false;
    const { metaKey, ctrlKey, shiftKey, altKey } = shortcutModifierStore.getSnapshot();
    return (
      !shiftKey &&
      (allowAlt || !altKey) &&
      (isMacPlatform(navigator.platform) ? metaKey && !ctrlKey : ctrlKey && !metaKey)
    );
  });
}
