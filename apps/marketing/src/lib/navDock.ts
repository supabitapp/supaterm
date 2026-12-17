/**
 * Flies the hero's B into the nav's B as the page scrolls. B rises with the page, so it reaches the
 * nav's height exactly as it lands; CSS scroll-driven animations drift and shrink it on the way.
 * This measures the flight and marks whichever B is out of sight idle, so only one draws.
 */
export function dockIntoNav(mark: HTMLElement, navMark: HTMLElement) {
  const root = document.documentElement.style;
  let distance = Infinity;
  let docked: boolean | null = null;

  const update = () => {
    const landed = scrollY >= distance;
    if (landed === docked) return;
    mark.toggleAttribute("data-idle", landed);
    navMark.toggleAttribute("data-idle", !landed);
    docked = landed;
  };

  const remeasure = () => {
    const from = mark.getBoundingClientRect();
    const to = navMark.getBoundingClientRect();
    distance = Math.max(1, from.top + scrollY + from.height / 2 - (to.top + to.height / 2));
    root.setProperty("--dock-distance", `${distance.toFixed(2)}px`);
    root.setProperty(
      "--dock-x",
      `${(to.left + to.width / 2 - (from.left + from.width / 2)).toFixed(2)}px`,
    );
    root.setProperty("--dock-k", (to.width / from.width).toFixed(4));
    update();
  };

  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", remeasure);
  addEventListener("load", remeasure);
  remeasure();
}
