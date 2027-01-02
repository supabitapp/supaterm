import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetEnrollmentId,
  FleetId,
  FleetItemId,
  FleetPairingId,
  FleetPublicKey,
  type FleetSubject,
} from "@supaterm/contracts/fleet";

import { decideFleet, type FleetFact } from "./membership.ts";

const named = (name: string) => name.padEnd(43, "_");
const fleetId = FleetId.make(named("founding"));
const enrollment = (name: string) => FleetEnrollmentId.make(named(name));
const fact = (name: string) => FleetItemId.make(named(name));
const PHONES = new Set(["pad", "phone", "p1", "p2"]);

const keyOf = (name: string) => ({
  enrollmentId: enrollment(name),
  pairingId: FleetPairingId.make(named(name)),
  publicKey: FleetPublicKey.make(named(name)),
});
const computer = (name: string) => ({
  kind: "computer" as const,
  ...keyOf(name),
  environmentId: EnvironmentId.make(name),
});
const subject = (name: string): FleetSubject =>
  PHONES.has(name) ? { kind: "app", ...keyOf(name) } : computer(name);

const create = (name: string): FleetFact => ({
  id: fact("founding"),
  body: { version: 1, type: "creation", subject: computer(name), issuedAt: 0 },
});
const approve = (id: string, issuer: string, name: string, support: string): FleetFact => ({
  id: fact(id),
  body: {
    version: 1,
    type: "approval",
    fleetId,
    subject: subject(name),
    issuer: enrollment(issuer),
    support: fact(support),
    issuedAt: 0,
  },
});
const remove = (
  id: string,
  issuer: string,
  name: string,
  support: string,
  known: ReadonlyArray<string> = [],
): FleetFact => ({
  id: fact(id),
  body: {
    version: 1,
    type: "removal",
    fleetId,
    enrollmentId: enrollment(name),
    issuer: enrollment(issuer),
    support: fact(support),
    known: known.map(fact),
    issuedAt: 0,
  },
});

const active = (facts: Iterable<FleetFact>) =>
  [...decideFleet(fleetId, facts).values()]
    .flatMap((member) =>
      member.status === "active" ? [member.subject.publicKey.replaceAll("_", "")] : [],
    )
    .sort();
const statusOf = (facts: Iterable<FleetFact>, name: string) =>
  decideFleet(fleetId, facts).get(enrollment(name))?.status;

const founded = [create("mac"), approve("L", "mac", "linux", "founding")];
const cross = [
  approve("A", "mac", "mini", "founding"),
  approve("B", "linux", "nas", "L"),
  remove("C", "mini", "linux", "A"),
  remove("D", "nas", "mac", "B", ["L"]),
];

// The outcomes agreed on before the resolver was written. Linux joins through the founder first.
const scenarios: Record<
  string,
  { readonly events: ReadonlyArray<FleetFact>; readonly active: ReadonlyArray<string> }
