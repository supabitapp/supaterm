import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  type FleetAppSubject,
  type FleetCursor,
  type FleetEnrollmentId,
  type FleetId,
  type FleetItem,
  FleetItemBody,
  type FleetItemId,
  type FleetPairingId,
} from "@supaterm/contracts/fleet";
import {
  type FleetFact,
  fleetSupportChain,
  linkFleetFacts,
} from "@supaterm/shared/fleet/membership";
import {
  admitFleetItems,
  type FleetAdmission,
  fleetItemId,
  type FleetProfileFact,
  type SignedFleetFact,
} from "@supaterm/shared/fleet/records";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { type AppIdentityError, FleetDocumentStore } from "../platform/appIdentity.ts";
import { yieldToHostTimer } from "../platform/hostYield.ts";
import {
  EMPTY_FLEET_DOCUMENT,
  type FleetBodies,
  type FleetDocument,
  type HeldFleet,
  holdFleet,
  parseFleetDocument,
  readFleetBody,
  serializeFleetDocument,
  updateStoredFleet,
  withFleetItems,
  withPairingAttempt,
} from "./document.ts";

/** Decoding is cheap beside a signature check, so more of it runs between yields. */
const BODIES_PER_TURN = 64;
const MAX_WAITING = 256;

export type HeldFleets = ReadonlyMap<FleetId, HeldFleet>;
const NO_FLEETS: HeldFleets = new Map();

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(FleetItemBody));

/**
 * `admitFleetItems`, one signature at a time. A phone takes tens of milliseconds for each, so
 * the app gets a turn in between.
 */
export const verifyFleetItems = Effect.fn("fleet.verifyItems")(function* (
  fleetId: FleetId,
  held: ReadonlyMap<FleetItemId, SignedFleetFact>,
  items: ReadonlyArray<FleetItem>,
) {
  const copies = new Map<FleetItemId, Array<FleetItem>>();
  const facts: Array<FleetFact> = [];
  const profiles: Array<{ readonly id: FleetItemId; readonly enrollmentId: FleetEnrollmentId }> =
    [];
  for (const item of items) {
    const id = fleetItemId(item);
    if (held.has(id)) continue;
    const known = copies.get(id);
    if (known !== undefined) {
      known.push(item);
      continue;
    }
    const body = Option.getOrUndefined(decodeBody(item.body));
    if (body === undefined) continue;
    copies.set(id, [item]);
    if (body.type === "profile") profiles.push({ id, enrollmentId: body.enrollmentId });
    else facts.push({ id, body });
  }
  const known = new Map(held);
  const admit = (id: FleetItemId, support: ReadonlyArray<SignedFleetFact>) =>
    Effect.sync((): FleetAdmission =>
      admitFleetItems(
        fleetId,
        new Map(support.map((fact) => [fact.id, fact])),
        copies.get(id) ?? [],
      ),
    ).pipe(Effect.tap(() => yieldToHostTimer));
  const admittedRecords: Array<SignedFleetFact> = [];
  const admittedProfiles: Array<FleetProfileFact> = [];
  const { linked, waiting } = linkFleetFacts(fleetId, [...held.values(), ...facts]);
  for (const { id, body } of linked) {
    if (held.has(id)) continue;
    const support = body.type === "creation" ? [] : fleetSupportChain(known, body.support);
    const { records } = yield* admit(id, support);
    for (const fact of records) {
      known.set(fact.id, fact);
      admittedRecords.push(fact);
    }
  }
  const supportOf = new Map<FleetEnrollmentId, FleetItemId>();
  for (const { id, body } of known.values())
    if (body.type !== "removal") supportOf.set(body.subject.enrollmentId, id);
  const waitingItems = waiting.flatMap(({ id }) => copies.get(id) ?? []);
  for (const { id, enrollmentId } of profiles) {
    const support = supportOf.get(enrollmentId);
    if (support === undefined) {
      waitingItems.push(...(copies.get(id) ?? []));
      continue;
    }
    admittedProfiles.push(...(yield* admit(id, fleetSupportChain(known, support))).profiles);
  }
  return { records: admittedRecords, profiles: admittedProfiles, waiting: waitingItems };
});

export interface JoinedFleet {
  readonly fleetId: FleetId;
  readonly app: FleetAppSubject;
  readonly pairedInClear: boolean;
  /** Already checked with `verifyFleetItems`. */
  readonly items: ReadonlyArray<{ readonly id: FleetItemId; readonly item: FleetItem }>;
  readonly invitation: string;
  readonly environmentId: EnvironmentId;
}

