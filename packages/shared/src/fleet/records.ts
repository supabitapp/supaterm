import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  FleetAppSubject,
  FleetComputerSubject,
  FleetEnrollmentId,
  FleetItemBody,
  FleetItemId,
  FleetPairingId,
  FleetPublicKey,
  FleetSignature,
  type FleetId,
  type FleetItem,
  type FleetProfileBody,
  type FleetProofPurpose,
  type FleetRecordBody,
  type FleetSubject,
} from "@supaterm/contracts/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { decodeBase64, encodeBase64 } from "../relay/protocol.ts";
import { type FleetFact, linkFleetFacts } from "./membership.ts";

// Each kind of signed or hashed text starts with its own line, so none can stand in for another.
const ITEM_DOMAIN = "supaterm-fleet-item-v1\n";
const PROOF_DOMAIN = "supaterm-fleet-proof-v1\n";
const PAIRING_DOMAIN = "supaterm-fleet-pairing-v1\n";
const SUBJECT_DOMAIN = "supaterm-fleet-subject-v1\n";

const utf8 = (text: string) => new TextEncoder().encode(text);
const digestText = (text: string) => encodeBase64(sha256(utf8(text)));

const BodyText = Schema.fromJsonString(FleetItemBody);
const encodeBody = Schema.encodeSync(BodyText);
const decodeBody = Schema.decodeUnknownOption(BodyText);

export const fleetPublicKey = (secret: Uint8Array) =>
  FleetPublicKey.make(encodeBase64(ed25519.getPublicKey(secret)));

const fleetSignature = (signature: Uint8Array) => FleetSignature.make(encodeBase64(signature));

export const signFleetBytes = (secret: Uint8Array, bytes: Uint8Array) =>
  fleetSignature(ed25519.sign(bytes, secret));

export const verifyFleetBytes = (
  publicKey: FleetPublicKey,
  bytes: Uint8Array,
  signature: FleetSignature,
) => {
  try {
    return ed25519.verify(decodeBase64(signature), bytes, decodeBase64(publicKey));
  } catch {
    return false;
  }
};

type SubjectKey = { readonly publicKey: FleetPublicKey; readonly pairingId: FleetPairingId };

/** One invitation is one pairing, so a computer that retries it asks for the same enrollment. */
export const fleetInvitationPairingId = (fleetId: FleetId, credential: string) =>
  FleetPairingId.make(digestText(PAIRING_DOMAIN + JSON.stringify([fleetId, credential])));

const enrollmentIdOf = (fields: ReadonlyArray<string>) =>
  FleetEnrollmentId.make(digestText(SUBJECT_DOMAIN + JSON.stringify(fields)));

export const fleetComputerSubject = ({
  publicKey,
  pairingId,
  environmentId,
}: SubjectKey & { readonly environmentId: EnvironmentId }): FleetComputerSubject => ({
  kind: "computer",
  enrollmentId: enrollmentIdOf(["computer", publicKey, pairingId, environmentId]),
  publicKey,
  pairingId,
  environmentId,
});

export const fleetAppSubject = ({ publicKey, pairingId }: SubjectKey): FleetAppSubject => ({
  kind: "app",
  enrollmentId: enrollmentIdOf(["app", publicKey, pairingId]),
  publicKey,
  pairingId,
});

export const isFleetSubjectIntact = (subject: FleetSubject) =>
  (subject.kind === "computer" ? fleetComputerSubject(subject) : fleetAppSubject(subject))
    .enrollmentId === subject.enrollmentId;

export const fleetItemId = (item: Pick<FleetItem, "body">) =>
  FleetItemId.make(digestText(ITEM_DOMAIN + item.body));

/** The text to keep and the bytes to sign for it. */
export const sealFleetBody = (body: FleetItemBody) => {
  const text = encodeBody(body);
  return { text, bytes: utf8(ITEM_DOMAIN + text) };
};

export const signFleetItem = (secret: Uint8Array, body: FleetItemBody): FleetItem => {
  const { text, bytes } = sealFleetBody(body);
  return { body: text, signature: signFleetBytes(secret, bytes) };
};

export const fleetProofBytes = (input: {
  readonly purpose: FleetProofPurpose;
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  /** The computer the proof is made for, so it is worth nothing to any other. */
  readonly audience: EnvironmentId;
  readonly challenge: string;
}) =>
  utf8(
    PROOF_DOMAIN +
      JSON.stringify([
        input.purpose,
        input.fleetId,
        input.enrollmentId,
        input.audience,
        input.challenge,
      ]),
  );

/** One line for a set of items, equal exactly when the sets are. */
export const fleetDigest = (ids: Iterable<FleetItemId>) => digestText([...ids].sort().join("\n"));

export interface FleetProfileFact {
  readonly id: FleetItemId;
  readonly item: FleetItem;
  readonly body: FleetProfileBody;
}

/** A profile's own counter orders them. Every holder breaks a tie alike, so digests agree. */
export const isNewerFleetProfile = (
  next: Pick<FleetProfileFact, "id" | "body">,
  current: Pick<FleetProfileFact, "id" | "body"> | undefined,
) =>
  current === undefined ||
  next.body.revision > current.body.revision ||
  (next.body.revision === current.body.revision && next.id > current.id);

export interface SignedFleetFact extends FleetFact {
  readonly item: FleetItem;
}

