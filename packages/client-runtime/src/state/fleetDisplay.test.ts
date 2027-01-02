import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetEnrollmentId,
  FleetId,
  type FleetMember,
  type FleetSelfStatus,
} from "@supaterm/contracts/fleet";
import { describe, expect, it } from "vite-plus/test";

import { fleetHostChoices, fleetMemberActions } from "./fleet.ts";

const digest = (letter: string) => letter.repeat(43);
const home = FleetId.make(digest("h"));
const work = FleetId.make(digest("w"));

const host = (name: string, membership?: { fleetId: FleetId; selfStatus: FleetSelfStatus }) => ({
  environmentId: EnvironmentId.make(name),
  label: name,
  snapshot: {
    fleet:
      membership === undefined
        ? null
        : { ...membership, self: FleetEnrollmentId.make(digest("s")), digest: "", members: [] },
  },
});
const names = (hosts: ReadonlyArray<{ readonly label: string }>) => hosts.map(({ label }) => label);

describe("fleetHostChoices", () => {
  it("offers every computer while none is in a fleet", () => {
    expect(names(fleetHostChoices([host("mac"), host("linux")]))).toEqual(["mac", "linux"]);
  });

  it("asks one active computer per fleet, and lists one that lost its place on its own", () => {
    const active = (fleetId: FleetId) => ({ fleetId, selfStatus: "active" as const });
    expect(
      names(
        fleetHostChoices([
          host("new"),
          host("removed", { fleetId: home, selfStatus: "removed" }),
          host("mac", active(home)),
          host("linux", active(home)),
          host("office", active(work)),
        ]),
      ),
    ).toEqual(["mac", "office", "removed"]);
  });
});

describe("fleetMemberActions", () => {
  const computer: Pick<FleetMember, "kind" | "status" | "deniedHere"> = {
    kind: "computer",
    status: "active",
  };

  it("lets a connected computer leave by itself instead of being removed", () => {
    expect(fleetMemberActions(computer, { access: "on", canLeave: true, canRemove: true })).toEqual(
      ["turn-off", "forget", "leave"],
    );
    expect(
      fleetMemberActions(computer, { access: "off", canLeave: false, canRemove: true }),
    ).toEqual(["turn-on", "forget", "remove"]);
  });

  it("only deletes saved data of a member that is out", () => {
    expect(
      fleetMemberActions(
        { ...computer, status: "removed" },
        { access: "hidden", canLeave: true, canRemove: true },
      ),
    ).toEqual(["forget"]);
    expect(
      fleetMemberActions(
        { kind: "app", status: "removed" },
        { canLeave: false, canRemove: true, isThisApp: true },
      ),
    ).toEqual(["sign-out"]);
  });

  it("changes no membership through a computer that may not", () => {
    expect(
      fleetMemberActions({ kind: "app", status: "active" }, { canLeave: false, canRemove: false }),
    ).toEqual([]);
  });
});
