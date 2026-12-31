import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";

// RN Modals move native window focus and close the keyboard. Keep composer menus in-window.
type Overlay = { readonly children: ReactNode; readonly modal?: boolean };
type Entries = ReadonlyMap<number, Overlay>;

let nextKey = 0;

function allocateKey() {
  return nextKey++;
}
const entries = new Map<number, Overlay>();
const listeners = new Set<() => void>();
let snapshot: Entries = new Map();

function emit() {
  snapshot = new Map(entries);
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return snapshot;
}

export function isModalOverlayOpen(overlays: Entries = snapshot) {
  return [...overlays.values()].some((overlay) => overlay.modal);
}

export function OverlayPortal(props: Overlay) {
  const [key] = useState(allocateKey);

  // RN has no createPortal, so projecting into the out-of-tree host has to
  // happen after commit. No dependency array: re-project after every render so
  // the host always shows the current content (menus re-render while open —
  // drill-in, theme).
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- projects children into the out-of-tree overlay host store after every commit
  useEffect(() => {
    entries.set(key, props);
    emit();
  });

  // Removal is unmount-only: deleting on every re-projection would move the
  // entry to the end of the map and restack it above overlays opened later.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- removes this entry from the overlay host store on unmount
  useEffect(
    () => () => {
      entries.delete(key);
      emit();
    },
    [key],
  );

  return null;
}

export function OverlayPortalHost({ children }: { children: ReactNode }) {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const modal = isModalOverlayOpen(current);

  return (
    <>
      <View
        className="flex-1"
        collapsable={false}
        accessibilityElementsHidden={modal}
        importantForAccessibility={modal ? "no-hide-descendants" : "auto"}
      >
        {children}
      </View>
      {[...current.entries()].map(([key, overlay]) => (
        <View
          key={key}
          collapsable={false}
          accessibilityViewIsModal={overlay.modal}
          pointerEvents="box-none"
          className="absolute inset-0"
        >
          {overlay.children}
        </View>
      ))}
    </>
  );
}
