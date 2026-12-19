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
  it("offers Can send only to a user who may run the thread, on an environment that allows it", () => {
    const enabled = { settings: { guestSharingEnabled: true } };
    const limited = (maxGuestAccess: "none" | "suggest") => ({
      ...enabled,
      managedPolicy: { organization: "Example", lockedSettings: [], limits: { maxGuestAccess } },
    });
    expect(guestShareLevels(true, true, enabled)).toEqual(["suggest", "send"]);
    expect(guestShareLevels(true, false, enabled)).toEqual(["suggest"]);
    expect(guestShareLevels(true, true, limited("suggest"))).toEqual(["suggest"]);
    expect(guestShareLevels(true, true, limited("none"))).toEqual([]);
    expect(guestShareLevels(false, true, enabled)).toEqual([]);
  });
});