/** An item this computer verified before it stored it. */
export const openStoredFleetItem = (item: FleetItem) => {
  const body = Option.getOrUndefined(decodeBody(item.body));
  if (body === undefined) return undefined;
  const id = fleetItemId(item);
  return body.type === "profile" ? { id, item, body } : { id, item, body };
};

const signedBy = (item: FleetItem, publicKey: FleetPublicKey) =>
  verifyFleetBytes(publicKey, utf8(ITEM_DOMAIN + item.body), item.signature);

export interface FleetAdmission {
  /** New facts whose signature and whole chain of support check out, each after its support. */
  readonly records: ReadonlyArray<SignedFleetFact>;
  readonly profiles: ReadonlyArray<FleetProfileFact>;
  /** Well-formed items whose support is not held. They decide nothing until it arrives. */
  readonly waiting: ReadonlyArray<{ readonly id: FleetItemId; readonly item: FleetItem }>;
  /** IDs for which no copy could be valid here. */
  readonly rejected: number;
}

/** Checks `items` against the facts already held. The order they arrive in does not matter. */
export function admitFleetItems(
  fleetId: FleetId,
  held: ReadonlyMap<FleetItemId, FleetFact>,
  items: Iterable<FleetItem>,
): FleetAdmission {
  const steps = admissionSteps(fleetId, held, items);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

// A signature takes about 1 ms in Node and tens of them in Hermes.
const ADMISSION_TURN_MS = 8;

/** `admitFleetItems` that lets the host run between signatures, for pages from elsewhere. */
export const admitFleetItemsInTurns = Effect.fn("fleet.admitItems")(function* (
  fleetId: FleetId,
  held: ReadonlyMap<FleetItemId, FleetFact>,
  items: Iterable<FleetItem>,
  yieldToHost: Effect.Effect<void>,
) {
  const steps = admissionSteps(fleetId, held, items);
  let turn = performance.now();
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
    if (performance.now() - turn < ADMISSION_TURN_MS) continue;
    yield* yieldToHost;
    turn = performance.now();
  }
});

function* admissionSteps(
  fleetId: FleetId,
  held: ReadonlyMap<FleetItemId, FleetFact>,
  items: Iterable<FleetItem>,
): Generator<void, FleetAdmission> {
  // An ID covers the body alone, so a copy with a bad signature must not stand in for a good one.
  const copies = new Map<FleetItemId, Map<FleetSignature, FleetItem>>();
  const records = new Map<FleetItemId, FleetFact>();
  const profiles = new Map<FleetItemId, FleetProfileBody>();
  for (const item of items) {
    const id = fleetItemId(item);
    if (held.has(id)) continue;
    const signed = copies.get(id);
    if (signed !== undefined) {
      signed.set(item.signature, item);
      continue;
    }
    copies.set(id, new Map([[item.signature, item]]));
    const body = Option.getOrUndefined(decodeBody(item.body));
    if (body === undefined) continue;
    if (body.type !== "profile") {
      if (isOwnRecord(fleetId, id, body)) records.set(id, { id, body });
    } else if (body.fleetId === fleetId) profiles.set(id, body);
  }
  const copySignedBy = (id: FleetItemId, publicKey: FleetPublicKey) =>
    [...(copies.get(id)?.values() ?? [])].find((item) => signedBy(item, publicKey));

  const known = new Map(held);
  const admitted: Array<SignedFleetFact> = [];
  const { linked, waiting: unlinked } = linkFleetFacts(fleetId, [
    ...held.values(),
    ...records.values(),
  ]);
  const waiting = new Set(unlinked.flatMap((fact) => (records.has(fact.id) ? [fact.id] : [])));
  for (const { id, body } of linked) {
    if (held.has(id)) continue;
    const signer = signerOf(known, body);
    const item = signer === undefined ? undefined : copySignedBy(id, signer);
    yield;
    // What rests on a forged record finds no signer either, so it is dropped with it.
    if (item === undefined) continue;
    const fact = { id, item, body };
    known.set(id, fact);
    admitted.push(fact);
  }

  const publicKeys = new Map(
    [...known.values()].flatMap(({ body }) =>
      body.type === "removal" ? [] : [[body.subject.enrollmentId, body.subject.publicKey] as const],
    ),
  );
  const admittedProfiles: Array<FleetProfileFact> = [];
  for (const [id, body] of profiles) {
    const publicKey = publicKeys.get(body.enrollmentId);
    if (publicKey === undefined) {
      waiting.add(id);
      continue;
    }
    const item = copySignedBy(id, publicKey);
    yield;
    if (item !== undefined) admittedProfiles.push({ id, item, body });
  }
  return {
    records: admitted,
    profiles: admittedProfiles,
    waiting: [...waiting].flatMap((id) =>
      [...(copies.get(id)?.values() ?? [])].map((item) => ({ id, item })),
    ),
    rejected: copies.size - admitted.length - admittedProfiles.length - waiting.size,
  };
}

const isOwnRecord = (fleetId: FleetId, id: FleetItemId, body: FleetRecordBody) =>
  (body.type === "creation" ? String(id) === fleetId : body.fleetId === fleetId) &&
  (body.type === "removal" || isFleetSubjectIntact(body.subject));

const signerOf = (facts: ReadonlyMap<FleetItemId, FleetFact>, body: FleetRecordBody) => {
  if (body.type === "creation") return body.subject.publicKey;
  const support = facts.get(body.support)?.body;
  return support === undefined || support.type === "removal"
    ? undefined
    : support.subject.publicKey;
};
