import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  FleetChange,
  type FleetChangeBody,
  type FleetChangeId,
  type FleetId,
  type FleetMember,
  type FleetMemberKey,
  type FleetMemberSummary,
  type FleetRemoval,
  type FleetState,
} from "@supaterm/contracts/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { type IrohRelayUrls, normalizeIrohRelayUrls } from "@supaterm/contracts/relay";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { relayAddressOf } from "./relay/protocol.ts";
import { stableStringify } from "./stableStringify.ts";

const encoder = new TextEncoder();
const changeMessage = (body: FleetChangeBody) =>
  encoder.encode(`supaterm-fleet-change/1\n${stableStringify(body)}`);

export interface VerifiedFleetChange {
  readonly id: FleetChangeId;
  readonly body: FleetChangeBody;
  readonly signature: string;
}

/** A member's secret key: 32 bytes from the platform's own secure randomness, which Hermes needs. */
export const newFleetSecret = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return yield* random.randomBytes(32);
});

/** How a client stores its key: in the same place, and as safely, as its bearer tokens. */
export const encodeFleetSecret = (secret: Uint8Array) => bytesToHex(secret);
export const decodeFleetSecret = (encoded: string) => hexToBytes(encoded);

export const fleetMemberKey = (secret: Uint8Array) =>
  bytesToHex(ed25519.getPublicKey(secret)) as FleetMemberKey;

export const signFleetChange = (
  secret: Uint8Array,
  body: Omit<FleetChangeBody, "author">,
): VerifiedFleetChange => {
  const signed = { ...body, author: fleetMemberKey(secret) };
  const message = changeMessage(signed);
  return {
    id: bytesToHex(sha256(message)) as FleetChangeId,
    body: signed,
    signature: bytesToHex(ed25519.sign(message, secret)),
  };
};

const isFleetChange = Schema.is(FleetChange);

const verifySignature = (signature: string, message: Uint8Array, key: string) => {
  try {
    return ed25519.verify(hexToBytes(signature), message, hexToBytes(key));
  } catch {
    return false;
  }
};

/** Null for anything that is not a change its author signed. */
export const verifyFleetChange = (change: unknown): VerifiedFleetChange | null => {
  if (!isFleetChange(change)) return null;
  const message = changeMessage(change.body);
  if (!verifySignature(change.signature, message, change.body.author)) return null;
  return {
    id: bytesToHex(sha256(message)) as FleetChangeId,
    body: change.body,
    signature: change.signature,
  };
};

export const fleetChangeWire = (change: VerifiedFleetChange): FleetChange => ({
  body: change.body,
  signature: change.signature,
});

const proofMessage = (purpose: string, challenge: string) =>
  encoder.encode(`supaterm-fleet-proof/1\n${purpose}\n${challenge}`);

export interface FleetProof {
  readonly key: FleetMemberKey;
  readonly signature: string;
}

/** Proves the key to a host that handed out `challenge`, for one `purpose` only. */
export const signFleetProof = (secret: Uint8Array, purpose: string, challenge: string) => ({
  key: fleetMemberKey(secret),
  signature: bytesToHex(ed25519.sign(proofMessage(purpose, challenge), secret)),
});

export const verifyFleetProof = (proof: FleetProof, purpose: string, challenge: string) =>
  verifySignature(proof.signature, proofMessage(purpose, challenge), proof.key);

class Ancestry {
  private readonly words: number;
  private readonly bits: Uint32Array;
  constructor(size: number) {
    this.words = Math.ceil(size / 32);
    this.bits = new Uint32Array(this.words * size);
  }
  add(of: number, ancestor: number) {
    this.bits[of * this.words + (ancestor >>> 5)]! |= 1 << (ancestor & 31);
  }
  inherit(of: number, from: number) {
    for (let word = 0; word < this.words; word++) {
      this.bits[of * this.words + word]! |= this.bits[from * this.words + word]!;
    }
  }
  has(of: number, ancestor: number) {
    return (this.bits[of * this.words + (ancestor >>> 5)]! & (1 << (ancestor & 31))) !== 0;
  }
}

