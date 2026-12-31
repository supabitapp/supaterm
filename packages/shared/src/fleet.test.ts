import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { FleetId, FleetMember } from "@supaterm/contracts/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import {
  fleetChangeWire,
  fleetMemberKey,
  resolveFleet,
  signFleetChange,
  signFleetProof,
  verifyFleetChange,
  verifyFleetProof,
  type VerifiedFleetChange,
} from "./fleet.ts";

const computer = (secret: Uint8Array, label: string): FleetMember => ({
  kind: "computer",
  key: fleetMemberKey(secret),
  label,
  environmentId: `env-${fleetMemberKey(secret).slice(0, 8)}` as EnvironmentId,
  relayAddress: "https://relay.supaterm.alt/",
});
const device = (secret: Uint8Array, label: string): FleetMember => ({
  kind: "device",
  key: fleetMemberKey(secret),
  label,
});

const create = (secret: Uint8Array, label: string) =>
  signFleetChange(secret, {
    fleetId: null,
    parents: [],
    at: "2026-12-31T00:00:00.000Z",
    op: { type: "create", member: computer(secret, label) as never },
  });

const change = (
  secret: Uint8Array,
  fleetId: FleetId,
  parents: ReadonlyArray<VerifiedFleetChange>,
  op: Parameters<typeof signFleetChange>[1]["op"],
) =>
  signFleetChange(secret, {
    fleetId,
    parents: parents.map((parent) => parent.id),
    at: "2026-12-31T00:00:00.000Z",
    op,
  });

const labels = (changes: ReadonlyArray<VerifiedFleetChange>, fleetId: FleetId) =>
  resolveFleet(fleetId, changes)!
    .state.members.map(({ member }) => member.label)
    .toSorted();

describe("resolveFleet", () => {
  const macbook = SecureRandom.randomBytesUnsafe(32);
  const phone = SecureRandom.randomBytesUnsafe(32);
  const vps = SecureRandom.randomBytesUnsafe(32);
  const laptop = SecureRandom.randomBytesUnsafe(32);
  const genesis = create(macbook, "MacBook");
  const fleetId = genesis.id as unknown as FleetId;

  it("admits invitees through any member and reads the same in any order", () => {
    const addPhone = change(macbook, fleetId, [genesis], {
      type: "add",
      member: device(phone, "iPhone"),
    });
    const addVps = change(phone, fleetId, [addPhone], {
      type: "add",
      member: computer(vps, "VPS"),
    });
    const outsider = change(laptop, fleetId, [addVps], {
      type: "add",
      member: device(SecureRandom.randomBytesUnsafe(32), "Stranger"),
    });
    const all = [genesis, addPhone, addVps, outsider];
    expect(labels(all, fleetId)).toEqual(["MacBook", "VPS", "iPhone"]);
    expect(labels(all.toReversed(), fleetId)).toEqual(["MacBook", "VPS", "iPhone"]);
    expect(labels([genesis, addVps], fleetId)).toEqual(["MacBook"]);
  });

  it("cuts a removed member off at what its remover had seen", () => {
    const addPhone = change(macbook, fleetId, [genesis], {
      type: "add",
      member: device(phone, "iPhone"),
    });
    const addVps = change(phone, fleetId, [addPhone], {
      type: "add",
      member: computer(vps, "VPS"),
    });
    const removePhone = change(macbook, fleetId, [addVps], {
      type: "remove",
      key: device(phone, "iPhone").key,
    });
    const lateInvite = change(phone, fleetId, [addVps], {
      type: "add",
      member: computer(laptop, "Laptop"),
    });
    const rejoin = change(macbook, fleetId, [removePhone], {
      type: "add",
      member: device(phone, "iPhone"),
    });
    const resolution = resolveFleet(fleetId, [
      genesis,
      addPhone,
      addVps,
      removePhone,
      lateInvite,
      rejoin,
    ])!;
    expect(resolution.state.members.map(({ member }) => member.label).toSorted()).toEqual([
      "MacBook",
      "VPS",
    ]);
    expect(resolution.removedKeys.has(fleetMemberKey(phone))).toBe(true);
  });

  it("removes both sides of a mutual removal", () => {
    const addVps = change(macbook, fleetId, [genesis], {
      type: "add",
      member: computer(vps, "VPS"),
    });
    const addLaptop = change(macbook, fleetId, [addVps], {
      type: "add",
      member: computer(laptop, "Laptop"),
    });
    const vpsRemovesLaptop = change(vps, fleetId, [addLaptop], {
      type: "remove",
      key: fleetMemberKey(laptop),
    });
    const laptopRemovesVps = change(laptop, fleetId, [addLaptop], {
      type: "remove",
      key: fleetMemberKey(vps),
    });
    expect(
      labels([genesis, addVps, addLaptop, vpsRemovesLaptop, laptopRemovesVps], fleetId),
    ).toEqual(["MacBook"]);
  });

  it("waits for each computer to confirm a removal", () => {
    const addVps = change(macbook, fleetId, [genesis], {
      type: "add",
      member: computer(vps, "VPS"),
    });
    const addPhone = change(macbook, fleetId, [addVps], {
      type: "add",
      member: device(phone, "iPhone"),
    });
    const removePhone = change(macbook, fleetId, [addPhone], {
      type: "remove",
      key: fleetMemberKey(phone),
    });
    const pending = resolveFleet(fleetId, [genesis, addVps, addPhone, removePhone])!;
    expect(pending.state.removals.map((removal) => removal.waitingFor)).toEqual([
      [fleetMemberKey(vps)],
    ]);
    const ack = change(vps, fleetId, [removePhone], { type: "ack" });
    const confirmed = resolveFleet(fleetId, [genesis, addVps, addPhone, removePhone, ack])!;
    expect(confirmed.state.removals.map((removal) => removal.waitingFor)).toEqual([[]]);
  });

  it("lets members restate only their own record", () => {
    const addVps = change(macbook, fleetId, [genesis], {
      type: "add",
      member: computer(vps, "VPS"),
    });
    const rename = change(vps, fleetId, [addVps], {
      type: "update",
      member: computer(vps, "Build box"),
    });
    const hijack = change(macbook, fleetId, [rename], {
      type: "update",
      member: computer(vps, "Hijacked"),
    });
    expect(labels([genesis, addVps, rename, hijack], fleetId)).toEqual(["Build box", "MacBook"]);
  });
});

describe("verifyFleetChange", () => {
  it("rejects a change whose body no longer matches its signature", () => {
    const secret = SecureRandom.randomBytesUnsafe(32);
    const wire = fleetChangeWire(create(secret, "MacBook"));
    expect(verifyFleetChange(wire)?.id).toBe(create(secret, "MacBook").id);
    const tampered = {
      ...wire,
      body: {
        ...wire.body,
        op: {
          ...wire.body.op,
          member: { ...(wire.body.op as { member: FleetMember }).member, label: "Evil" },
        },
      },
    };
    expect(verifyFleetChange(tampered)).toBeNull();
  });

  it("binds a proof to its purpose and challenge", () => {
    const secret = SecureRandom.randomBytesUnsafe(32);
    const proof = signFleetProof(secret, "session", "abc");
    expect(verifyFleetProof(proof, "session", "abc")).toBe(true);
    expect(verifyFleetProof(proof, "sync", "abc")).toBe(false);
    expect(verifyFleetProof(proof, "session", "abd")).toBe(false);
  });
});