/** What this app keeps about the fleets it is in. Every change is saved before it shows. */
export class FleetRecords extends Context.Service<
  FleetRecords,
  {
    /** Empty until `ready` first ran, and again once this app is in no fleet. */
    readonly fleets: SubscriptionRef.SubscriptionRef<HeldFleets>;
    /** Reads the document once. One it cannot read counts as no fleets. */
    readonly ready: Effect.Effect<HeldFleets>;
    /** The fleet an unfinished pairing was for. Its host may not preview a spent invitation. */
    readonly attemptedFleet: (
      invitation: string,
    ) => Effect.Effect<FleetId | undefined, AppIdentityError>;
    /** The pairing ID for one invitation. A retry gets the same one. */
    readonly pairingId: (
      invitation: string,
      fleetId: FleetId,
      candidate: FleetPairingId,
    ) => Effect.Effect<FleetPairingId, AppIdentityError>;
    readonly join: (joined: JoinedFleet) => Effect.Effect<void, AppIdentityError>;
    /** Checks and keeps items another computer sent. */
    readonly receive: (
      fleetId: FleetId,
      items: ReadonlyArray<FleetItem>,
    ) => Effect.Effect<void, AppIdentityError>;
    readonly saveCursor: (
      fleetId: FleetId,
      computer: FleetEnrollmentId,
      cursor: FleetCursor,
    ) => Effect.Effect<void, AppIdentityError>;
    /** Keeps a fleet computer off this app, or lets it back. Does nothing for other machines. */
    readonly setForgotten: (
      environmentId: EnvironmentId,
      forgotten: boolean,
    ) => Effect.Effect<void, AppIdentityError>;
    readonly beginSignOut: (fleetId: FleetId) => Effect.Effect<void, AppIdentityError>;
    readonly finishSignOut: (fleetId: FleetId) => Effect.Effect<void, AppIdentityError>;
  }
>()("@supaterm/client-runtime/fleet/records/FleetRecords") {}

