import type { AuthClientMetadata } from "@supaterm/contracts/auth";
import {
  FleetError,
  type FleetChallenge,
  type FleetChallengeRequest,
  type FleetEnrollRequest,
  type FleetEnrollResult,
  type FleetInvitationPreview,
  type FleetItem,
  type FleetMemberKind,
  type FleetMemberStatus,
  type FleetProof,
  type FleetProofPurpose,
  type FleetSession,
  type FleetSessionRequest,
  type FleetSubject,
  type FleetSyncRequest,
  type FleetSyncResponse,
} from "@supaterm/contracts/fleet";
import {
  fleetProofBytes,
  isFleetSubjectIntact,
  openStoredFleetItem,
  verifyFleetBytes,
} from "@supaterm/shared/fleet/records";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "../auth/PairingGrantStore.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as FleetMembership from "./FleetMembership.ts";
import * as FleetStore from "./FleetStore.ts";
import { fleetInvitationSubject, fleetInvitationTarget } from "./invitationSubject.ts";

const CHALLENGE_TTL = Duration.minutes(2);

/** Lets other members in: each proves its own key, and its standing is checked on this computer. */
export class FleetAccess extends Context.Service<
  FleetAccess,
  {
    readonly challenge: (
      request: FleetChallengeRequest,
    ) => Effect.Effect<FleetChallenge, FleetError>;
    readonly preview: (credential: string) => Effect.Effect<FleetInvitationPreview, FleetError>;
    /** Spends an invitation. The same subject can ask again and gets the same enrollment. */
    readonly enroll: (
      request: FleetEnrollRequest,
      client: AuthClientMetadata,
      browser?: EnvironmentAuth.AuthenticatedSession,
    ) => Effect.Effect<FleetEnrollResult, FleetError>;
    readonly issue: (
      kind: FleetMemberKind,
      request: FleetSessionRequest,
      client: AuthClientMetadata,
    ) => Effect.Effect<FleetSession, FleetError>;
    readonly sync: (request: FleetSyncRequest) => Effect.Effect<FleetSyncResponse, FleetError>;
  }
>()("supaterm/fleet/FleetAccess") {}

const error = (reason: FleetError["reason"], message: string) =>
  new FleetError({ reason, message });

const INVITATION_INVALID = error(
  "invitation-invalid",
  "That invitation has expired or was already used. Ask for a new one.",
);
const PROOF_INVALID = error("proof-invalid", "The signature did not check out. Try again.");

const MEMBER_REFUSALS: Record<Exclude<FleetMemberStatus, "active">, FleetError> = {
  suspended: error(
    "suspended",
    "Conflicting removals put this device's fleet access on hold. It comes back by itself if they are settled.",
  ),
  unapproved: error(
    "unapproved",
    "The approval this device joined with no longer counts. Pair it with the fleet again.",
  ),
  removed: error("removed", "This device was removed from the fleet."),
  departed: error("removed", "This device left the fleet."),
};

const failInternal = (cause: unknown) =>
  Effect.logWarning("A fleet member could not be let in", { cause }).pipe(
    Effect.andThen(
      Effect.fail(error("storage", "This computer could not check its fleet. Try again.")),
    ),
  );

