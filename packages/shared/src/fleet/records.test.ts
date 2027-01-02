import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetId,
  FleetPairingId,
  type FleetItem,
  type FleetItemId,
  type FleetSubject,
} from "@supaterm/contracts/fleet";

import { decideFleet } from "./membership.ts";
import {
  admitFleetItems,
  fleetAppSubject,
  fleetComputerSubject,
  fleetItemId,
  fleetPublicKey,
  isFleetSubjectIntact,
  signFleetItem,
  type SignedFleetFact,
} from "./records.ts";

const member = (seed: number) => {
  const secret = new Uint8Array(32).fill(seed);
  const key = {
    publicKey: fleetPublicKey(secret),
    pairingId: FleetPairingId.make(`pairing-${seed}`.padEnd(16, "-")),
  };
  return {
    secret,
    computer: fleetComputerSubject({ ...key, environmentId: EnvironmentId.make(`env-${seed}`) }),
    app: fleetAppSubject(key),
  };
};
type Member = ReturnType<typeof member>;

const mac = member(1);
const linux = member(2);
const mini = member(3);
const phone = member(4);
const stranger = member(5);

const creation = signFleetItem(mac.secret, {
  version: 1,
  type: "creation",
  subject: mac.computer,
  issuedAt: 1,
});
const fleetId = FleetId.make(fleetItemId(creation));
const approve = (issuer: Member, subject: FleetSubject, support: FleetItem) =>
  signFleetItem(issuer.secret, {
    version: 1,
    type: "approval",
    fleetId,
    subject,
    issuer: issuer.computer.enrollmentId,
    support: fleetItemId(support),
    issuedAt: 2,
  });
const remove = (issuer: Member, target: FleetSubject, support: FleetItem) =>
  signFleetItem(issuer.secret, {
    version: 1,
    type: "removal",
    fleetId,
    enrollmentId: target.enrollmentId,
    issuer: issuer.computer.enrollmentId,
    support: fleetItemId(support),
    known: [],
    issuedAt: 3,
  });

const receive = (batches: ReadonlyArray<ReadonlyArray<FleetItem>>) => {
  const held = new Map<FleetItemId, SignedFleetFact>();
  let waiting: ReadonlyArray<FleetItem> = [];
  for (const batch of batches) {
    const admission = admitFleetItems(fleetId, held, [...waiting, ...batch]);
    for (const record of admission.records) held.set(record.id, record);
    waiting = admission.waiting.map(({ item }) => item);
  }
  const members = decideFleet(fleetId, held.values());
  return {
    held: held.size,
    waiting: waiting.length,
    status: (subject: FleetSubject) => members.get(subject.enrollmentId)?.status,
  };
};

const joinLinux = approve(mac, linux.computer, creation);
const joinMini = approve(mac, mini.computer, creation);
const dropLinux = remove(mini, linux.computer, joinMini);

describe("admitFleetItems", () => {
  it("holds a removal until its issuer's approval arrives, and suspends nobody meanwhile", () => {
    const early = receive([[creation, joinLinux], [dropLinux]]);
    expect(early).toMatchObject({ held: 2, waiting: 1 });
    expect(early.status(linux.computer)).toBe("active");

    const complete = receive([[creation, joinLinux], [dropLinux], [joinMini]]);
    expect(complete).toMatchObject({ held: 4, waiting: 0 });
    expect(complete.status(linux.computer)).toBe("removed");
  });

  it("reaches the same members from any order and from repeats", () => {
    const items = [creation, joinLinux, joinMini, dropLinux, approve(mini, phone.app, joinMini)];
    for (const order of [items, items.toReversed(), [...items, ...items]]) {
      const result = receive(order.map((item) => [item]));
      expect(result).toMatchObject({ held: 5, waiting: 0 });
      expect(result.status(phone.app)).toBe("active");
      expect(result.status(linux.computer)).toBe("removed");
    }
  });

  it("takes the genuine copy of a record after a forged one", () => {
    const forged = { ...joinMini, signature: joinLinux.signature };
    expect(receive([[creation], [forged, joinMini]]).status(mini.computer)).toBe("active");
    // The forged copies wait together with the genuine ones until the founder's record arrives.
    expect(receive([[forged], [joinMini], [creation]]).status(mini.computer)).toBe("active");
  });

  it("names a subject by everything in it", () => {
    for (const subject of [mac.computer, phone.app]) {
      expect(isFleetSubjectIntact(subject)).toBe(true);
      expect(isFleetSubjectIntact({ ...subject, publicKey: stranger.app.publicKey })).toBe(false);
      expect(isFleetSubjectIntact({ ...subject, pairingId: stranger.app.pairingId })).toBe(false);
    }
    expect(
      isFleetSubjectIntact({ ...mac.computer, environmentId: linux.computer.environmentId }),
    ).toBe(false);
  });

  it("rejects what its named issuer did not sign, and everything that rests on it", () => {
    const forged = { ...joinMini, signature: joinLinux.signature };
    const altered = { ...joinLinux, body: joinLinux.body.replace('"issuedAt":2', '"issuedAt":9') };
    const posing = approve({ ...stranger, computer: mac.computer }, stranger.computer, creation);
    const { records, waiting, rejected } = admitFleetItems(fleetId, new Map(), [
      creation,
      forged,
      altered,
      posing,
      remove(mini, linux.computer, forged),
    ]);
    expect(records.map(({ id }) => id)).toEqual([fleetItemId(creation)]);
    expect({ waiting, rejected }).toEqual({ waiting: [], rejected: 4 });
  });

  it("rejects an enrollment moved to another key, another fleet's records and unknown versions", () => {
    const moved = approve(
      mac,
      { ...linux.computer, publicKey: stranger.computer.publicKey },
      creation,
    );
    const otherFleet = signFleetItem(stranger.secret, {
      version: 1,
      type: "creation",
      subject: stranger.computer,
      issuedAt: 1,
    });
    const newer = { ...joinLinux, body: joinLinux.body.replace('"version":1', '"version":2') };
    const { records, rejected } = admitFleetItems(fleetId, new Map(), [
      creation,
      moved,
      otherFleet,
      newer,
    ]);
    expect(records).toHaveLength(1);
    expect(rejected).toBe(3);
  });

  it("takes a profile only from the member it describes", () => {
    const profile = (signer: Member) =>
      signFleetItem(signer.secret, {
        version: 1,
        type: "profile",
        fleetId,
        enrollmentId: linux.computer.enrollmentId,
        revision: 1,
        label: "Linux",
        addresses: ["https://linux.example.ts.net"],
      });
    expect(admitFleetItems(fleetId, new Map(), [creation, joinLinux, profile(mac)])).toMatchObject({
      profiles: [],
      rejected: 1,
    });
    expect(
      admitFleetItems(fleetId, new Map(), [
        creation,
        joinLinux,
        profile(mac),
        profile(linux),
      ]).profiles.map(({ item }) => item),
    ).toEqual([profile(linux)]);
    expect(admitFleetItems(fleetId, new Map(), [creation, profile(linux)]).waiting).toHaveLength(1);
  });
});