const make = Effect.gen(function* () {
  const store = yield* FleetDocumentStore;
  const fleets = yield* SubscriptionRef.make(NO_FLEETS);
  const bodies: FleetBodies = new Map();
  const waiting = new Map<FleetId, ReadonlyArray<FleetItem>>();
  const loading = yield* Semaphore.make(1);
  const receiving = yield* Semaphore.make(1);
  let loaded = false;

  const publish = (document: FleetDocument) =>
    SubscriptionRef.update(fleets, (current): HeldFleets => {
      const held = new Set(document.fleets.flatMap((fleet) => fleet.items.map(({ id }) => id)));
      for (const id of bodies.keys()) if (!held.has(id)) bodies.delete(id);
      return document.fleets.length === 0
        ? NO_FLEETS
        : new Map(
            document.fleets.map((fleet) => [
              fleet.fleetId,
              holdFleet(fleet, bodies, current.get(fleet.fleetId)),
            ]),
          );
    });

  const ready = loading.withPermits(1)(
    Effect.gen(function* () {
      if (loaded) return yield* SubscriptionRef.get(fleets);
      const raw = yield* store.read.pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not read this app's fleet records.", { error }).pipe(
            Effect.as(null),
          ),
        ),
      );
      const document = parseFleetDocument(raw);
      if (document === null) yield* Effect.logWarning("This app's fleet records are unreadable.");
      let decoded = 0;
      for (const fleet of document?.fleets ?? []) {
        for (const item of fleet.items) {
          readFleetBody(bodies, item);
          decoded += 1;
          if (decoded % BODIES_PER_TURN === 0) yield* yieldToHostTimer;
        }
      }
      if (document !== null && document.fleets.length > 0) yield* publish(document);
      loaded = true;
      return yield* SubscriptionRef.get(fleets);
    }),
  );

  /** Edits the saved document, which another tab may have changed since this one read it. */
  const edit = Effect.fnUntraced(function* (
    update: (document: FleetDocument) => FleetDocument,
    options?: { readonly replacesUnreadable?: boolean },
  ) {
    yield* ready;
    let saved: FleetDocument | null = null;
    yield* store.modify((raw) => {
      const current = parseFleetDocument(raw);
      if (current === null && options?.replacesUnreadable !== true) return raw;
      const document = current ?? EMPTY_FLEET_DOCUMENT;
      saved = update(document);
      return saved === document && current !== null ? raw : serializeFleetDocument(saved);
    });
    if (saved !== null) yield* publish(saved);
    return saved as FleetDocument | null;
  }, Effect.uninterruptible);

  const receive = Effect.fn("FleetRecords.receive")(function* (
    fleetId: FleetId,
    items: ReadonlyArray<FleetItem>,
  ) {
    const held = (yield* ready).get(fleetId);
    if (held === undefined) return;
    const verified = yield* verifyFleetItems(fleetId, held.facts, [
      ...(waiting.get(fleetId) ?? []),
      ...items.filter((item) => !held.items.has(fleetItemId(item))),
    ]);
    waiting.set(fleetId, verified.waiting.slice(-MAX_WAITING));
    const added = [...verified.records, ...verified.profiles];
    if (added.length === 0) return;
    yield* edit((document) =>
      updateStoredFleet(document, fleetId, (fleet) => withFleetItems(fleet, bodies, added)),
    );
  }, receiving.withPermits(1));

  return FleetRecords.of({
    fleets,
    ready,
    attemptedFleet: Effect.fn("FleetRecords.attemptedFleet")(function* (invitation) {
      const document = parseFleetDocument(yield* store.read);
      return document?.attempts.find((attempt) => attempt.invitation === invitation)?.fleetId;
    }),
    pairingId: Effect.fn("FleetRecords.pairingId")(function* (invitation, fleetId, candidate) {
      const document = yield* edit(
        (current) =>
          current.attempts.some((attempt) => attempt.invitation === invitation)
            ? current
            : withPairingAttempt(current, { invitation, fleetId, pairingId: candidate }),
        { replacesUnreadable: true },
      );
      return (
        document?.attempts.find((attempt) => attempt.invitation === invitation)?.pairingId ??
        candidate
      );
    }),
    join: Effect.fn("FleetRecords.join")(function* (joined) {
      yield* edit(
        (document) => {
          const current = document.fleets.find((fleet) => fleet.fleetId === joined.fleetId);
          const {
            signingOut: _signingOut,
            pairedInClear: _clear,
            ...kept
          } = current ?? {
            fleetId: joined.fleetId,
            app: joined.app,
            items: [],
            cursors: {},
            forgotten: [],
          };
          const next = withFleetItems(
            {
              ...kept,
              app: joined.app,
              ...(joined.pairedInClear ? { pairedInClear: true as const } : {}),
              forgotten: kept.forgotten.filter((id) => id !== joined.environmentId),
            },
            bodies,
            joined.items,
          );
          return {
            ...document,
            attempts: document.attempts.filter(
              (attempt) => attempt.invitation !== joined.invitation,
            ),
            fleets: [...document.fleets.filter((fleet) => fleet.fleetId !== joined.fleetId), next],
          };
        },
        { replacesUnreadable: true },
      );
    }),
    receive,
    saveCursor: Effect.fn("FleetRecords.saveCursor")(function* (fleetId, computer, cursor) {
      yield* edit((document) =>
        updateStoredFleet(document, fleetId, (fleet) => {
          const saved = fleet.cursors[computer];
          return saved?.store === cursor.store && saved.sequence === cursor.sequence
            ? fleet
            : { ...fleet, cursors: { ...fleet.cursors, [computer]: cursor } };
        }),
      );
    }),
    setForgotten: Effect.fn("FleetRecords.setForgotten")(function* (environmentId, forgotten) {
      const holders = [...(yield* ready).values()].filter((fleet) =>
        [...fleet.members.values()].some(
          ({ subject }) => subject.kind === "computer" && subject.environmentId === environmentId,
        ),
      );
      if (holders.every((fleet) => fleet.forgotten.has(environmentId) === forgotten)) return;
      yield* edit((document) =>
        holders.reduce(
          (next, { fleetId }) =>
            updateStoredFleet(next, fleetId, (fleet) => {
              const others = fleet.forgotten.filter((id) => id !== environmentId);
              return { ...fleet, forgotten: forgotten ? [...others, environmentId] : others };
            }),
          document,
        ),
      );
    }),
    beginSignOut: Effect.fn("FleetRecords.beginSignOut")(function* (fleetId) {
      yield* edit((document) =>
        updateStoredFleet(document, fleetId, (fleet) =>
          fleet.signingOut === true ? fleet : { ...fleet, signingOut: true },
        ),
      );
    }),
    finishSignOut: Effect.fn("FleetRecords.finishSignOut")(function* (fleetId) {
      yield* edit((document) => ({
        ...document,
        fleets: document.fleets.filter((fleet) => fleet.fleetId !== fleetId),
        attempts: document.attempts.filter((attempt) => attempt.fleetId !== fleetId),
      }));
      waiting.delete(fleetId);
    }),
  });
});

export const layer = Layer.effect(FleetRecords, make);
