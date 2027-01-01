import * as ThreadUndo from "@supaterm/client-runtime/state/thread-undo";
import { useSyncExternalStore } from "react";

export interface ThreadUndoClaim {
  readonly isCurrent: () => boolean;
  readonly finish: () => void;
}

type UndoNotice = {
  readonly action: "Done" | "Snoozed" | "Unpinned";
  /** Names the affected threads, so stacked notices can be told apart. */
  readonly title: string;
  readonly count?: number;
  readonly sequence: number;
  readonly claim: ThreadUndoClaim;
  readonly undo: () => Promise<void>;
};

const UNDO_WINDOW_MS = 5_000;

/** Oldest first, by when the action started. */
let notices: ReadonlyArray<UndoNotice> = [];
const expiries = new Map<UndoNotice, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function publish(next: ReadonlyArray<UndoNotice>) {
  notices = next;
  for (const listener of listeners) listener();
}

function scheduleExpiry(notice: UndoNotice) {
  clearTimeout(expiries.get(notice));
  expiries.set(
    notice,
    setTimeout(() => dismissThreadUndoNotice(notice), UNDO_WINDOW_MS),
  );
}

export function readThreadUndoNotices() {
  return notices;
}

export function dismissThreadUndoNotice(notice: UndoNotice) {
  if (!notices.includes(notice)) return;
  clearTimeout(expiries.get(notice));
  expiries.delete(notice);
  publish(notices.filter((entry) => entry !== notice));
  notice.claim.finish();
}

/** Gives every notice a full undo window again, for when the user opens the stack to choose one. */
export function extendThreadUndoNotices() {
  for (const notice of notices) scheduleExpiry(notice);
}

ThreadUndo.subscribe(() => {
  for (const notice of notices) {
    if (!notice.claim.isCurrent()) dismissThreadUndoNotice(notice);
  }
});

export function showThreadUndoNotice(offer: UndoNotice) {
  if (!offer.claim.isCurrent()) {
    offer.claim.finish();
    return;
  }
  const notice: UndoNotice = {
    ...offer,
    undo: async () => {
      if (!notices.includes(notice) || !offer.claim.isCurrent()) return;
      dismissThreadUndoNotice(notice);
      await offer.undo();
    },
  };
  // A slow batch can finish after a newer action, whose notice stays in front.
  publish([...notices, notice].sort((a, b) => a.sequence - b.sequence));
  scheduleExpiry(notice);
}

export function useThreadUndoNotices() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, readThreadUndoNotices);
}
