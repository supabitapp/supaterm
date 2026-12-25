import { expect, it } from "vite-plus/test";

import { isSameOriginPath } from "./pairingReturnPath";

it("returns after pairing only to a path on this origin", () => {
  expect(isSameOriginPath("/env-1/thread-1?prompt=go#top")).toBe(true);
  for (const elsewhere of ["//evil.test/a", "/\\evil.test", "https://evil.test/", "evil", ""]) {
    expect(isSameOriginPath(elsewhere)).toBe(false);
  }
});
