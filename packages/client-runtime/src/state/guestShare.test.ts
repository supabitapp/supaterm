import { describe, expect, it } from "vite-plus/test";
import { GuestShareId } from "@supaterm/contracts/baseSchemas";
import type { ThreadGuestShare } from "@supaterm/contracts/guestShare";

import {
  canShareWithGuest,
  guestLinkPause,
  guestShareLevels,
  resolveGuestShareChoice,
} from "./guestShare.ts";

const environment = { capabilities: { guestLinksForMany: true } };

describe("canShareWithGuest", () => {
  it("requires permission, the beta and a server that has these links, and respects the environment's remote client policy", () => {
    const enabled = {
      environment,
      settings: { guestSharingEnabled: true, publicRelayEnabled: true },
    };
    expect(canShareWithGuest(true, enabled)).toBe(true);
    expect(canShareWithGuest(false, enabled)).toBe(false);
    expect(canShareWithGuest(true, undefined)).toBe(false);
    expect(canShareWithGuest(true, { ...enabled, environment: { capabilities: {} } })).toBe(false);
    expect(
      canShareWithGuest(true, {
        environment,
        settings: { guestSharingEnabled: false, publicRelayEnabled: true },
      }),
    ).toBe(false);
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
    const enabled = {
      environment,
      settings: { guestSharingEnabled: true, publicRelayEnabled: true },
    };
    expect(guestShareLevels(true, true, enabled)).toEqual(["view", "send"]);
    expect(guestShareLevels(true, false, enabled)).toEqual(["view"]);
    expect(guestShareLevels(false, true, enabled)).toEqual([]);
  });
});

describe("guestLinkPause", () => {
  it("points to the setting that is off, unless the organization holds it off", () => {
    const pause = (
      settings: { guestSharingEnabled: boolean; publicRelayEnabled: boolean },
      lockedSettings: ReadonlyArray<string> = [],
    ) =>
      guestLinkPause({
        environment,
        settings,
        managedPolicy: { organization: "Example", lockedSettings },
      });
    const noLinks = { guestSharingEnabled: false, publicRelayEnabled: true };
    const noRelay = { guestSharingEnabled: true, publicRelayEnabled: false };
    expect(pause({ guestSharingEnabled: true, publicRelayEnabled: true })).toBeNull();
    expect(pause(noLinks)).toContain("Labs");
    expect(pause(noRelay)).toContain("Encrypted Relay");
    expect(pause(noLinks, ["guestSharingEnabled"])).toContain("organization");
    expect(pause(noRelay, ["publicRelayEnabled"])).toContain("organization");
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
      pickedDuration: "hour" | "day" | "week" | null = null,
    ) => resolveGuestShareChoice({ share: live, picked, pickedDuration, levels });
    expect(choose(null)).toEqual({ access: "send", duration: "day", replaces: false });
    expect(choose("view")).toEqual({ access: "view", duration: "day", replaces: true });
    expect(choose(null, ["view"])).toEqual({ access: "view", duration: "day", replaces: true });
    expect(choose(null, both, null)).toEqual({ access: "view", duration: "day", replaces: false });
    expect(choose(null, both, share, "week")).toEqual({
      access: "send",
      duration: "week",
      replaces: true,
    });
  });
});
