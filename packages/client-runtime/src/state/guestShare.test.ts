import { describe, expect, it } from "vite-plus/test";
import { GuestShareId, type ThreadGuestShare } from "@supaterm/contracts";

import { canShareWithGuest, guestShareLevels, resolveGuestShareChoice } from "./guestShare.ts";

const environment = { capabilities: { guestLinksForMany: true } };

describe("canShareWithGuest", () => {
  it("requires permission, the beta and a server that has these links, and respects the environment's remote client policy", () => {
    const enabled = { environment, settings: { guestSharingEnabled: true } };
    expect(canShareWithGuest(true, enabled)).toBe(true);
    expect(canShareWithGuest(false, enabled)).toBe(false);
    expect(canShareWithGuest(true, undefined)).toBe(false);
    expect(canShareWithGuest(true, { ...enabled, environment: { capabilities: {} } })).toBe(false);
    expect(canShareWithGuest(true, { environment, settings: { guestSharingEnabled: false } })).toBe(
      false,
    );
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
  it("offers View and control only to a user who may run the thread", () => {
    const enabled = { environment, settings: { guestSharingEnabled: true } };
    expect(guestShareLevels(true, true, enabled)).toEqual(["view", "send"]);
    expect(guestShareLevels(true, false, enabled)).toEqual(["view"]);
    expect(guestShareLevels(false, true, enabled)).toEqual([]);
  });
});

describe("resolveGuestShareChoice", () => {
  const share: ThreadGuestShare = {
    id: GuestShareId.make("share-1"),
    host: "share.supaterm.com",
    createdAt: "2026-10-23T10:00:00.000Z",
    expiresAt: "2026-10-24T10:00:00.000Z",
    guestName: null,
    messages: [],
    access: "send",
  };
  it("keeps the live link until a pick changes it, and never offers more than the user may", () => {
    const both = ["view", "send"] as const;
    const choose = (
      picked: "view" | "send" | null,
      levels: ReadonlyArray<"view" | "send"> = both,
      live: ThreadGuestShare | null = share,
    ) => resolveGuestShareChoice({ share: live, picked, levels });
    expect(choose(null)).toEqual({ access: "send", replaces: false });
    expect(choose("view")).toEqual({ access: "view", replaces: true });
    expect(choose(null, ["view"])).toEqual({ access: "view", replaces: true });
    expect(choose(null, both, null)).toEqual({ access: "view", replaces: false });
  });
});