const sameIdentity = (left: FleetMember, right: FleetMember) =>
  left.key === right.key &&
  left.kind === right.kind &&
  (left.kind === "device" ||
    (right.kind === "computer" && left.environmentId === right.environmentId));

export interface FleetResolution {
  readonly state: FleetState;
  /** Every change that counts, in the order the resolver applied them. */
  readonly changes: ReadonlyArray<VerifiedFleetChange>;
  readonly heads: ReadonlyArray<FleetChangeId>;
  /** Keys that were removed, which can never be members again. */
  readonly removedKeys: ReadonlySet<FleetMemberKey>;
  readonly member: (key: FleetMemberKey) => FleetMember | undefined;
}

/**
 * Folds a Fleet's changes into its members, the same way whatever order they arrived in.
 *
 * A change counts only if its author was added in the change's own causal past. A removal
 * cuts its subject off at what the remover had seen: anything else that member signed, before
 * or after it learned of the removal, counts for nothing. Removed keys never return.
 */
export const resolveFleet = (
  fleetId: FleetId,
  input: Iterable<VerifiedFleetChange>,
): FleetResolution | null => {
  const byId = new Map<string, VerifiedFleetChange>();
  for (const change of input) byId.set(change.id, change);
  const genesis = byId.get(fleetId);
  if (
    genesis === undefined ||
    genesis.body.fleetId !== null ||
    genesis.body.op.type !== "create" ||
    genesis.body.parents.length > 0 ||
    genesis.body.op.member.key !== genesis.body.author
  ) {
    return null;
  }

  const children = new Map<string, Array<VerifiedFleetChange>>();
  const waiting = new Map<string, number>();
  for (const change of byId.values()) {
    if (change.id === genesis.id) continue;
    if (change.body.fleetId !== fleetId || change.body.parents.length === 0) continue;
    const parents = new Set(change.body.parents);
    waiting.set(change.id, parents.size);
    for (const parent of parents) {
      const list = children.get(parent);
      if (list === undefined) children.set(parent, [change]);
      else list.push(change);
    }
  }

  const order: Array<VerifiedFleetChange> = [];
  const ready = [genesis];
  while (ready.length > 0) {
    ready.sort((left, right) => (left.id < right.id ? 1 : left.id > right.id ? -1 : 0));
    const next = ready.pop()!;
    order.push(next);
    for (const child of children.get(next.id) ?? []) {
      const left = waiting.get(child.id)! - 1;
      waiting.set(child.id, left);
      if (left === 0) ready.push(child);
    }
  }

  const index = new Map(order.map((change, position) => [change.id, position]));
  const ancestry = new Ancestry(order.length);
  order.forEach((change, position) => {
    for (const parent of change.body.parents) {
      const parentPosition = index.get(parent)!;
      ancestry.add(position, parentPosition);
      ancestry.inherit(position, parentPosition);
    }
  });

  const authorizedBy = (
    admissions: ReadonlyMap<string, ReadonlyArray<number>>,
    position: number,
    author: string,
  ) => (admissions.get(author) ?? []).some((admission) => ancestry.has(position, admission));

  const structural: Array<boolean> = [];
  const structuralAdmissions = new Map<string, Array<number>>();
  const removalsOf = new Map<string, Array<number>>();
  order.forEach((change, position) => {
    const { op, author } = change.body;
    const authorized = position === 0 || authorizedBy(structuralAdmissions, position, author);
    structural.push(authorized);
    if (!authorized) return;
    if (op.type === "create" || op.type === "add") {
      const list = structuralAdmissions.get(op.member.key);
      if (list === undefined) structuralAdmissions.set(op.member.key, [position]);
      else list.push(position);
    }
    if (op.type === "remove") {
      const list = removalsOf.get(op.key);
      if (list === undefined) removalsOf.set(op.key, [position]);
      else list.push(position);
    }
  });

  const valid: Array<boolean> = [];
  const admissions = new Map<string, Array<number>>();
  const records = new Map<string, { member: FleetMember; addedBy: string; addedAt: string }>();
  order.forEach((change, position) => {
    const { op, author } = change.body;
    const cutOff = (removalsOf.get(author) ?? []).some(
      (removal) => removal !== position && !ancestry.has(removal, position),
    );
    const record = records.get(author);
    const counts =
      structural[position]! &&
      !cutOff &&
      (position === 0 || authorizedBy(admissions, position, author)) &&
      (op.type !== "update" || (record !== undefined && sameIdentity(record.member, op.member)));
    valid.push(counts);
    if (!counts) return;
    if (op.type === "create" || op.type === "add") {
      const list = admissions.get(op.member.key);
      if (list === undefined) admissions.set(op.member.key, [position]);
      else list.push(position);
      if (!records.has(op.member.key)) {
        records.set(op.member.key, {
          member: op.member,
          addedBy: author,
          addedAt: change.body.at,
        });
      }
    }
    if (op.type === "update" && record !== undefined) {
      records.set(author, { ...record, member: op.member });
    }
  });

  const removedKeys = new Set(removalsOf.keys() as Iterable<FleetMemberKey>);
  const members: Array<FleetMemberSummary> = [];
  for (const [key, record] of records) {
    if (removedKeys.has(key as FleetMemberKey)) continue;
    members.push({
      member: record.member,
      addedBy: record.addedBy as FleetMemberKey,
      addedAt: record.addedAt,
    });
  }

  const computers = members.filter(({ member }) => member.kind === "computer");
  const removals: Array<FleetRemoval> = [];
  for (const [key, positions] of removalsOf) {
    const first = positions[0]!;
    const removal = order[first]!;
    const confirmed = (computer: string) =>
      order.some(
        (change, position) =>
          valid[position]! &&
          change.body.author === computer &&
          (position === first || ancestry.has(position, first)),
      );
    removals.push({
      key: key as FleetMemberKey,
      label: records.get(key)?.member.label ?? key.slice(0, 8),
      removedBy: removal.body.author,
      removedAt: removal.body.at,
      waitingFor: computers.flatMap(({ member }) => (confirmed(member.key) ? [] : [member.key])),
    });
  }

  const referenced = new Set(order.flatMap((change) => change.body.parents));
  const counted = order.filter((_, position) => structural[position]!);
  const memberByKey = new Map(members.map((summary) => [summary.member.key, summary.member]));
  return {
    state: { fleetId, members, removals },
    changes: counted,
    heads: order.flatMap((change) => (referenced.has(change.id) ? [] : [change.id])).sort(),
    removedKeys,
    member: (key) => memberByKey.get(key),
  };
};

