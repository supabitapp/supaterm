import * as Schema from "effect/Schema";

import { EnvironmentId } from "./baseSchemas.ts";
import { IrohRelayUrls } from "./relay.ts";

const isHex = (bytes: number) =>
  Schema.makeFilter((value: string) => new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(value), {
    expected: `${bytes} bytes of lowercase hex`,
  });

/** A member's Ed25519 public key. A removed key never joins again, so rejoining takes a new one. */
export const FleetMemberKey = Schema.String.check(isHex(32)).pipe(Schema.brand("FleetMemberKey"));
export type FleetMemberKey = typeof FleetMemberKey.Type;

/** The SHA-256 of a change's signed body. */
export const FleetChangeId = Schema.String.check(isHex(32)).pipe(Schema.brand("FleetChangeId"));
export type FleetChangeId = typeof FleetChangeId.Type;

/** The id of the change that created the Fleet. */
export const FleetId = Schema.String.check(isHex(32)).pipe(Schema.brand("FleetId"));
export type FleetId = typeof FleetId.Type;

export const FleetSignature = Schema.String.check(isHex(64));

export const MAX_FLEET_LABEL_LENGTH = 80;
const FleetLabel = Schema.String.check(
  Schema.makeFilter(
    (value: string) =>
      value.length > 0 && value.length <= MAX_FLEET_LABEL_LENGTH && value.trim() === value,
    { expected: `a trimmed name of 1 to ${MAX_FLEET_LABEL_LENGTH} characters` },
  ),
);

/** Signed bodies hash their JSON exactly as sent, so nothing here may transform on decode. */
export const FleetComputer = Schema.Struct({
  kind: Schema.Literal("computer"),
  key: FleetMemberKey,
  label: FleetLabel,
  environmentId: EnvironmentId,
  relayAddress: Schema.String,
  irohRelayUrls: Schema.optionalKey(IrohRelayUrls),
});
export type FleetComputer = typeof FleetComputer.Type;

export const FleetDevice = Schema.Struct({
  kind: Schema.Literal("device"),
  key: FleetMemberKey,
  label: FleetLabel,
});
export type FleetDevice = typeof FleetDevice.Type;

export const FleetMember = Schema.Union([FleetComputer, FleetDevice]);
export type FleetMember = typeof FleetMember.Type;

export const FleetOp = Schema.Union([
  Schema.Struct({ type: Schema.Literal("create"), member: FleetComputer }),
  Schema.Struct({ type: Schema.Literal("add"), member: FleetMember }),
  /** A member restating its own record, such as a new name. */
  Schema.Struct({ type: Schema.Literal("update"), member: FleetMember }),
  Schema.Struct({ type: Schema.Literal("remove"), key: FleetMemberKey }),
  /** A computer confirming it applied every change it names as a parent. */
  Schema.Struct({ type: Schema.Literal("ack") }),
]);
export type FleetOp = typeof FleetOp.Type;

export const FleetChangeBody = Schema.Struct({
  /** Null only on the change that creates the Fleet, whose id becomes the Fleet's id. */
  fleetId: Schema.NullOr(FleetId),
  /** The changes its author had seen, which is what lets a removal cut off what came after. */
  parents: Schema.Array(FleetChangeId),
  author: FleetMemberKey,
  /** The author's clock. Shown to people only: nothing orders or expires by it. */
  at: Schema.String,
  op: FleetOp,
});
export type FleetChangeBody = typeof FleetChangeBody.Type;

export const FleetChange = Schema.Struct({
  body: FleetChangeBody,
  signature: FleetSignature,
});
export type FleetChange = typeof FleetChange.Type;

export const MAX_FLEET_CHANGES = 4096;
export const FleetChanges = Schema.Array(FleetChange).check(Schema.isMaxLength(MAX_FLEET_CHANGES));

export const FleetMemberSummary = Schema.Struct({
  member: FleetMember,
  addedBy: FleetMemberKey,
  addedAt: Schema.String,
});
export type FleetMemberSummary = typeof FleetMemberSummary.Type;

