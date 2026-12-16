import { BOLT_SHAPE } from "@supaterm/brand/bolt";

import { BOLT_SCALE } from "./floatingB";

// B's height on screen as a share of its .floating-b box, whose canvas is 160% of the box.
const BOLT_HEIGHT = (1.6 * BOLT_SCALE * BOLT_SHAPE.height) / 1000;

/**
 * Flies the hero's B into the nav's slot as the page scrolls. B rises with the page, so it reaches
 * the nav's height exactly as it lands; CSS scroll-driven animations drift and shrink it on the way.
 * This measures the flight and swaps in the nav's own B at the landing.
 */
export function dockIntoNav(nav: HTMLElement, mark: HTMLElement) {
  const slot = nav.querySelector<HTMLElement>(".nav-brand-bolt");
  if (!slot) return;
  const strike = matchMedia("(prefers-reduced-motion: no-preference)").matches;
  const root = document.documentElement.style;
  let distance = Infinity;
  let docked: boolean | null = null;

  const update = () => {
    const landed = scrollY >= distance;
    if (landed === docked) return;
    nav.classList.toggle("has-bolt", landed);
    mark.toggleAttribute("data-docked", landed);
    if (landed && docked === false && strike) nav.classList.add("is-struck");
    docked = landed;
  };

  const remeasure = () => {
    const from = mark.getBoundingClientRect();
    const to = slot.getBoundingClientRect();
    distance = Math.max(1, from.top + scrollY + from.height / 2 - (to.top + to.height / 2));
    root.setProperty("--dock-distance", `${distance.toFixed(2)}px`);
    root.setProperty(
      "--dock-x",
      `${(to.left + to.width / 2 - (from.left + from.width / 2)).toFixed(2)}px`,
    );
    root.setProperty("--dock-k", (to.height / (from.height * BOLT_HEIGHT)).toFixed(4));
    update();
  };

  slot
    .querySelector("svg")
    ?.addEventListener("animationend", () => nav.classList.remove("is-struck"));
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", remeasure);
  addEventListener("load", remeasure);
  remeasure();
}
