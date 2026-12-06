import { flushSync } from "react-dom";

import { EASE_IN } from "../../lib/motion";

export const DRAFT_HERO_TRANSITION_ANIMATION_ID = "supaterm-draft-hero-transition";
export const MOBILE_COMPOSER_VIEW_TRANSITION_NAME = "supaterm-mobile-composer";
const MOBILE_COMPOSER_TRANSITION_DURATION_PROPERTY = "--mobile-composer-transition-duration";

type ComposerViewTransition = {
  readonly finished: Promise<void>;
};

let activeMobileComposerTransition: Promise<void> | null = null;

type ComposerViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ComposerViewTransition;
};

export async function waitForDraftHeroTransition(): Promise<void> {
  const mobileComposerTransition = activeMobileComposerTransition;
  if (typeof document === "undefined" || typeof document.getAnimations !== "function") {
    await mobileComposerTransition;
    return;
  }

  const activeTransitions = document
    .getAnimations()
    .filter((animation) => animation.id === DRAFT_HERO_TRANSITION_ANIMATION_ID);

  await Promise.all([
    mobileComposerTransition,
    ...activeTransitions.map(async (animation) => {
      try {
        await animation.finished;
      } catch {}
    }),
  ]);
}

// Only a mobile view transition flushes `update` (its new snapshot must show it) and returns a
// promise; otherwise it runs inline so its state batches with the caller's. Errors never block.
export function runMobileComposerTransition(
  update: () => void,
  options: { active: boolean; durationMs: number },
): Promise<void> | undefined {
  if (typeof document === "undefined" || typeof window === "undefined") {
    runInlineUpdate(update);
    return;
  }

  const transitionDocument = document as ComposerViewTransitionDocument;
  const mobileViewport = window.matchMedia?.("(max-width: 639px)").matches ?? false;
  const prefersReducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const startViewTransition = transitionDocument.startViewTransition?.bind(transitionDocument);
  if (!options.active || !mobileViewport || prefersReducedMotion || !startViewTransition) {
    runInlineUpdate(update);
    return;
  }

  return new Promise<void>((resolveUpdated) => {
    let updateStarted = false;
    const runUpdate = () => {
      if (updateStarted) return;
      updateStarted = true;
      try {
        flushSync(update);
      } finally {
        resolveUpdated();
      }
    };
    void runViewTransition(startViewTransition, runUpdate, options.durationMs);
  });
}

function runInlineUpdate(update: () => void) {
  try {
    update();
  } catch {}
}

async function runViewTransition(
  startViewTransition: (update: () => void) => ComposerViewTransition,
  runUpdate: () => void,
  durationMs: number,
) {
  const root = document.documentElement;
  let transitionFinished: Promise<void> | null = null;
  root.style.setProperty(MOBILE_COMPOSER_TRANSITION_DURATION_PROPERTY, `${String(durationMs)}ms`);
  root.dataset.mobileComposerRouteTransition = "true";
  try {
    const transition = startViewTransition(runUpdate);
    transitionFinished = transition.finished.catch(() => undefined);
    activeMobileComposerTransition = transitionFinished;
    try {
      await transition.finished;
    } catch {
      runInlineUpdate(runUpdate);
    }
  } catch {
    runInlineUpdate(runUpdate);
  } finally {
    if (activeMobileComposerTransition === transitionFinished) {
      activeMobileComposerTransition = null;
    }
    delete root.dataset.mobileComposerRouteTransition;
    root.style.removeProperty(MOBILE_COMPOSER_TRANSITION_DURATION_PROPERTY);
  }
}

/**
 * Copies what leaves the hero on send while it is still laid out, so playDraftHeroExit can fade
 * it after React removes the originals. The copies sit in a layer the size of the hero, which
 * clips them as the hero did.
 */
export function captureDraftHeroExit(hero: HTMLElement): HTMLElement | null {
  const frame = hero.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = `position:absolute;left:${frame.left}px;top:${frame.top}px;width:${frame.width}px;height:${frame.height}px;overflow:hidden;pointer-events:none`;
  for (const part of hero.querySelectorAll<HTMLElement>("[data-draft-hero-exit]")) {
    const rect = part.getBoundingClientRect();
    const ghost = part.cloneNode(true);
    if (!(ghost instanceof HTMLElement) || rect.bottom <= frame.top || rect.top >= frame.bottom) {
      continue;
    }
    // A copy leaves the containers its display depended on, so it takes the display it had.
    ghost.style.cssText = `position:absolute;left:${rect.left - frame.left}px;top:${rect.top - frame.top}px;width:${rect.width}px;margin:0;display:${getComputedStyle(part).display}`;
    layer.append(ghost);
  }
  return layer.childElementCount > 0 ? layer : null;
}

/**
 * Fades the captured copies out where they stood while the composer docks, each a few pixels
 * toward the side it names. The layer goes first in `host`, under the composer that moves over
 * it, and is placed by the host's own box because the capture measured the viewport.
 */
export function playDraftHeroExit(
  layer: HTMLElement,
  host: HTMLElement,
  composerDurationMs: number,
): void {
  host.prepend(layer);
  const origin = host.getBoundingClientRect();
  layer.style.left = `${Number.parseFloat(layer.style.left) - origin.left}px`;
  layer.style.top = `${Number.parseFloat(layer.style.top) - origin.top}px`;
  const exits = Array.from(layer.children, (ghost) =>
    ghost.animate(
      [
        { opacity: 1, translate: "0 0" },
        {
          opacity: 0,
          translate: ghost.getAttribute("data-draft-hero-exit") === "up" ? "0 -6px" : "0 8px",
        },
      ],
      { duration: composerDurationMs * 0.75, easing: EASE_IN, fill: "forwards" },
    ),
  );
  void Promise.allSettled(exits.map((exit) => exit.finished)).then(() => layer.remove());
}
