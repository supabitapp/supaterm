import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetAppSubject,
  FleetCursor,
  FleetEnrollmentId,
  FleetId,
  type FleetItem,
  FleetItemBody,
  FleetItemId,
  FleetPairingId,
  type FleetProfileBody,
  FleetSignature,
} from "@supaterm/contracts/fleet";
import { decideFleet, type FleetEnrollment } from "@supaterm/shared/fleet/membership";
import {
  fleetDigest,
  type FleetProfileFact,
  type SignedFleetFact,
} from "@supaterm/shared/fleet/records";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const MAX_ATTEMPTS = 8;

/** Its signature was checked before it was saved, so a reader trusts it as it stands. */
const StoredItem = Schema.Struct({
  id: FleetItemId,
  body: Schema.String,
  signature: FleetSignature,
});
type StoredItem = typeof StoredItem.Type;

const StoredFleet = Schema.Struct({
  fleetId: FleetId,
  app: FleetAppSubject,
  /** Set when the pairing crossed the network over plain HTTP. */
  pairedInClear: Schema.optionalKey(Schema.Literal(true)),
  items: Schema.Array(StoredItem),
  /** How far this app has read each computer's items. */
  cursors: Schema.Record(Schema.String, FleetCursor),
  /** Computers the user removed from this app, whatever the fleet says. */
  forgotten: Schema.Array(EnvironmentId),
  /** Signing out removes several things, so a stop halfway through is finished later. */
  signingOut: Schema.optionalKey(Schema.Literal(true)),
});
export type StoredFleet = typeof StoredFleet.Type;

const PairingAttempt = Schema.Struct({
  /** A hash, because the invitation itself is a credential. */
  invitation: Schema.String,
  fleetId: FleetId,
  pairingId: FleetPairingId,
});

const FleetDocument = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  fleets: Schema.Array(StoredFleet),
  attempts: Schema.Array(PairingAttempt),
});
export type FleetDocument = typeof FleetDocument.Type;

export const EMPTY_FLEET_DOCUMENT: FleetDocument = { schemaVersion: 1, fleets: [], attempts: [] };

const documentJson = Schema.fromJsonString(FleetDocument);
const decodeDocument = Schema.decodeUnknownOption(documentJson);
const encodeDocument = Schema.encodeSync(documentJson);
const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(FleetItemBody));

/** `null` when the saved text is not a document this build can read. */
export const parseFleetDocument = (raw: string | null): FleetDocument | null =>
  raw === null || raw.trim() === "" ? EMPTY_FLEET_DOCUMENT : Option.getOrNull(decodeDocument(raw));

export const serializeFleetDocument = (document: FleetDocument): string | null =>
  document.fleets.length === 0 && document.attempts.length === 0 ? null : encodeDocument(document);

export const updateStoredFleet = (
  document: FleetDocument,
  fleetId: FleetId,
  update: (fleet: StoredFleet) => StoredFleet,
): FleetDocument => {
  const current = document.fleets.find((fleet) => fleet.fleetId === fleetId);
  const next = current === undefined ? undefined : update(current);
  return next === undefined || next === current
    ? document
    : {
        ...document,
        fleets: document.fleets.map((fleet) => (fleet.fleetId === fleetId ? next : fleet)),
      };
};

export const withPairingAttempt = (
  document: FleetDocument,
  attempt: typeof PairingAttempt.Type,
): FleetDocument => ({
  ...document,
  attempts: [...document.attempts, attempt].slice(-MAX_ATTEMPTS),
});

/** A profile's own counter orders them. Every holder breaks a tie alike, so digests agree. */
export const isNewerFleetProfile = (
  next: Pick<FleetProfileFact, "id" | "body">,
  current: Pick<FleetProfileFact, "id" | "body"> | undefined,
) =>
  current === undefined ||
  next.body.revision > current.body.revision ||
  (next.body.revision === current.body.revision && next.id > current.id);