const make = Effect.gen(function* () {
  const membership = yield* FleetMembership.FleetMembership;
  const store = yield* FleetStore.FleetStore;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const grants = yield* PairingGrantStore.PairingGrantStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const random = yield* SecureRandom.SecureRandom;
  // Kept in memory: a challenge is worth nothing after a restart.
  const signer = yield* PayloadSigner.fromSecret(yield* random.randomBytes(32).pipe(Effect.orDie));
  const spent = new Map<string, number>();

  const newChallenge = Effect.gen(function* () {
    const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(CHALLENGE_TTL);
    const payload = `${expiresAt}.${Base64Url.encode(yield* random.randomBytes(24).pipe(Effect.orDie))}`;
    return `${payload}.${yield* signer.sign(payload)}`;
  });

  /** Spends the challenge only for a signature that checks out, so nobody can use up another's. */
  const checkProof = Effect.fn("FleetAccess.checkProof")(function* (
    proof: FleetProof,
    purpose: FleetProofPurpose,
    subject: FleetSubject,
  ) {
    const now = yield* Clock.currentTimeMillis;
    for (const [challenge, expiresAt] of spent) if (expiresAt <= now) spent.delete(challenge);
    const end = proof.challenge.lastIndexOf(".");
    const payload = proof.challenge.slice(0, Math.max(end, 0));
    const expiresAt = Number(payload.split(".")[0]);
    const signed = fleetProofBytes({
      purpose,
      fleetId: proof.fleetId,
      enrollmentId: proof.enrollmentId,
      audience: yield* environment.getEnvironmentId,
      challenge: proof.challenge,
    });
    if (
      proof.enrollmentId !== subject.enrollmentId ||
      !(expiresAt > now) ||
      spent.has(proof.challenge) ||
      !(yield* signer.verify(payload, proof.challenge.slice(end + 1))) ||
      !verifyFleetBytes(subject.publicKey, signed, proof.signature)
    ) {
      return yield* PROOF_INVALID;
    }
    spent.set(proof.challenge, expiresAt);
  });

  const requireView = membership.view.pipe(
    Effect.filterOrFail(
      (view) => view !== null,
      () => error("not-in-fleet", "This computer is not in a fleet."),
    ),
  );

  const requireFleet = Effect.fnUntraced(function* (fleetId: FleetProof["fleetId"]) {
    const view = yield* requireView;
    if (view.fleetId !== fleetId) {
      return yield* error("other-fleet", "This computer is in another fleet.");
    }
    return view;
  });

  /** The caller as this computer knows it, or as its own records describe it until they are checked. */
  const findSubject = (
    view: FleetMembership.FleetView,
    proof: FleetProof,
    evidence: ReadonlyArray<FleetItem>,
  ) => {
    const known = view.enrollments.get(proof.enrollmentId)?.subject;
    if (known !== undefined) return known;
    for (const item of evidence) {
      const body = openStoredFleetItem(item)?.body;
      if (
        (body?.type === "approval" || body?.type === "creation") &&
        body.subject.enrollmentId === proof.enrollmentId &&
        isFleetSubjectIntact(body.subject)
      ) {
        return body.subject;
      }
    }
    return undefined;
  };

  const MISSING_EVIDENCE = error(
    "missing-evidence",
    "This computer has not heard that the device was approved yet. It works once the approval arrives.",
  );

  const challenge: FleetAccess["Service"]["challenge"] = Effect.fn("FleetAccess.challenge")(
    function* ({ fleetId, nonce }) {
      const view = yield* membership.view;
      const own = { challenge: yield* newChallenge, host: null };
      if (view?.fleetId !== fleetId || view.selfStatus === "identity-lost") return own;
      const { sign } = yield* membership.signer;
      return {
        ...own,
        host: {
          enrollmentId: view.self,
          signature: sign(
            fleetProofBytes({
              purpose: "host",
              fleetId,
              enrollmentId: view.self,
              audience: yield* environment.getEnvironmentId,
              challenge: nonce,
            }),
          ),
        },
      };
    },
  );

  /** The invitation behind `credential`, for this computer's current fleet. Spent ones count too. */
  const findInvitation = Effect.fn("FleetAccess.findInvitation")(function* (credential: string) {
    const link = Option.getOrUndefined(
      yield* grants.inspect(credential).pipe(Effect.catch(failInternal)),
    );
    const target = link === undefined ? undefined : fleetInvitationTarget(link.subject);
    if (link === undefined || target === undefined || link.revokedAt !== null) {
      return yield* INVITATION_INVALID;
    }
    const view = yield* requireView;
    if (view.fleetId !== target.fleetId || view.selfStatus !== "active") {
      return yield* INVITATION_INVALID;
    }
    return { link, target, view };
  });

  const preview: FleetAccess["Service"]["preview"] = Effect.fn("FleetAccess.preview")(
    function* (credential) {
      const { link, target, view } = yield* findInvitation(credential);
      if (
        link.consumedAt !== null ||
        DateTime.isGreaterThanOrEqualTo(yield* DateTime.now, link.expiresAt)
      ) {
        return yield* INVITATION_INVALID;
      }
      const { environmentId, label } = yield* environment.getDescriptor;
      return {
        fleetId: target.fleetId,
        kind: target.kind,
        environmentId,
        label,
        computers: [
          label,
          ...FleetMembership.activeComputers(view).map(
            ({ subject, profile }) => profile?.label ?? subject.environmentId,
          ),
        ],
      };
    },
  );

  const openSession = Effect.fn("FleetAccess.openSession")(function* (
    kind: FleetMemberKind,
    enrollmentId: FleetProof["enrollmentId"],
    client: AuthClientMetadata,
  ) {
    const session = yield* auth.issueFleetSession({ kind, enrollmentId, client }).pipe(
      Effect.catchTags({
        ManagedPolicyRefusedError: (refused) => Effect.fail(error("disabled", refused.message)),
      }),
      Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, failInternal),
    );
    if (session === null) {
      return yield* error(
        "denied-here",
        "Someone revoked this device's access to this computer. It can be allowed again in this computer's fleet settings.",
      );
    }
    const now = yield* DateTime.now;
    return {
      accessToken: session.token,
      expiresIn: Math.max(
        0,
        Math.floor((session.expiresAt.epochMilliseconds - now.epochMilliseconds) / 1_000),
      ),
    };
  });

  const enroll: FleetAccess["Service"]["enroll"] = Effect.fn("FleetAccess.enroll")(function* (
    { credential, subject, proof, profile },
    client,
    browser,
  ) {
    const { link, target, view } = yield* findInvitation(credential);
    if (subject.kind !== target.kind) {
      return yield* error(
        "invitation-other-kind",
        target.kind === "computer"
          ? "That invitation adds a computer. Use it in that computer's fleet settings."
          : "That invitation pairs an app. Open it in the app you want to pair.",
      );
    }
    if (proof.fleetId !== target.fleetId) return yield* INVITATION_INVALID;
    if (!isFleetSubjectIntact(subject)) return yield* PROOF_INVALID;
    if (
      subject.kind === "computer" &&
      subject.environmentId === (yield* environment.getEnvironmentId)
    ) {
      return yield* error("already-in-fleet", "That invitation came from this computer.");
    }
    yield* checkProof(proof, "join", subject);
    if (link.consumedAt === null) {
      // The browser spent its first invitation to open this computer's page. That cookie
      // belongs to the same pairing, unlike a pre-existing, independent browser login.
      const cookie =
        browser?.method === "browser-session-cookie" &&
        browser.subject === fleetInvitationSubject(target)
          ? browser.sessionId
          : undefined;
      const redeem = grants
        .consume(
          credential,
          target.kind === "computer" ? { allowedSubject: fleetInvitationSubject(target) } : {},
        )
        .pipe(
          Effect.mapError(() => INVITATION_INVALID),
          Effect.andThen(
            store.redeem(link.id, subject.enrollmentId, cookie).pipe(Effect.catch(failInternal)),
          ),
        );
      yield* membership.approve(subject, profile, redeem);
    } else {
      const redeemedBy = yield* store.redeemedBy(link.id).pipe(Effect.catch(failInternal));
      if (redeemedBy !== subject.enrollmentId) return yield* INVITATION_INVALID;
    }
    const after = yield* requireView;
    const status = after.enrollments.get(subject.enrollmentId)?.status;
    if (status !== "active") return yield* MEMBER_REFUSALS[status ?? "unapproved"];
    return {
      fleetId: view.fleetId,
      exchange: {
        digest: after.digest,
        // The proof comes first and out of order, so the reader still starts from the beginning.
        cursor: { store: after.store, sequence: 0 },
        more: true,
        items: [
          ...membership.evidence(after, subject.enrollmentId),
          // Where the inviter answers, so the newcomer can come back for the rest.
          ...[after.profiles.get(after.self)?.item ?? []].flat(),
        ],
        want: [],
      },
      ...(subject.kind === "app"
        ? { session: yield* openSession("app", subject.enrollmentId, client) }
        : {}),
    };
  }, membership.whileUnchanged);

  const issue: FleetAccess["Service"]["issue"] = Effect.fn("FleetAccess.issue")(function* (
    kind,
    { proof, evidence },
    client,
  ) {
    if (membership.disabled !== undefined) return yield* error("disabled", membership.disabled);
    const view = yield* requireFleet(proof.fleetId);
    if (view.selfStatus !== "active") {
      return yield* error(
        "not-in-fleet",
        "This computer cannot let its fleet in right now, because its own membership is not active.",
      );
    }
    const subject = findSubject(view, proof, evidence);
    if (subject === undefined) return yield* MISSING_EVIDENCE;
    if (subject.kind !== kind) return yield* PROOF_INVALID;
    yield* checkProof(proof, kind === "app" ? "session" : "peer", subject);
    yield* membership.apply(evidence, { source: proof.enrollmentId, keepWaiting: false });
    return yield* membership.whileUnchanged(
      Effect.gen(function* () {
        // The evidence just accepted can remove this computer too.
        const after = yield* requireFleet(proof.fleetId);
        if (after.selfStatus !== "active")
          return yield* error("not-in-fleet", "This computer is no longer active in this fleet.");
        const current = after.enrollments.get(proof.enrollmentId);
        if (current === undefined) return yield* MISSING_EVIDENCE;
        if (current.status !== "active") return yield* MEMBER_REFUSALS[current.status];
        return yield* openSession(kind, proof.enrollmentId, client);
      }),
    );
  });

  const sync: FleetAccess["Service"]["sync"] = Effect.fn("FleetAccess.sync")(function* ({
    proof,
    exchange,
  }) {
    const view = yield* requireFleet(proof.fleetId);
    const subject = findSubject(view, proof, exchange.items);
    if (subject === undefined) return yield* MISSING_EVIDENCE;
    yield* checkProof(proof, "sync", subject);
    return {
      exchange: yield* membership.exchange(exchange, proof.enrollmentId),
      challenge: yield* newChallenge,
    };
  });

  return FleetAccess.of({ challenge, preview, enroll, issue, sync });
});

export const layer = Layer.effect(FleetAccess, make);
