import * as Schema from "effect/Schema";

import { AuthClientPresentationMetadata } from "./auth.ts";
import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ExecutionEnvironmentPlatformOs } from "./environment.ts";
import { IrohRelayUrls, RelayPairingWords } from "./relay.ts";

/** New approvals stop here. Removals and records from other members are still taken. */
export const FLEET_MAX_RECORDS = 1_024;
export const FLEET_PAGE_MAX_BYTES = 64 * 1024;
export const FLEET_OFFER_MAX_IDS = 512;
export const FLEET_PAGE_MAX_ITEMS = 128;
const FLEET_ITEM_MAX_LENGTH = 56 * 1024;

const Digest = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/));

/** The ID of the fleet's creation record, so a fleet's name commits to who founded it. */
export const FleetId = Digest.pipe(Schema.brand("FleetId"));
export type FleetId = typeof FleetId.Type;

/** SHA-256 of an item's signed bytes. The same ID can never name other contents. */
export const FleetItemId = Digest.pipe(Schema.brand("FleetItemId"));
export type FleetItemId = typeof FleetItemId.Type;

/** SHA-256 of the subject it names, so an enrollment can never move to another key or computer. */
export const FleetEnrollmentId = Digest.pipe(Schema.brand("FleetEnrollmentId"));
export type FleetEnrollmentId = typeof FleetEnrollmentId.Type;

/** An Ed25519 public key as unpadded base64url. */
export const FleetPublicKey = Digest.pipe(Schema.brand("FleetPublicKey"));
export type FleetPublicKey = typeof FleetPublicKey.Type;

export const FleetSignature = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{86}$/)).pipe(
  Schema.brand("FleetSignature"),
);
export type FleetSignature = typeof FleetSignature.Type;

/** One intent to pair. A retry repeats it; pairing again on purpose makes another. */
export const FleetPairingId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{16,64}$/)).pipe(
  Schema.brand("FleetPairingId"),
);
export type FleetPairingId = typeof FleetPairingId.Type;

const subjectFields = {
  enrollmentId: FleetEnrollmentId,
  pairingId: FleetPairingId,
  publicKey: FleetPublicKey,
};

export const FleetComputerSubject = Schema.Struct({
  kind: Schema.Literal("computer"),
  ...subjectFields,
  environmentId: EnvironmentId,
});
export type FleetComputerSubject = typeof FleetComputerSubject.Type;

export const FleetAppSubject = Schema.Struct({ kind: Schema.Literal("app"), ...subjectFields });
export type FleetAppSubject = typeof FleetAppSubject.Type;

export const FleetSubject = Schema.Union([FleetComputerSubject, FleetAppSubject]);
export type FleetSubject = typeof FleetSubject.Type;

const Version = Schema.Literal(1);
/** The issuer's clock, for display. Nothing decides access by it. */
const IssuedAt = Schema.Number;

const FleetCreationBody = Schema.Struct({
  version: Version,
  type: Schema.Literal("creation"),
  subject: FleetComputerSubject,
  issuedAt: IssuedAt,
});

const FleetApprovalBody = Schema.Struct({
  version: Version,
  type: Schema.Literal("approval"),
  fleetId: FleetId,
  subject: FleetSubject,
  issuer: FleetEnrollmentId,
  /** The creation or approval that let the issuer act. */
  support: FleetItemId,
  issuedAt: IssuedAt,
});

const FleetRemovalBody = Schema.Struct({
  version: Version,
  type: Schema.Literal("removal"),
  fleetId: FleetId,
  enrollmentId: FleetEnrollmentId,
  issuer: FleetEnrollmentId,
  support: FleetItemId,
  /** The approvals the removed computer had issued that the issuer knew of. They stand. */
  known: Schema.Array(FleetItemId).check(Schema.isMaxLength(FLEET_MAX_RECORDS)),
  issuedAt: IssuedAt,
});

