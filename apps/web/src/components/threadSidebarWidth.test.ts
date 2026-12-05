import { describe, expect, it } from "vite-plus/test";

import { resolveThreadSidebarMinimumWidth } from "./threadSidebarWidth";

describe("thread sidebar width", () => {
  it("keeps room for rem-sized content at a larger interface font", () => {
    expect(resolveThreadSidebarMinimumWidth(222, 20)).toBe(260);
    expect(resolveThreadSidebarMinimumWidth(222, 12)).toBe(222);
  });
});