export interface FleetInvitationLink {
  /** The inviting computer's relay address. */
  readonly address: string;
  readonly token: string;
  readonly environmentId: EnvironmentId;
  readonly irohRelayUrls?: IrohRelayUrls | undefined;
}

const INVITATION_PATH = "/fleet";

export const buildFleetInvitationUrl = (link: FleetInvitationLink): string => {
  const url = new URL(link.address);
  url.pathname = INVITATION_PATH;
  const hash = new URLSearchParams([
    ["invite", link.token],
    ["env", link.environmentId],
  ]);
  for (const relay of link.irohRelayUrls ?? []) hash.append("iroh", relay);
  url.hash = hash.toString();
  return url.toString();
};

/** Null for anything that is not a Fleet invitation to a relay address. */
export const readFleetInvitationUrl = (value: string): FleetInvitationLink | null => {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.pathname !== INVITATION_PATH) return null;
  const address = relayAddressOf(url.href);
  if (address === null) return null;
  const hash = new URLSearchParams(url.hash.slice(1));
  const token = hash.get("invite") ?? "";
  const environmentId = hash.get("env") ?? "";
  if (token === "" || environmentId === "") return null;
  const relays = hash.getAll("iroh");
  const irohRelayUrls = relays.length === 0 ? undefined : normalizeIrohRelayUrls(relays);
  if (irohRelayUrls === null) return null;
  return {
    address: `${address}/`,
    token,
    environmentId: environmentId as EnvironmentId,
    ...(irohRelayUrls === undefined ? {} : { irohRelayUrls }),
  };
};