/** The facts access is decided from. */
export const FleetRecordBody = Schema.Union([
  FleetCreationBody,
  FleetApprovalBody,
  FleetRemovalBody,
]);
export type FleetRecordBody = typeof FleetRecordBody.Type;
export type FleetApprovalBody = typeof FleetApprovalBody.Type;
export type FleetRemovalBody = typeof FleetRemovalBody.Type;

/** What a member calls itself and where it answers. Hints only, signed by the member itself. */
export const FleetProfileBody = Schema.Struct({
  version: Version,
  type: Schema.Literal("profile"),
  fleetId: FleetId,
  enrollmentId: FleetEnrollmentId,
  /** Only the member writes its profile, so its own counter orders them. */
  revision: Schema.Int,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  os: Schema.optionalKey(ExecutionEnvironmentPlatformOs),
  /** Where a computer answers, in the order to try, relay address included. */
  addresses: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(512))).check(
    Schema.isMaxLength(12),
  ),
  irohRelayUrls: Schema.optionalKey(IrohRelayUrls),
});
export type FleetProfileBody = typeof FleetProfileBody.Type;

export const FleetItemBody = Schema.Union([FleetRecordBody, FleetProfileBody]);
export type FleetItemBody = typeof FleetItemBody.Type;

/** A record or profile as it is stored and sent: the exact bytes that were signed. */
export const FleetItem = Schema.Struct({
  body: Schema.String.check(Schema.isMaxLength(FLEET_ITEM_MAX_LENGTH)),
  signature: FleetSignature,
});
export type FleetItem = typeof FleetItem.Type;

const FleetItems = Schema.Array(FleetItem).check(Schema.isMaxLength(FLEET_PAGE_MAX_ITEMS));

/** What a signature over a challenge is for. One made for a purpose is refused for any other. */
export const FleetProofPurpose = Schema.Literals(["join", "session", "peer", "sync", "host"]);
export type FleetProofPurpose = typeof FleetProofPurpose.Type;

export const FleetProof = Schema.Struct({
  fleetId: FleetId,
  enrollmentId: FleetEnrollmentId,
  challenge: Schema.String.check(Schema.isMaxLength(512)),
  signature: FleetSignature,
});
export type FleetProof = typeof FleetProof.Type;

export const FleetChallengeRequest = Schema.Struct({
  fleetId: FleetId,
  nonce: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{22,64}$/)),
});
export type FleetChallengeRequest = typeof FleetChallengeRequest.Type;

export const FleetChallenge = Schema.Struct({
  challenge: Schema.String,
  /** This computer's signature over the caller's nonce, when it is in that fleet. */
  host: Schema.NullOr(
    Schema.Struct({ enrollmentId: FleetEnrollmentId, signature: FleetSignature }),
  ),
});
export type FleetChallenge = typeof FleetChallenge.Type;

export const FleetMemberKind = Schema.Literals(["computer", "app"]);
export type FleetMemberKind = typeof FleetMemberKind.Type;

export const FleetMemberStatus = Schema.Literals([
  "active",
  /**
   * Conflicting removals leave its membership undecided, so it has no fleet access meanwhile.
   * Members the conflict does not touch keep theirs. New records can settle it by themselves.
   */
  "suspended",
  /** Nothing that still counts approves it. Pairing it again does. */
  "unapproved",
  "removed",
  /** It signed its own departure, which nothing received later can undo. */
  "departed",
]);
export type FleetMemberStatus = typeof FleetMemberStatus.Type;

export const FleetMember = Schema.Struct({
  enrollmentId: FleetEnrollmentId,
  kind: FleetMemberKind,
  status: FleetMemberStatus,
  label: Schema.String,
  os: Schema.optionalKey(ExecutionEnvironmentPlatformOs),
  environmentId: Schema.optionalKey(EnvironmentId),
  joinedAt: Schema.Number,
  /** Someone revoked its access to this computer alone. It is still in the fleet. */
  deniedHere: Schema.optionalKey(Schema.Literal(true)),
});
export type FleetMember = typeof FleetMember.Type;

