import type {
  FleetEnrollmentId,
  FleetId,
  FleetItemId,
  FleetMemberStatus,
  FleetRecordBody,
  FleetSubject,
} from "@supaterm/contracts/fleet";

/** A record under its ID. Callers check signatures first, with `admitFleetItems`. */
export interface FleetFact {
  readonly id: FleetItemId;
  readonly body: FleetRecordBody;
}

/**
 * Splits facts into those whose whole chain of support is present, each after its support, and
 * those still waiting for part of it. A record that names support it cannot have is neither.
 */
export function linkFleetFacts<Fact extends FleetFact>(
  fleetId: FleetId,
  facts: Iterable<Fact>,
): { readonly linked: ReadonlyArray<Fact>; readonly waiting: ReadonlyArray<Fact> } {
  const unique = new Map<FleetItemId, Fact>();
  for (const fact of facts) if (!unique.has(fact.id)) unique.set(fact.id, fact);
  const dependents = new Map<FleetItemId, Array<Fact>>();
  const waiting = new Set<Fact>();
  const linked: Array<Fact> = [];
  for (const fact of unique.values()) {
    if (fact.body.type === "creation") {
      if (String(fact.id) === fleetId) linked.push(fact);
      continue;
    }
    waiting.add(fact);
    const siblings = dependents.get(fact.body.support);
    if (siblings === undefined) dependents.set(fact.body.support, [fact]);
    else siblings.push(fact);
  }
  for (let index = 0; index < linked.length; index += 1) {
    const support = linked[index]!;
    for (const fact of dependents.get(support.id) ?? []) {
      waiting.delete(fact);
      if (supportsIssuer(support.body, fact.body)) linked.push(fact);
      else dropDependents(fact, dependents, waiting);
    }
  }
  return { linked, waiting: [...waiting] };
}

/** The records from the fleet's creation to `id`: all another computer needs to check that one. */
export function fleetSupportChain<Fact extends FleetFact>(
  facts: ReadonlyMap<FleetItemId, Fact>,
  id: FleetItemId,
): ReadonlyArray<Fact> {
  const chain: Array<Fact> = [];
  for (let next = facts.get(id); next !== undefined;) {
    chain.push(next);
    next = next.body.type === "creation" ? undefined : facts.get(next.body.support);
  }
  return chain.reverse();
}

const supportsIssuer = (support: FleetRecordBody, body: FleetRecordBody) =>
  body.type !== "creation" &&
  support.type !== "removal" &&
  support.subject.kind === "computer" &&
  support.subject.enrollmentId === body.issuer;

const dropDependents = <Fact extends FleetFact>(
  root: Fact,
  dependents: ReadonlyMap<FleetItemId, ReadonlyArray<Fact>>,
  waiting: Set<Fact>,
) => {
  const dropped = [root];
  for (let index = 0; index < dropped.length; index += 1) {
    for (const fact of dependents.get(dropped[index]!.id) ?? []) {
      if (waiting.delete(fact)) dropped.push(fact);
    }
  }
};

export interface FleetEnrollment {
  readonly subject: FleetSubject;
  readonly status: FleetMemberStatus;
  /** For an active computer, the record its own approvals and removals rest on. */
  readonly support: FleetItemId | undefined;
  readonly joinedAt: number;
}

/**
 * Who is in the fleet, from its facts alone: no clock, arrival order or chosen winner. Removals can
 * contest each other, so it bounds the ones that count from both sides until the bounds settle.
 */
