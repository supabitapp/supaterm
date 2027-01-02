import { expect, it } from "vite-plus/test";

import { threadRouteMissesFamily, threadRouteVisibility } from "./thread-route-family";

it.each([
  ["a subagent listed without its parent", true, "missing", true],
  ["a thread the list leaves out", false, "none", true],
  ["an unlisted subagent whose parent is unlisted too", false, "missing", true],
  ["a thread with a hidden tag of its own", true, "none", false],
  ["a subagent of a hidden parent", true, "loaded", false],
  ["an unlisted subagent of a hidden parent", false, "loaded", false],
] as const)("asks for the family of %s: %s %s", (_name, listed, parent, misses) => {
  expect(threadRouteMissesFamily({ tagVisibility: "hidden", listed, parent })).toBe(misses);
  expect(threadRouteMissesFamily({ tagVisibility: "visible", listed, parent })).toBe(false);
});

it("waits for the family's answer, and keeps an open thread on screen meanwhile", () => {
  const hidden = { tagVisibility: "hidden", wasOpen: false } as const;
  expect(threadRouteVisibility({ ...hidden, awaitsFamily: true })).toBe("pending");
  expect(threadRouteVisibility({ ...hidden, awaitsFamily: true, wasOpen: true })).toBe("visible");
  expect(threadRouteVisibility({ ...hidden, awaitsFamily: false, wasOpen: true })).toBe("hidden");
});
