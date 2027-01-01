import { useMatches } from "@tanstack/react-router";
import { createContext, use, useEffect, useState } from "react";

import { isAppModalPage } from "../sidebar/mainAppLocation";

/** True for a thread kept mounted under Settings or Usage; its global shortcuts stand down. */
export const BackgroundThreadContext = createContext(false);

/**
 * True only while Settings or Usage covers this thread. A workflow step's thread also stands its
 * global shortcuts down, yet stays usable.
 */
export function useHiddenUnderAppModal(): boolean {
  const background = use(BackgroundThreadContext);
  const modalOpen = useMatches({
    select: (matches) => matches.some((match) => isAppModalPage(match.pathname)),
  });
  return background && modalOpen;
}

/**
 * `inert` under a modal, applied a frame after it paints: Chromium restyles the whole thread
 * when inertness flips, so flipping it with the modal delays Settings on longer threads.
 * The modal holds focus and pointer input for that frame; clearing stays immediate.
 */
export function useDeferredBackgroundInert(background: boolean): boolean {
  const [inert, setInert] = useState(false);
  // Reset in the closing commit, so the next open defers again instead of reusing this one.
  if (!background && inert) setInert(false);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- animation frames after the modal paints, so applying inert does not restyle the thread ahead of it
  useEffect(() => {
    if (!background) return;
    let secondFrameId = 0;
    const firstFrameId = window.requestAnimationFrame(() => {
      secondFrameId = window.requestAnimationFrame(() => setInert(true));
    });
    return () => {
      window.cancelAnimationFrame(firstFrameId);
      window.cancelAnimationFrame(secondFrameId);
    };
  }, [background]);

  return background && inert;
}