export const FleetSelfStatus = Schema.Literals([
  ...FleetMemberStatus.literals,
  /** Its signing key is gone or is not the one that was approved, so it cannot act as a member. */
  "identity-lost",
]);
export type FleetSelfStatus = typeof FleetSelfStatus.Type;

export const FleetState = Schema.Struct({
  fleetId: FleetId,
  self: FleetEnrollmentId,
  selfStatus: FleetSelfStatus,
  /** Changes whenever this computer's records or profiles do. */
  digest: Schema.String,
  members: Schema.Array(FleetMember),
});
export type FleetState = typeof FleetState.Type;

export const FleetSnapshot = Schema.Struct({
  fleet: Schema.NullOr(FleetState),
  /** Why this computer cannot be in a fleet, in an administrator's words. */
  disabled: Schema.optionalKey(Schema.String),
});
export type FleetSnapshot = typeof FleetSnapshot.Type;

/** Where a reader is in one store's items. Another store's cursor restarts from the beginning. */
export const FleetCursor = Schema.Struct({ store: Schema.String, sequence: Schema.Int });
export type FleetCursor = typeof FleetCursor.Type;

export const FleetExchangeRequest = Schema.Struct({
  fleetId: FleetId,
  /** The caller's digest. When it matches, nothing else is sent. */
  digest: Schema.String,
  cursor: Schema.NullOr(FleetCursor),
  /** Items the caller has that this computer may not. It answers with the ones it wants. */
  offer: Schema.Array(FleetItemId).check(Schema.isMaxLength(FLEET_OFFER_MAX_IDS)),
  items: FleetItems,
});
export type FleetExchangeRequest = typeof FleetExchangeRequest.Type;

export const FleetExchangeResponse = Schema.Struct({
  digest: Schema.String,
  cursor: FleetCursor,
  more: Schema.Boolean,
  items: FleetItems,
  want: Schema.Array(FleetItemId),
});
export type FleetExchangeResponse = typeof FleetExchangeResponse.Type;

export const FleetSyncRequest = Schema.Struct({
  proof: FleetProof,
  exchange: FleetExchangeRequest,
});
export type FleetSyncRequest = typeof FleetSyncRequest.Type;

export const FleetSyncResponse = Schema.Struct({
  exchange: FleetExchangeResponse,
  /** Signed by the next request of the same exchange. */
  challenge: Schema.String,
});
export type FleetSyncResponse = typeof FleetSyncResponse.Type;

const FleetCredential = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

export const FleetInvitationRequest = Schema.Struct({ credential: FleetCredential });

/** What an unspent invitation would do, read without spending it. */
export const FleetInvitationPreview = Schema.Struct({
  fleetId: FleetId,
  kind: FleetMemberKind,
  environmentId: EnvironmentId,
  label: Schema.String,
  /** The computers already in the fleet. */
  computers: Schema.Array(Schema.String),
});
export type FleetInvitationPreview = typeof FleetInvitationPreview.Type;

export const FleetEnrollRequest = Schema.Struct({
  credential: FleetCredential,
  subject: FleetSubject,
  proof: FleetProof,
  profile: FleetItem,
  client: Schema.optionalKey(AuthClientPresentationMetadata),
});
export type FleetEnrollRequest = typeof FleetEnrollRequest.Type;

export const FleetSession = Schema.Struct({
  accessToken: Schema.String,
  expiresIn: Schema.Int,
});
export type FleetSession = typeof FleetSession.Type;

export const FleetEnrollResult = Schema.Struct({
  fleetId: FleetId,
  /** The approval and every record it rests on come first, so one page proves the enrollment. */
  exchange: FleetExchangeResponse,
  /** A session on the inviting computer, for an app. */
  session: Schema.optionalKey(FleetSession),
});
export type FleetEnrollResult = typeof FleetEnrollResult.Type;

