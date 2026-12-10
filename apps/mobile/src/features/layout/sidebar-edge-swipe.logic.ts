export const SIDEBAR_EDGE_SWIPE_WIDTH = 24;
/** How far UIKit's sidebar resize handle reaches into the content beside it. */
export const SIDEBAR_RESIZE_GRAB_WIDTH = 24;
const DISTANCE_FRACTION = 0.25;
const RELEASE_VELOCITY = 500;
const RETREAT_VELOCITY = 100;

/** Whether a release from the content's leading edge toggles the sidebar: right opens, left closes. */
export function sidebarEdgeSwipeToggles(input: {
  readonly sidebarVisible: boolean;
  readonly sidebarWidth: number;
  readonly translationX: number;
  readonly velocityX: number;
}) {
  const direction = input.sidebarVisible ? -1 : 1;
  const distance = input.translationX * direction;
  const velocity = input.velocityX * direction;
  if (distance <= 0 || velocity < -RETREAT_VELOCITY) return false;
  return distance >= input.sidebarWidth * DISTANCE_FRACTION || velocity >= RELEASE_VELOCITY;
}
