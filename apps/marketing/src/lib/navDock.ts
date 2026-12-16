import { BOLT_SHAPE } from "@supaterm/brand/bolt";
import { clamp01, smooth } from "@supaterm/brand/motions";

import { BOLT_SCALE } from "./floatingB";

// B's height on screen as a share of its .floating-b box, whose canvas is 160% of the box.
const BOLT_HEIGHT = (1.6 * BOLT_SCALE * BOLT_SHAPE.height) / 1000;

/**
 * Flies the hero's B into the nav's slot as the page scrolls. B rises with the page, so it reaches
 * the nav's height exactly as it lands; on the way it drifts left and shrinks to the slot's size,
 * then the nav's own B takes over in place.
 */
export function dockIntoNav(nav: HTMLElement, mark: HTMLElement) {
  const slot = nav.querySelector<HTMLElement>(".nav-brand-bolt");
  if (!slot) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dx = 0;
  let shrink = 1;
  let distance = 1;
  let docked: boolean | null = null;

  const update = () => {
    const p = clamp01(scrollY / distance);
    if (!reduce) {
      mark.style.setProperty("--fly-x", `${(dx * smooth(p)).toFixed(2)}px`);
      mark.style.setProperty("--fly-k", (shrink ** p).toFixed(4));
    }
    const opened = reduce ? Number(p >= 1) : smooth((p - 0.7) / 0.3);
    nav.style.setProperty("--dock-open", opened.toFixed(3));
    const landed = p >= 1;
    if (landed === docked) return;
    nav.classList.toggle("has-bolt", landed);
    mark.style.visibility = landed ? "hidden" : "";
    if (landed && docked === false && !reduce) nav.classList.add("is-struck");
    docked = landed;
  };

  const remeasure = () => {
    const from = mark.getBoundingClientRect();
    const to = slot.getBoundingClientRect();
    dx = to.left + to.width / 2 - (from.left + from.width / 2);
    shrink = to.height / (from.height * BOLT_HEIGHT);
    distance = Math.max(1, from.top + scrollY + from.height / 2 - (to.top + to.height / 2));
    update();
  };

  let frame: number | undefined;
  const schedule = () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  slot.addEventListener("animationend", () => nav.classList.remove("is-struck"));
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", remeasure);
  addEventListener("load", remeasure);
  remeasure();
}
