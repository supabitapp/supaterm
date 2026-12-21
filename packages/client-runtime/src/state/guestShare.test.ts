import { describe, expect, it } from "vite-plus/test";

import { canShareWithGuest, guestShareLevels } from "./guestShare.ts";

describe("canShareWithGuest", () => {
  it("requires permission and the beta, and respects the environment's remote client policy", () => {
    const enabled = { settings: { guestSharingEnabled: true } };
    expect(canShareWithGuest(true, enabled)).toBe(true);
    expect(canShareWithGuest(false, enabled)).toBe(false);
    expect(canShareWithGuest(true, undefined)).toBe(false);
    expect(canShareWithGuest(true, { settings: { guestSharingEnabled: false } })).toBe(false);
    expect(
      canShareWithGuest(true, {
        ...enabled,
        managedPolicy: {
          organization: "Example",
          lockedSettings: [],
          limits: { clients: ["desktop"] },
        },
      }),
    ).toBe(false);
    expect(
      canShareWithGuest(true, {
        ...enabled,
        managedPolicy: { organization: "Example", lockedSettings: [] },
      }),
    ).toBe(true);
  });
});

describe("guestShareLevels", () => {
  it("offers Can send only to a user who may run the thread", () => {
    const enabled = { settings: { guestSharingEnabled: true } };
    expect(guestShareLevels(true, true, enabled)).toEqual(["view", "suggest", "send"]);
    expect(guestShareLevels(true, false, enabled)).toEqual(["view", "suggest"]);
    expect(guestShareLevels(false, true, enabled)).toEqual([]);
  });
});
