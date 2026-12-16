import { BOLT_SHAPE } from "@supaterm/brand/bolt";

import { BOLT_SCALE } from "./floatingB";

// B's height on screen as a share of its .floating-b box, whose canvas is 160% of the box.
const BOLT_HEIGHT = (1.6 * BOLT_SCALE * BOLT_SHAPE.height) / 1000;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const u = clamp01(value);
  return u * u * (3 - 2 * u);
};

/**
 * Flies the hero's B into the nav's slot as the page scrolls. B rises with the page, so it reaches
 * the nav's height exactly as it lands; on the way it drifts left and shrinks to the slot's size,
 * then the nav's own B takes over in place.
 */
export function dockIntoNav(nav: HTMLElement, mark: HTMLElement) {
  const slot = nav.querySelector<HTMLElement>(".nav-brand-bolt");
  const name = nav.querySelector<HTMLElement>(".nav-brand-name");
  if (!slot || !name) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dx = 0;
  let shrink = 1;
  let distance = 1;
  let room = 0;
  let docked: boolean | null = null;

  const measure = () => {
    const from = mark.getBoundingClientRect();
    const to = slot.getBoundingClientRect();
    dx = to.left + to.width / 2 - (from.left + from.width / 2);
    shrink = to.height / (from.height * BOLT_HEIGHT);
    distance = Math.max(1, from.top + scrollY + from.height / 2 - (to.top + to.height / 2));
    room = to.width + parseFloat(getComputedStyle(slot).marginRight);
  };

  const update = () => {
    const p = clamp01(scrollY / distance);
    if (!reduce) {
      mark.style.setProperty("--fly-x", `${(dx * smooth(p)).toFixed(2)}px`);
      mark.style.setProperty("--fly-k", (shrink ** p).toFixed(4));
    }
    const opened = reduce ? Number(p >= 1) : smooth((p - 0.7) / 0.3);
    name.style.transform = `translateX(${((opened - 1) * room).toFixed(2)}px)`;
    const landed = p >= 1;
    if (landed === docked) return;
    nav.classList.toggle("has-bolt", landed);
    mark.style.visibility = landed ? "hidden" : "";
    if (landed && docked === false && !reduce) nav.classList.add("is-struck");
    if (!landed) nav.classList.remove("is-struck");
    docked = landed;
  };

  let frame: number | undefined;
  const schedule = () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  const remeasure = () => {
    measure();
    update();
  };
  slot.addEventListener("animationend", () => nav.classList.remove("is-struck"));
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", remeasure);
  addEventListener("load", remeasure);
  remeasure();
}
