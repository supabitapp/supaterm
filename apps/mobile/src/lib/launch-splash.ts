import { useSyncExternalStore } from "react";
import { perfProbe } from "../features/development/perf-probe-hooks";

/** The native launch splash: showing, held until Welcome has drawn its first frame, or gone. */
type LaunchSplashPhase = "showing" | "held" | "hidden";

let phase: LaunchSplashPhase = "showing";
const listeners = new Set<() => void>();

function enter(next: LaunchSplashPhase) {
  if (phase === next) return;
  phase = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Read in effects: a hold can start in a layout effect of the same commit. */
export const launchSplashPhase = () => phase;

export function useLaunchSplashPhase() {
  return useSyncExternalStore(subscribe, launchSplashPhase);
}

/** Runs `task` once the native launch splash is gone. */
export function whenLaunchSplashHidden(task: () => void): void {
  if (phase === "hidden") {
    task();
    return;
  }
  const stop = subscribe(() => {
    if (phase !== "hidden") return;
    stop();
    task();
  });
}

// Welcome draws its first frame in a few frames; the limit keeps a failure from holding the splash.
const WELCOME_HOLD_MS = 2_000;

/** Welcome's first frame redraws the splash, so holding the splash until then hides the handoff. */
export function holdLaunchSplashForWelcome() {
  if (phase !== "showing") return;
  enter("held");
  setTimeout(releaseLaunchSplashForWelcome, WELCOME_HOLD_MS);
}

export function releaseLaunchSplashForWelcome() {
  if (phase === "held") enter("showing");
}

export function markLaunchSplashHidden() {
  if (phase !== "hidden") perfProbe?.startup("splash-hidden");
  enter("hidden");
}