> = {
  "conflicting removals suspend both sides": { events: cross, active: [] },
  "an approval the removal never saw needs another": {
    events: [approve("A", "mac", "pad", "founding"), remove("B", "linux", "mac", "L", ["L"])],
    active: ["linux"],
  },
  "an approval the removal knew of outlives its sponsor": {
    events: [approve("A", "mac", "pad", "founding"), remove("B", "linux", "mac", "L", ["L", "A"])],
    active: ["linux", "pad"],
  },
  "an unseen sponsor takes its own approvals with it": {
    events: [
      approve("A", "mac", "mini", "founding"),
      approve("B", "mini", "pad", "A"),
      remove("C", "linux", "mac", "L", ["L"]),
    ],
    active: ["linux"],
  },
  "a known sponsor keeps its own approvals": {
    events: [
      approve("A", "mac", "mini", "founding"),
      approve("B", "mini", "pad", "A"),
      remove("C", "linux", "mac", "L", ["L", "A"]),
    ],
    active: ["linux", "mini", "pad"],
  },
  "a second approval stands on its own": {
    events: [
      approve("A", "mac", "mini", "founding"),
      approve("B", "mini", "pad", "A"),
      remove("C", "linux", "mac", "L", ["L"]),
      approve("D", "linux", "pad", "L"),
    ],
    active: ["linux", "pad"],
  },
  "approving a sponsor again does not revive what it approved before": {
    events: [
      approve("A", "mac", "mini", "founding"),
      approve("B", "mini", "pad", "A"),
      remove("C", "linux", "mac", "L", ["L"]),
      approve("D", "linux", "mini", "L"),
    ],
    active: ["linux", "mini"],
  },
  "pairing again is a new enrollment": {
    events: [
      approve("A", "mac", "p1", "founding"),
      approve("B", "linux", "p1", "L"),
      remove("C", "linux", "p1", "L"),
      approve("D", "linux", "p2", "L"),
    ],
    active: ["linux", "mac", "p2"],
  },
  "two computers that remove each other are both out": {
    events: [remove("A", "mac", "linux", "founding"), remove("B", "linux", "mac", "L", ["L"])],
    active: [],
  },
  "a removed key cannot remove unrelated fleet members": {
    events: [
      approve("O", "mac", "office", "founding"),
      remove("X", "mac", "linux", "founding"),
      remove("Y", "linux", "mac", "L", ["L", "O"]),
      remove("Z", "linux", "office", "L"),
    ],
    active: ["office"],
  },
  "a removal the sponsor's retirement recorded still counts": {
    events: [
      approve("O", "mac", "office", "founding"),
      remove("X", "mac", "linux", "founding", ["Z"]),
      remove("Z", "linux", "office", "L"),
    ],
    active: ["mac"],
  },
  "a new member retires its own sponsor": {
    events: [approve("A", "mac", "mini", "founding"), remove("B", "mini", "mac", "A", ["L", "A"])],
    active: ["linux", "mini"],
  },
  "six changes at once": {
    events: [
      approve("A", "mac", "pad", "founding"),
      approve("B", "mac", "mini", "founding"),
      approve("C", "mini", "phone", "B"),
      remove("D", "linux", "mac", "L", ["L", "A"]),
      approve("E", "linux", "mini", "L"),
      approve("F", "linux", "nas", "L"),
    ],
    active: ["linux", "mini", "nas", "pad"],
  },
};

/** Tries every set of removals and keeps those that agree with themselves. */
function everyOutcome(facts: ReadonlyArray<FleetFact>) {
  const byId = new Map(facts.map((entry) => [entry.id, entry.body]));
  const standsUnder = (id: FleetItemId, counted: ReadonlyArray<FleetFact>): boolean => {
    const body = byId.get(id);
    if (body === undefined || body.type === "removal") return false;
    if (body.type === "creation") return true;
    const blocked = counted.some(
      ({ body: cut }) =>
        cut.type === "removal" && cut.enrollmentId === body.issuer && !cut.known.includes(id),
    );
    return !blocked && standsUnder(body.support, counted);
  };
  const removals = facts.filter(
    ({ body }) => body.type === "removal" && standsUnder(body.support, []),
  );
  const subsets = Array.from({ length: 2 ** removals.length }, (_, chosen) =>
    removals.filter((_removal, index) => (chosen >> index) % 2 === 1),
  );
  return subsets
    .filter((counted) =>
      removals.every((removal) => {
        const { id, body } = removal;
        if (body.type !== "removal") return false;
        const blocked =
          body.enrollmentId !== body.issuer &&
          counted.some(
            ({ body: other }) =>
              other.type === "removal" &&
              other.enrollmentId === body.issuer &&
              other.issuer !== body.enrollmentId &&
              !other.known.includes(id),
          );
        return counted.includes(removal) === (!blocked && standsUnder(body.support, counted));
      }),
    )
    .map(
      (counted) =>
        new Set(
          facts.flatMap(({ id, body }) =>
            body.type !== "removal" &&
            standsUnder(id, counted) &&
            !counted.some(
              ({ body: cut }) =>
                cut.type === "removal" && cut.enrollmentId === body.subject.enrollmentId,
            )
              ? [body.subject.publicKey.replaceAll("_", "")]
              : [],
          ),
        ),
    );
}

const activeInEveryOutcome = (facts: ReadonlyArray<FleetFact>) => {
  const [first, ...rest] = everyOutcome(facts);
  return [...(first ?? [])].filter((name) => rest.every((set) => set.has(name))).sort();
};

function* ordersOf<A>(items: ReadonlyArray<A>): Generator<ReadonlyArray<A>> {
  if (items.length === 0) yield [];
  for (const item of items) {
    for (const rest of ordersOf(items.filter((other) => other !== item))) yield [item, ...rest];
  }
}