export function decideFleet(
  fleetId: FleetId,
  facts: Iterable<FleetFact>,
): ReadonlyMap<FleetEnrollmentId, FleetEnrollment> {
  const { linked } = linkFleetFacts(fleetId, facts);
  const approvals: Array<{
    readonly id: FleetItemId;
    readonly subject: FleetSubject;
    readonly support: number;
    readonly issuedAt: number;
    readonly blockers: Array<number>;
  }> = [];
  const removals: Array<{
    readonly target: FleetEnrollmentId;
    readonly support: number;
    readonly departure: boolean;
  }> = [];
  const positions = new Map<FleetItemId, number>();
  const issued = new Map<FleetEnrollmentId, Array<number>>();
  for (const { id, body } of linked) {
    if (body.type === "removal") continue;
    const position = approvals.length;
    positions.set(id, position);
    approvals.push({
      id,
      subject: body.subject,
      support: body.type === "creation" ? -1 : positions.get(body.support)!,
      issuedAt: body.issuedAt,
      blockers: [],
    });
    if (body.type === "creation") continue;
    const siblings = issued.get(body.issuer);
    if (siblings === undefined) issued.set(body.issuer, [position]);
    else siblings.push(position);
  }
  for (const { body } of linked) {
    if (body.type !== "removal") continue;
    const known = new Set(body.known);
    for (const position of issued.get(body.enrollmentId) ?? []) {
      if (!known.has(approvals[position]!.id)) approvals[position]!.blockers.push(removals.length);
    }
    removals.push({
      target: body.enrollmentId,
      support: positions.get(body.support)!,
      departure: body.issuer === body.enrollmentId,
    });
  }

  /** Which approvals stand if exactly the `counted` removals do. Support always comes first. */
  const standing = (counted: ReadonlyArray<boolean>) => {
    const stands: Array<boolean> = [];
    for (const { support, blockers } of approvals) {
      stands.push(
        (support === -1 || stands[support]!) && !blockers.some((blocker) => counted[blocker]),
      );
    }
    return stands;
  };
  const counting = (stands: ReadonlyArray<boolean>) =>
    removals.map(({ support }) => stands[support]!);
  const size = (counted: ReadonlyArray<boolean>) => counted.filter(Boolean).length;

  // `certain` counts whatever else does; `possible` could. Access has to survive all of `possible`.
  let certain = removals.map(() => false);
  let possible = removals.map(() => true);
  for (;;) {
    const nextCertain = counting(standing(possible));
    const nextPossible = counting(standing(certain));
    if (size(nextCertain) === size(certain) && size(nextPossible) === size(possible)) break;
    certain = nextCertain;
    possible = nextPossible;
  }

  const departed = new Set(removals.flatMap((r) => (r.departure ? [r.target] : [])));
  const removed = new Set(removals.flatMap((r, index) => (certain[index] ? [r.target] : [])));
  const contested = new Set(removals.flatMap((r, index) => (possible[index] ? [r.target] : [])));
  const surely = standing(possible);
  const perhaps = standing(certain);
  const enrollments = new Map<FleetEnrollmentId, FleetEnrollment>();
  for (const [position, { id, subject, issuedAt }] of approvals.entries()) {
    const previous = enrollments.get(subject.enrollmentId);
    const status: FleetMemberStatus = departed.has(subject.enrollmentId)
      ? "departed"
      : removed.has(subject.enrollmentId)
        ? "removed"
        : surely[position] && !contested.has(subject.enrollmentId)
          ? "active"
          : perhaps[position] || contested.has(subject.enrollmentId)
            ? "suspended"
            : "unapproved";
    const better = previous === undefined || STATUS_RANK[status] > STATUS_RANK[previous.status];
    const support = status === "active" ? id : undefined;
    enrollments.set(subject.enrollmentId, {
      subject,
      status: better ? status : previous.status,
      // Equally good approvals are interchangeable, so the lowest ID keeps the answer the same.
      support: better
        ? support
        : support !== undefined && previous.support !== undefined && support < previous.support
          ? support
          : previous.support,
      joinedAt: Math.min(issuedAt, previous?.joinedAt ?? issuedAt),
    });
  }
  return enrollments;
}

// Several approvals can name one enrollment, and the best one decides.
const STATUS_RANK: Record<FleetMemberStatus, number> = {
  unapproved: 0,
  suspended: 1,
  active: 2,
  removed: 3,
  departed: 3,
};