export const FleetSessionRequest = Schema.Struct({
  proof: FleetProof,
  /** Records that support the caller, for a computer that has not heard of it yet. */
  evidence: FleetItems,
  client: Schema.optionalKey(AuthClientPresentationMetadata),
});
export type FleetSessionRequest = typeof FleetSessionRequest.Type;

export const FleetErrorReason = Schema.Literals([
  "not-in-fleet",
  "already-in-fleet",
  "other-fleet",
  "disabled",
  "invitation-invalid",
  "invitation-other-kind",
  "proof-invalid",
  /** The records that would approve the caller have not arrived. Worth trying again. */
  "missing-evidence",
  "suspended",
  "unapproved",
  "removed",
  /** Someone revoked the caller on this computer only. */
  "denied-here",
  "identity-lost",
  "full",
  "unknown-member",
  "unreachable",
  "incompatible",
  "storage",
]);
export type FleetErrorReason = typeof FleetErrorReason.Type;

export class FleetError extends Schema.TaggedError<FleetError>()(
  "FleetError",
  { reason: FleetErrorReason, message: Schema.String },
  { httpApiStatus: 409 },
) {}
export const isFleetError = Schema.is(FleetError);

export const FleetInviteInput = Schema.Struct({
  kind: FleetMemberKind,
  label: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  /** Also offer it over the Encrypted Relay as four words. */
  words: Schema.optionalKey(Schema.Boolean),
});
export type FleetInviteInput = typeof FleetInviteInput.Type;

export const FleetInvitation = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: FleetMemberKind,
  fleetId: FleetId,
  credential: TrimmedNonEmptyString,
  expiresAt: Schema.DateTimeUtc,
  /** Absent when the relay is off or could not offer it. The credential still works directly. */
  relay: Schema.optionalKey(RelayPairingWords),
});
export type FleetInvitation = typeof FleetInvitation.Type;

export const FleetJoinInput = Schema.Struct({
  /** An invitation link, or the four pairing words. */
  invitation: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
});
export type FleetJoinInput = typeof FleetJoinInput.Type;

export const FleetMemberInput = Schema.Struct({ enrollmentId: FleetEnrollmentId });
export type FleetMemberInput = typeof FleetMemberInput.Type;

export const FleetLeaveResult = Schema.Struct({
  /** Whether another computer already has the departure. Otherwise it is delivered later. */
  delivered: Schema.Boolean,
});
export type FleetLeaveResult = typeof FleetLeaveResult.Type;

/** What a computer gets for its agents to work on another member through `/mcp`. */
export const FleetPeerGrant = Schema.Struct({
  accessToken: Schema.String,
  expiresIn: Schema.Int,
});
export type FleetPeerGrant = typeof FleetPeerGrant.Type;

/** What a person asks of this computer's membership. The CLI sends it to the running server. */
export const FleetCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("show") }),
  Schema.Struct({ type: Schema.Literal("create") }),
  Schema.Struct({ type: Schema.Literal("invite"), ...FleetInviteInput.fields }),
  Schema.Struct({ type: Schema.Literal("preview"), ...FleetJoinInput.fields }),
  Schema.Struct({ type: Schema.Literal("join"), ...FleetJoinInput.fields }),
  Schema.Struct({ type: Schema.Literal("leave") }),
  Schema.Struct({ type: Schema.Literal("forget") }),
  Schema.Struct({ type: Schema.Literal("remove"), ...FleetMemberInput.fields }),
  Schema.Struct({ type: Schema.Literal("allow"), ...FleetMemberInput.fields }),
]);
export type FleetCommand = typeof FleetCommand.Type;

export const FleetCommandResult = Schema.Struct({
  snapshot: FleetSnapshot,
  invitation: Schema.optionalKey(FleetInvitation),
  preview: Schema.optionalKey(FleetInvitationPreview),
  delivered: Schema.optionalKey(Schema.Boolean),
});
export type FleetCommandResult = typeof FleetCommandResult.Type;