/** Each item's body, decoded once for as long as it is held. */
export type FleetBodies = Map<FleetItemId, FleetItemBody | null>;

export const readFleetBody = (bodies: FleetBodies, item: StoredItem) => {
  let body = bodies.get(item.id);
  if (body === undefined) {
    body = Option.getOrNull(decodeBody(item.body));
    bodies.set(item.id, body);
  }
  return body;
};

const profileOf = (bodies: FleetBodies, item: StoredItem) => {
  const body = readFleetBody(bodies, item);
  return body?.type === "profile" ? body : undefined;
};

/** Adds checked items to a fleet. Another tab may have saved some of them already. */
export const withFleetItems = (
  fleet: StoredFleet,
  bodies: FleetBodies,
  added: ReadonlyArray<{ readonly id: FleetItemId; readonly item: FleetItem }>,
): StoredFleet => {
  const held = new Map(fleet.items.map((item) => [item.id, item]));
  const profiles = new Map<FleetEnrollmentId, { id: FleetItemId; body: FleetProfileBody }>();
  for (const item of fleet.items) {
    const body = profileOf(bodies, item);
    if (body !== undefined) profiles.set(body.enrollmentId, { id: item.id, body });
  }
  let changed = false;
  for (const { id, item } of added) {
    if (held.has(id)) continue;
    const stored = { id, body: item.body, signature: item.signature };
    const body = profileOf(bodies, stored);
    if (body !== undefined) {
      const current = profiles.get(body.enrollmentId);
      if (!isNewerFleetProfile({ id, body }, current)) continue;
      if (current !== undefined) held.delete(current.id);
      profiles.set(body.enrollmentId, { id, body });
    }
    held.set(id, stored);
    changed = true;
  }
  return changed ? { ...fleet, items: [...held.values()] } : fleet;
};

/** A fleet this app is in, with its membership decided. */
export interface HeldFleet {
  readonly fleetId: FleetId;
  readonly app: FleetAppSubject;
  readonly pairedInClear: boolean;
  readonly signingOut: boolean;
  readonly items: ReadonlyMap<FleetItemId, FleetItem>;
  readonly digest: string;
  readonly facts: ReadonlyMap<FleetItemId, SignedFleetFact>;
  readonly profiles: ReadonlyMap<FleetEnrollmentId, FleetProfileFact>;
  readonly members: ReadonlyMap<FleetEnrollmentId, FleetEnrollment>;
  readonly forgotten: ReadonlySet<EnvironmentId>;
  readonly cursors: StoredFleet["cursors"];
}

export const holdFleet = (
  stored: StoredFleet,
  bodies: FleetBodies,
  previous: HeldFleet | undefined,
): HeldFleet => {
  const base = {
    fleetId: stored.fleetId,
    app: stored.app,
    pairedInClear: stored.pairedInClear === true,
    signingOut: stored.signingOut === true,
    forgotten: new Set(stored.forgotten),
    cursors: stored.cursors,
  };
  const digest = fleetDigest(stored.items.map((item) => item.id));
  if (previous?.digest === digest) return { ...previous, ...base };
  const items = new Map<FleetItemId, FleetItem>();
  const facts = new Map<FleetItemId, SignedFleetFact>();
  const profiles = new Map<FleetEnrollmentId, FleetProfileFact>();
  for (const stored_ of stored.items) {
    const { id } = stored_;
    const item = { body: stored_.body, signature: stored_.signature };
    items.set(id, item);
    const body = readFleetBody(bodies, stored_);
    if (body === null) continue;
    if (body.type !== "profile") facts.set(id, { id, item, body });
    else if (isNewerFleetProfile({ id, body }, profiles.get(body.enrollmentId)))
      profiles.set(body.enrollmentId, { id, item, body });
  }
  return {
    ...base,
    items,
    digest,
    facts,
    profiles,
    members: decideFleet(stored.fleetId, facts.values()),
  };
};
