import type { threadRouteTagVisibility } from "@supaterm/client-runtime/state/threads";

type Visibility = ReturnType<typeof threadRouteTagVisibility>;

/**
 * Whether the thread's family can still turn a hidden thread visible. The saved thread list can
 * leave out the thread, or hold a subagent without its older Done parent, and both read as hidden.
 */
export function threadRouteMissesFamily(input: {
  readonly tagVisibility: Visibility;
  readonly listed: boolean;
  readonly parent: "none" | "missing" | "loaded";
}): boolean {
  if (input.tagVisibility !== "hidden") return false;
  return input.listed ? input.parent === "missing" : input.parent !== "loaded";
}

/** What the route shows, given whether its family is still awaited. A thread already open stays. */
export function threadRouteVisibility(input: {
  readonly tagVisibility: Visibility;
  readonly awaitsFamily: boolean;
  readonly wasOpen: boolean;
}): Visibility {
  if (!input.awaitsFamily) return input.tagVisibility;
  return input.wasOpen ? "visible" : "pending";
}
