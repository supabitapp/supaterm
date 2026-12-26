import type { ScopedThreadRef } from "@supaterm/contracts/environment";

type MarkDoneOptions = { readonly stopRunning?: boolean };
type MarkDoneAndAdvance = (threadRef: ScopedThreadRef, options?: MarkDoneOptions) => void;

let registeredMarkDoneAndAdvance: MarkDoneAndAdvance | null = null;

export function registerMarkDoneAndAdvance(handler: MarkDoneAndAdvance): () => void {
  registeredMarkDoneAndAdvance = handler;
  return () => {
    if (registeredMarkDoneAndAdvance === handler) registeredMarkDoneAndAdvance = null;
  };
}

/**
 * Returns false when no sidebar is mounted, so the caller marks done in place.
 */
export function markDoneAndAdvance(threadRef: ScopedThreadRef, options?: MarkDoneOptions): boolean {
  if (!registeredMarkDoneAndAdvance) return false;
  registeredMarkDoneAndAdvance(threadRef, options);
  return true;
}

type SnoozeChoice = { readonly snoozedUntil: string };
type SnoozeAndAdvance = (threadRef: ScopedThreadRef, choice: SnoozeChoice) => void;

let registeredSnoozeAndAdvance: SnoozeAndAdvance | null = null;

export function registerSnoozeAndAdvance(handler: SnoozeAndAdvance): () => void {
  registeredSnoozeAndAdvance = handler;
  return () => {
    if (registeredSnoozeAndAdvance === handler) registeredSnoozeAndAdvance = null;
  };
}

/** False means no sidebar is mounted; snooze in place. */
export function snoozeAndAdvance(threadRef: ScopedThreadRef, choice: SnoozeChoice): boolean {
  if (!registeredSnoozeAndAdvance) return false;
  registeredSnoozeAndAdvance(threadRef, choice);
  return true;
}
