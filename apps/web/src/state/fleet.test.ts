import { fleetAnswering, fleetInvitationUrl } from "@supaterm/client-runtime/state/fleet";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetEnrollmentId,
  FleetId,
  type FleetInvitation,
  type FleetSelfStatus,
} from "@supaterm/contracts/fleet";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

const fleetId = FleetId.make("f".repeat(43));

it("asks a computer whose own membership works before one that is on hold", () => {
  const computer = (label: string, selfStatus: FleetSelfStatus | null) => ({
    label,
    snapshot: {
      fleet:
        selfStatus === null
          ? null
          : {
              fleetId,
              self: FleetEnrollmentId.make("a".repeat(43)),
              selfStatus,
              digest: "",
              members: [],
            },
    },
  });
  expect(
    fleetAnswering([
      computer("alone", null),
      computer("on hold", "suspended"),
      computer("first", "active"),
      computer("second", "active"),
    ]).map(({ label }) => label),
  ).toEqual(["first"]);
});

it("links to addresses of the inviter only, and to nothing when it has none", () => {
  const invitation: FleetInvitation = {
    id: "one",
    kind: "computer",
    fleetId,
    credential: "SECRET",
    expiresAt: DateTime.makeUnsafe("2030-01-01T00:00:00Z"),
  };
  const host = { environmentId: EnvironmentId.make("studio"), urls: [] };
  expect(fleetInvitationUrl(invitation, host)).toBeNull();
  const url = fleetInvitationUrl(invitation, {
    ...host,
    urls: ["https://studio.example.ts.net", "https://studio.example.com"],
  });
  expect(resolveRemotePairingTarget({ pairingUrl: url! })).toMatchObject({
    credential: "SECRET",
    httpBaseUrl: "https://studio.example.ts.net/",
    routes: ["https://studio.example.com/"],
    environmentId: "studio",
    fleet: { kind: "computer", fleetId },
  });
});
