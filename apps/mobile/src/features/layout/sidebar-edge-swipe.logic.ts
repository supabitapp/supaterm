// Gesture handler reports translation from activation, so this is ~10 pt short of the real drag.
const COMMIT_DISTANCE = 60;
const RELEASE_VELOCITY = 500;
const RETREAT_VELOCITY = 100;

/** Whether a release from the content's leading edge toggles the sidebar: right opens, left closes. */
export function sidebarEdgeSwipeToggles(input: {
  readonly sidebarVisible: boolean;
  readonly translationX: number;
  readonly velocityX: number;
}) {
  const direction = input.sidebarVisible ? -1 : 1;
  const distance = input.translationX * direction;
  const velocity = input.velocityX * direction;
  if (distance <= 0 || velocity < -RETREAT_VELOCITY) return false;
  return distance >= COMMIT_DISTANCE || velocity >= RELEASE_VELOCITY;
}