export const FleetRemoval = Schema.Struct({
  key: FleetMemberKey,
  label: Schema.String,
  removedBy: FleetMemberKey,
  removedAt: Schema.String,
  /** Computers that have not confirmed the removal yet, so may still let the member in. */
  waitingFor: Schema.Array(FleetMemberKey),
});
export type FleetRemoval = typeof FleetRemoval.Type;

export const FleetState = Schema.Struct({
  fleetId: FleetId,
  members: Schema.Array(FleetMemberSummary),
  removals: Schema.Array(FleetRemoval),
});
export type FleetState = typeof FleetState.Type;

export const FleetErrorReason = Schema.Literals([
  "not_in_fleet",
  "already_in_fleet",
  "invitation_invalid",
  "not_a_member",
  "unreachable",
  "relay_unavailable",
  "incompatible",
  "forbidden",
  "storage",
]);
export type FleetErrorReason = typeof FleetErrorReason.Type;

export class FleetError extends Schema.TaggedError<FleetError>()(
  "FleetError",
  { reason: FleetErrorReason, message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
  { httpApiStatus: 403 },
) {}

/** Which Fleet this installation belongs to, as its clients see it. */
export const FleetView = Schema.Struct({
  self: Schema.NullOr(FleetMemberKey),
  state: Schema.NullOr(FleetState),
});
export type FleetView = typeof FleetView.Type;

export const FleetInvitation = Schema.Struct({
  id: Schema.String,
  words: Schema.String,
  /** The same invitation as a link, for the QR code. */
  invitationUrl: Schema.String,
  expiresAt: Schema.DateTimeUtc,
});
export type FleetInvitation = typeof FleetInvitation.Type;

export const FleetJoinInput = Schema.Struct({ invitationUrl: Schema.String });
export const FleetRemoveInput = Schema.Struct({ key: FleetMemberKey });
export const FleetCancelInvitationInput = Schema.Struct({ id: Schema.String });

/** A session on another Fleet computer, for a client of this one. */
export const FleetSignInInput = Schema.Struct({ key: FleetMemberKey });
export const FleetSignInResult = Schema.Struct({
  key: FleetMemberKey,
  environmentId: EnvironmentId,
  label: Schema.String,
  relayAddress: Schema.String,
  irohRelayUrls: Schema.optionalKey(IrohRelayUrls),
  token: Schema.String,
  expiresAt: Schema.DateTimeUtc,
});
export type FleetSignInResult = typeof FleetSignInResult.Type;

export const FleetProof = Schema.Struct({
  key: FleetMemberKey,
  challenge: Schema.String,
  signature: FleetSignature,
});
export type FleetProof = typeof FleetProof.Type;

export const FleetChallengeResult = Schema.Struct({ challenge: Schema.String });

export const FleetJoinRequest = Schema.Struct({
  invitation: Schema.String,
  member: FleetMember,
  /** The joining key signing the invitation itself, so only its holder can be added. */
  signature: FleetSignature,
});
export type FleetJoinRequest = typeof FleetJoinRequest.Type;

export const FleetSyncRequest = Schema.Struct({
  fleetId: FleetId,
  changes: FleetChanges,
  proof: FleetProof,
});
export type FleetSyncRequest = typeof FleetSyncRequest.Type;

export const FleetSessionRequest = Schema.Struct({
  ...FleetSyncRequest.fields,
  /** Who the session is for: the member itself, or a client it signs in for. */
  label: Schema.String.check(Schema.isMaxLength(200)),
});
export type FleetSessionRequest = typeof FleetSessionRequest.Type;

export const FleetChangesResult = Schema.Struct({ changes: FleetChanges });
export const FleetSessionResult = Schema.Struct({
  changes: FleetChanges,
  token: Schema.String,
  expiresAt: Schema.String,
});
export type FleetSessionResult = typeof FleetSessionResult.Type;
export const FleetLinkResult = Schema.Struct({
  changes: FleetChanges,
  token: Schema.String,
  expiresInSeconds: Schema.Number,
});
export type FleetLinkResult = typeof FleetLinkResult.Type;

export const FLEET_PROOF_PURPOSES = {
  join: "join",
  sync: "sync",
  session: "session",
  link: "link",
} as const;