describe("decideFleet", () => {
  it.each(Object.entries(scenarios))("%s", (_name, { events, active: expected }) => {
    expect(active([...founded, ...events])).toEqual(expected);
  });

  it("agrees with trying every outcome, whatever has arrived and in any order", () => {
    for (const { events } of Object.values(scenarios)) {
      const answers = new Map<string, ReadonlyArray<string>>();
      const facts = [...founded.slice(1), ...events];
      const orders = facts.length > 6 ? [facts, facts.toReversed()] : [...ordersOf(facts)];
      for (const order of orders) {
        for (let arrived = 0; arrived <= order.length; arrived += 1) {
          const held = [create("mac"), ...order.slice(0, arrived)];
          const result = active(held);
          const key = held
            .map(({ id }) => id)
            .sort()
            .join();
          const expected = answers.get(key) ?? activeInEveryOutcome(held);
          answers.set(key, expected);
          expect(result).toEqual(expected);
          expect(active([...held, ...held.toReversed()])).toEqual(expected);
        }
      }
    }
  });

  it("names the same support for a member approved twice, in any order", () => {
    const twice = [approve("B", "linux", "mini", "L"), approve("A", "mac", "mini", "founding")];
    for (const order of ordersOf([...founded.slice(1), ...twice, ...twice])) {
      expect(decideFleet(fleetId, [create("mac"), ...order]).get(enrollment("mini"))?.support).toBe(
        fact("A"),
      );
    }
  });

  it("keeps a member active when a removal arrives before its issuer's approval", () => {
    const [approval, , removal] = cross;
    expect(statusOf([...founded, removal!], "linux")).toBe("active");
    expect(statusOf([...founded, removal!, approval!], "linux")).toBe("removed");
  });

  it("suspends only the members a conflict touches", () => {
    const facts = [...founded, ...cross, approve("O", "mac", "office", "founding")];
    // The conflict is over MacBook too, so what it approved unseen waits with it.
    expect(statusOf(facts, "office")).toBe("suspended");
    const known = [
      ...founded,
      approve("O", "mac", "office", "founding"),
      approve("A", "mac", "mini", "founding"),
      approve("B", "linux", "nas", "L"),
      remove("C", "mini", "linux", "A"),
      remove("D", "nas", "mac", "B", ["L", "O"]),
    ];
    expect(active(known)).toEqual(["office"]);
    expect(["mac", "linux", "mini", "nas"].map((name) => statusOf(known, name))).toEqual([
      "suspended",
      "suspended",
      "suspended",
      "suspended",
    ]);
  });

  it.each([3, 32])("suspends a ring of %i removals and nobody else", (size) => {
    const ring = Array.from({ length: size }, (_, index) => index);
    const joins = ring.map((index) => approve(`j${index}`, "mac", `old${index}`, "founding"));
    const facts = [
      create("mac"),
      ...joins,
      ...ring.flatMap((index) => [
        approve(`a${index}`, `old${index}`, `new${index}`, `j${index}`),
        remove(`r${index}`, `new${index}`, `old${(index + 1) % size}`, `a${index}`),
      ]),
    ];
    expect(active(facts)).toEqual(["mac"]);
  });

  it("settles a departure for good, even from a member in dispute", () => {
    const facts = [...founded, ...cross, remove("X", "linux", "linux", "L", ["B"])];
    expect(statusOf(facts, "linux")).toBe("departed");
    expect(statusOf([...facts, approve("Y", "mac", "linux", "founding")], "linux")).toBe(
      "departed",
    );
  });

  it("lets a fleet outlive its founder", () => {
    const facts = [...founded, remove("X", "mac", "mac", "founding", ["L"])];
    expect(active(facts)).toEqual(["linux"]);
    expect(active([...facts, approve("M", "linux", "mini", "L")])).toEqual(["linux", "mini"]);
  });

  it("gives an app no say over membership", () => {
    const facts = [
      ...founded,
      approve("P", "mac", "phone", "founding"),
      remove("X", "phone", "mac", "P"),
      approve("Y", "phone", "mini", "P"),
    ];
    expect(active(facts)).toEqual(["linux", "mac", "phone"]);
  });
});
