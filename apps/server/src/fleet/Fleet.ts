import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { PeerLinkError } from "@supaterm/contracts/peerLink";
import {
  FLEET_PROOF_PURPOSES,
  FleetError,
  type FleetChange,
  type FleetComputer,
  type FleetId,
  type FleetInvitation,
  type FleetJoinRequest,
  type FleetLinkResult,
  type FleetMember,
  type FleetMemberKey,
  type FleetOp,
  type FleetSessionRequest,
  type FleetSessionResult,
  type FleetSignInResult,
  type FleetSyncRequest,
  type FleetView,
  MAX_FLEET_LABEL_LENGTH,
} from "@supaterm/contracts/fleet";
import {
  buildFleetInvitationUrl,
  fleetChangeWire,
  fleetMemberKey,
  newFleetSecret,
  readFleetInvitationUrl,
  resolveFleet,
  signFleetChange,
  signFleetProof,
  verifyFleetChange,
  verifyFleetProof,
  type FleetResolution,
  type VerifiedFleetChange,
} from "@supaterm/shared/fleet";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as FleetPeers from "./FleetPeers.ts";
import * as FleetRelay from "./FleetRelay.ts";

const IDENTITY_SECRET = "fleet-identity";
const INVITATION_TTL = Duration.minutes(5);
const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const MAX_CHALLENGES = 256;
const SYNC_INTERVAL = Duration.minutes(15);
const RETRY_INTERVAL = Duration.minutes(2);
const SESSION_SUBJECT_PREFIX = "fleet:";

const fleetSessionSubject = (key: FleetMemberKey) => `${SESSION_SUBJECT_PREFIX}${key}`;

interface Membership {
  readonly secret: Uint8Array;
  readonly key: FleetMemberKey;
  readonly fleetId: FleetId;
  readonly resolution: FleetResolution;
}

interface Invitation {
  readonly id: string;
  readonly expiresAt: DateTime.Utc;
  readonly cancel: () => void;
}

export class Fleet extends Context.Service<
  Fleet,
  {
    readonly view: Effect.Effect<FleetView>;
    readonly changes: Stream.Stream<FleetView>;
    /** Creates the Fleet on first use, then hands out a five-minute, single-use invitation. */
    readonly invite: (caller: FleetCaller) => Effect.Effect<FleetInvitation, FleetError>;
    readonly cancelInvitation: (id: string) => Effect.Effect<void>;
    /** Joins the Fleet an invitation link or its four words come from. */
    readonly join: (
      invitation: string,
      caller: FleetCaller,
    ) => Effect.Effect<FleetView, FleetError>;
    readonly remove: (key: FleetMemberKey) => Effect.Effect<FleetView, FleetError>;
    readonly leave: Effect.Effect<void, FleetError>;
    /** A session on another Fleet computer for a full-access client of this one. */
    readonly signIn: (
      key: FleetMemberKey,
      caller: FleetCaller & Pick<EnvironmentAuth.AuthenticatedSession, "sessionId">,
    ) => Effect.Effect<FleetSignInResult, FleetError>;
    readonly challenge: Effect.Effect<string>;
    readonly acceptJoin: (
      request: FleetJoinRequest,
    ) => Effect.Effect<ReadonlyArray<FleetChange>, FleetError>;
    readonly acceptSync: (
      request: FleetSyncRequest,
    ) => Effect.Effect<ReadonlyArray<FleetChange>, FleetError>;
    readonly acceptSession: (
      request: FleetSessionRequest,
    ) => Effect.Effect<FleetSessionResult, FleetError>;
    readonly acceptLink: (request: FleetSyncRequest) => Effect.Effect<FleetLinkResult, FleetError>;
    /** Keeps this computer in step with the others and linked to them, for as long as the scope lives. */
    readonly start: Effect.Effect<void, never, Scope.Scope>;
  }
>()("supaterm/fleet/Fleet") {}

/** Who asks. Every Fleet member holds full access on every Fleet computer, so only full access may add one. */
export type FleetCaller = Pick<EnvironmentAuth.AuthenticatedSession, "scopes">;

const fail = (reason: FleetError["reason"], message: string, cause?: unknown) =>
  Effect.fail(new FleetError({ reason, message, ...(cause === undefined ? {} : { cause }) }));

const requireFullAccess = (caller: FleetCaller) =>
  AuthStandardClientScopes.every((scope) => caller.scopes.includes(scope))
    ? Effect.void
    : fail("forbidden", "Only a client with full access here can add or open Fleet devices.");

const storageError = (cause: unknown) =>
  new FleetError({ reason: "storage", message: "The Fleet could not be saved here.", cause });

const fleetLabel = (label: string) => {
  const trimmed = label.trim().slice(0, MAX_FLEET_LABEL_LENGTH).trim();
  return trimmed === "" ? "Computer" : trimmed;
};

const sameRecord = (left: FleetMember, right: FleetMember) =>
  JSON.stringify(left) === JSON.stringify(right);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const fleetRelay = yield* FleetRelay.FleetRelay;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const peerLinks = yield* PeerLinks.PeerLinks;
  const peers = yield* FleetPeers.FleetPeers;
  const random = yield* SecureRandom.SecureRandom;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const lock = yield* Semaphore.make(1);
  const locked = lock.withPermits(1);
  const invitations = new Map<string, Invitation>();
  const challenges = new Map<string, number>();
  const wakeups = yield* Queue.sliding<void>(1);
  const wake = Queue.offer(wakeups, undefined).pipe(Effect.asVoid);

  const load = Effect.gen(function* () {
    const secret = yield* secrets.get(IDENTITY_SECRET);
    if (Option.isNone(secret)) return null;
    const rows = yield* sql<{ readonly fleet_id: string; readonly change_json: string }>`
      SELECT fleet_id, change_json FROM fleet_changes
    `.pipe(NodeSqliteClient.readOnly);
    const fleetId = rows[0]?.fleet_id as FleetId | undefined;
    if (fleetId === undefined) return null;
    const changes = rows.flatMap((row) => {
      const verified = verifyFleetChange(JSON.parse(row.change_json));
      return verified === null ? [] : [verified];
    });
    const resolution = resolveFleet(fleetId, changes);
    if (resolution === null) return null;
    const key = fleetMemberKey(secret.value);
    return { secret: secret.value, key, fleetId, resolution } satisfies Membership;
  }).pipe(Effect.orElseSucceed(() => null));

  const current = yield* SubscriptionRef.make<Membership | null>(yield* load);

  const viewOf = (membership: Membership | null): FleetView =>
    membership === null || membership.resolution.member(membership.key) === undefined
      ? { self: null, state: null }
      : { self: membership.key, state: membership.resolution.state };

  const insertChanges = (fleetId: FleetId, changes: ReadonlyArray<VerifiedFleetChange>) =>
    Effect.forEach(
      changes,
      (change) => sql`
        INSERT OR IGNORE INTO fleet_changes (change_id, fleet_id, change_json)
        VALUES (${change.id}, ${fleetId}, ${JSON.stringify(fleetChangeWire(change))})
      `,
      { discard: true },
    );

  const revokeMember = Effect.fn("Fleet.revokeMember")(function* (key: string) {
    const grants = yield* sql<{ readonly session_id: string }>`
      SELECT session_id FROM fleet_grants WHERE member_key = ${key}
    `;
    for (const grant of grants) {
      yield* auth.revokeSession(AuthSessionId.make(grant.session_id)).pipe(Effect.ignore);
    }
    yield* sql`DELETE FROM fleet_grants WHERE member_key = ${key}`;
    const links = yield* sql<{ readonly environment_id: string }>`
      SELECT environment_id FROM fleet_links WHERE member_key = ${key}
    `;
    for (const link of links) {
      yield* peerLinks.unlink(EnvironmentId.make(link.environment_id)).pipe(Effect.ignore);
    }
    yield* sql`DELETE FROM fleet_links WHERE member_key = ${key}`;
  });

  const dissolve = Effect.fn("Fleet.dissolve")(function* () {
    const keys = yield* sql<{ readonly member_key: string }>`
      SELECT member_key FROM fleet_grants UNION SELECT member_key FROM fleet_links
    `;
    yield* Effect.forEach(keys, (row) => revokeMember(row.member_key), { discard: true });
    yield* sql`DELETE FROM fleet_changes`;
    yield* secrets.remove(IDENTITY_SECRET);
    for (const invitation of invitations.values()) invitation.cancel();
    invitations.clear();
    yield* SubscriptionRef.set(current, null);
  });

  /** Folds `incoming` in, saves what counts and acts on what changed. The caller holds the lock. */
  const apply = Effect.fn("Fleet.apply")(function* (
    membership: Membership,
    incoming: Iterable<unknown>,
  ): Effect.fn.Return<
    { readonly membership: Membership | null; readonly added: number },
    FleetError
  > {
    const known = new Set(membership.resolution.changes.map((change) => change.id));
    const verified = [...incoming].flatMap((change) => {
      const checked = verifyFleetChange(change);
      return checked === null || known.has(checked.id) ? [] : [checked];
    });
    if (verified.length === 0) return { membership, added: 0 };
    const resolution = resolveFleet(membership.fleetId, [
      ...membership.resolution.changes,
      ...verified,
    ]);
    if (resolution === null) return { membership, added: 0 };
    const added = resolution.changes.filter((change) => !known.has(change.id));
    if (added.length === 0) return { membership, added: 0 };
    yield* insertChanges(membership.fleetId, added).pipe(Effect.mapError(storageError));
    const next = { ...membership, resolution };
    if (resolution.removedKeys.has(membership.key)) {
      yield* dissolve().pipe(Effect.mapError(storageError));
      return { membership: null, added: added.length };
    }
    // Access ends before anyone is shown the member as gone.
    const newlyRemoved = [...resolution.removedKeys].filter(
      (key) => !membership.resolution.removedKeys.has(key),
    );
    yield* Effect.forEach(newlyRemoved, revokeMember, { discard: true }).pipe(
      Effect.mapError(storageError),
    );
    yield* SubscriptionRef.set(current, next);
    const owesAck = resolution.state.removals.some((removal) =>
      removal.waitingFor.includes(membership.key),
    );
    if (owesAck) {
      const acked = yield* author(next, { type: "ack" });
      return { membership: acked, added: added.length + 1 };
    }
    return { membership: next, added: added.length };
  });

  const author = Effect.fn("Fleet.author")(function* (membership: Membership, op: FleetOp) {
    const change = signFleetChange(membership.secret, {
      fleetId: membership.fleetId,
      parents: membership.resolution.heads,
      at: DateTime.formatIso(yield* DateTime.now),
      op,
    });
    const applied = yield* apply(membership, [fleetChangeWire(change)]);
    return applied.membership;
  });

  const selfComputer = Effect.fn("Fleet.selfComputer")(function* (key: FleetMemberKey) {
    const reach = yield* fleetRelay.self;
    const descriptor = yield* environment.getDescriptor;
    return {
      kind: "computer",
      key,
      label: fleetLabel(descriptor.label),
      environmentId: descriptor.environmentId,
      ...reach,
    } satisfies FleetComputer;
  });

  const requireMembership = Effect.gen(function* () {
    const membership = yield* SubscriptionRef.get(current);
    if (membership === null) return yield* fail("not_in_fleet", "This computer is not in a Fleet.");
    return membership;
  });

  /** Runs `change` on the latest membership, so a sync landing meanwhile is never written over. */
  const mutate = <A>(change: (membership: Membership) => Effect.Effect<A, FleetError>) =>
    locked(requireMembership.pipe(Effect.flatMap(change)));

  const create = Effect.gen(function* () {
    const secret = yield* newFleetSecret.pipe(
      Effect.provideService(SecureRandom.SecureRandom, random),
    );
    const key = fleetMemberKey(secret);
    const member = yield* selfComputer(key);
    const genesis = signFleetChange(secret, {
      fleetId: null,
      parents: [],
      at: DateTime.formatIso(yield* DateTime.now),
      op: { type: "create", member },
    });
    const fleetId = genesis.id as unknown as FleetId;
    const resolution = resolveFleet(fleetId, [genesis])!;
    yield* secrets.set(IDENTITY_SECRET, secret).pipe(Effect.mapError(storageError));
    yield* insertChanges(fleetId, [genesis]).pipe(Effect.mapError(storageError));
    const membership = { secret, key, fleetId, resolution } satisfies Membership;
    yield* SubscriptionRef.set(current, membership);
    return membership;
  });

  const dropExpiredInvitations = Effect.gen(function* () {
    const now = yield* DateTime.now;
    for (const [id, invitation] of invitations) {
      if (DateTime.isLessThanOrEqualTo(invitation.expiresAt, now)) {
        invitation.cancel();
        invitations.delete(id);
      }
    }
  });

  const invite: Fleet["Service"]["invite"] = Effect.fn("Fleet.invite")(function* (caller) {
    yield* requireFullAccess(caller);
    const membership = yield* locked(
      SubscriptionRef.get(current).pipe(
        Effect.filterOrElse(
          (existing): existing is Membership => existing !== null,
          () => create,
        ),
      ),
    );
    const self = membership.resolution.member(membership.key);
    if (self?.kind !== "computer") {
      return yield* fail("not_in_fleet", "This computer is not in a Fleet.");
    }
    yield* dropExpiredInvitations;
    const token = Base64Url.encode(yield* random.randomBytes(32));
    const id = yield* random.uuidV4();
    const expiresAt = DateTime.add(yield* DateTime.now, { minutes: 5 });
    const invitationUrl = buildFleetInvitationUrl({
      address: self.relayAddress,
      token,
      environmentId: self.environmentId,
      irohRelayUrls: self.irohRelayUrls,
    });
    const offer = yield* fleetRelay.offerWords(invitationUrl, INVITATION_TTL);
    invitations.set(token, { id, expiresAt, cancel: offer.cancel });
    runFork(
      Effect.promise(() => offer.proved).pipe(
        Effect.flatMap((proved) =>
          Effect.sync(() => {
            if (!proved) invitations.delete(token);
          }),
        ),
      ),
    );
    return {
      id,
      words: offer.words,
      invitationUrl,
      expiresAt,
    };
  });

  const cancelInvitation: Fleet["Service"]["cancelInvitation"] = (id) =>
    Effect.sync(() => {
      for (const [token, invitation] of invitations) {
        if (invitation.id !== id) continue;
        invitation.cancel();
        invitations.delete(token);
      }
    });

  const join: Fleet["Service"]["join"] = Effect.fn("Fleet.join")(function* (invitation, caller) {
    yield* requireFullAccess(caller);
    if ((yield* SubscriptionRef.get(current)) !== null) {
      return yield* fail(
        "already_in_fleet",
        "This computer is already in a Fleet. Leave it first.",
      );
    }
    const link = readFleetInvitationUrl(yield* fleetRelay.lookUp(invitation));
    if (link === null) {
      return yield* fail("invitation_invalid", "That is not a Fleet invitation.");
    }
    const selfId = yield* environment.getEnvironmentId;
    if (link.environmentId === selfId) {
      return yield* fail("forbidden", "That invitation is from this computer.");
    }
    // A key is kept across a lost reply, so asking again is answered as the member already added.
    const pending = yield* secrets.get(IDENTITY_SECRET).pipe(Effect.mapError(storageError));
    const secret = Option.isSome(pending)
      ? pending.value
      : yield* newFleetSecret.pipe(Effect.provideService(SecureRandom.SecureRandom, random));
    if (Option.isNone(pending)) {
      yield* secrets.set(IDENTITY_SECRET, secret).pipe(Effect.mapError(storageError));
    }
    const key = fleetMemberKey(secret);
    const member = yield* selfComputer(key);
    const changes = yield* peers
      .join(
        { relayAddress: link.address, irohRelayUrls: link.irohRelayUrls },
        {
          invitation: link.token,
          member,
          signature: signFleetProof(secret, FLEET_PROOF_PURPOSES.join, link.token).signature,
        },
      )
      .pipe(
        Effect.tapError((error) =>
          error.reason === "unreachable"
            ? Effect.void
            : secrets.remove(IDENTITY_SECRET).pipe(Effect.ignore),
        ),
      );
    const verified = changes.flatMap((change) => {
      const checked = verifyFleetChange(change);
      return checked === null ? [] : [checked];
    });
    const genesis = verified.find((change) => change.body.fleetId === null);
    const fleetId = genesis?.id as FleetId | undefined;
    const resolution = fleetId === undefined ? null : resolveFleet(fleetId, verified);
    if (fleetId === undefined || resolution === null || resolution.member(key) === undefined) {
      yield* secrets.remove(IDENTITY_SECRET).pipe(Effect.ignore);
      return yield* fail(
        "incompatible",
        "That computer answered without adding this one to its Fleet.",
      );
    }
    const membership = { secret, key, fleetId, resolution } satisfies Membership;
    yield* locked(
      Effect.gen(function* () {
        if ((yield* SubscriptionRef.get(current)) !== null) {
          return yield* fail("already_in_fleet", "This computer joined a Fleet meanwhile.");
        }
        yield* insertChanges(fleetId, resolution.changes).pipe(Effect.mapError(storageError));
        yield* SubscriptionRef.set(current, membership);
      }),
    );
    yield* wake;
    return viewOf(membership);
  });

  const remove: Fleet["Service"]["remove"] = Effect.fn("Fleet.remove")(function* (key) {
    const membership = yield* requireMembership;
    if (key === membership.key) {
      yield* leave;
      return viewOf(null);
    }
    const removed = membership.resolution.member(key);
    if (removed === undefined) {
      return yield* fail("not_a_member", "That device is not in this Fleet.");
    }
    const next = yield* mutate((latest) => author(latest, { type: "remove", key }));
    // The others hear of it as they sync, but nobody syncs with a computer no longer in the Fleet.
    if (next !== null && removed.kind === "computer") {
      runFork(peers.sync(removed, proofFor(next, FLEET_PROOF_PURPOSES.sync)).pipe(Effect.ignore));
    }
    yield* wake;
    return viewOf(next);
  });

  const computersOf = (membership: Membership) =>
    membership.resolution.state.members.flatMap(({ member }) =>
      member.kind === "computer" && member.key !== membership.key ? [member] : [],
    );

  const proofFor =
    (membership: Membership, purpose: string, extra: ReadonlyArray<VerifiedFleetChange> = []) =>
    (challenge: string) => ({
      fleetId: membership.fleetId,
      changes: [...membership.resolution.changes, ...extra].map(fleetChangeWire),
      proof: {
        key: membership.key,
        challenge,
        signature: signFleetProof(membership.secret, purpose, challenge).signature,
      },
    });

  /** Folds what a peer answered into the latest state, not the snapshot the request was sent from. */
  const absorb = (changes: ReadonlyArray<FleetChange>) =>
    locked(
      Effect.gen(function* () {
        const membership = yield* SubscriptionRef.get(current);
        if (membership === null) return 0;
        return (yield* apply(membership, changes)).added;
      }),
    );

  /** Hands the removal of this computer to the others first, or they would keep letting it in. */
  const leave: Fleet["Service"]["leave"] = Effect.gen(function* () {
    const membership = yield* requireMembership;
    const removal = signFleetChange(membership.secret, {
      fleetId: membership.fleetId,
      parents: membership.resolution.heads,
      at: DateTime.formatIso(yield* DateTime.now),
      op: { type: "remove", key: membership.key },
    });
    yield* Effect.forEach(
      computersOf(membership),
      (computer) =>
        peers
          .sync(computer, proofFor(membership, FLEET_PROOF_PURPOSES.sync, [removal]))
          .pipe(Effect.ignore),
      { concurrency: 4, discard: true },
    );
    yield* locked(dissolve().pipe(Effect.mapError(storageError)));
  }).pipe(Effect.withSpan("Fleet.leave"));

  const signIn: Fleet["Service"]["signIn"] = Effect.fn("Fleet.signIn")(function* (key, caller) {
    yield* requireFullAccess(caller);
    const membership = yield* requireMembership;
    const target = membership.resolution.member(key);
    if (target?.kind !== "computer" || key === membership.key) {
      return yield* fail("not_a_member", "That computer is not in this Fleet.");
    }
    const self = membership.resolution.member(membership.key);
    const sessions = yield* auth
      .listClientSessions(caller.sessionId)
      .pipe(Effect.orElseSucceed(() => []));
    const client = EnvironmentAuth.clientSessionLabel(
      sessions.find((session) => session.sessionId === caller.sessionId)?.client,
    );
    const issued = yield* peers.session(target, (challenge) => ({
      ...proofFor(membership, FLEET_PROOF_PURPOSES.session)(challenge),
      label: `${client} via ${self?.label ?? "Fleet"}`,
    }));
    yield* absorb(issued.changes);
    return {
      key,
      environmentId: target.environmentId,
      label: target.label,
      relayAddress: target.relayAddress,
      ...(target.irohRelayUrls === undefined ? {} : { irohRelayUrls: target.irohRelayUrls }),
      token: issued.token,
      expiresAt: DateTime.makeUnsafe(issued.expiresAt),
    };
  });

  /** Single-use and short-lived, and anyone may ask for one, so only so many are kept. */
  const challenge: Fleet["Service"]["challenge"] = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [value, expires] of challenges) if (expires <= now) challenges.delete(value);
    if (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value!);
    const value = Base64Url.encode(yield* random.randomBytes(32));
    challenges.set(value, now + CHALLENGE_TTL_MS);
    return value;
  });

  const spendChallenge = (value: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        const expires = challenges.get(value);
        challenges.delete(value);
        return expires !== undefined && expires > now;
      }),
    );

  /** Takes in what a member brought, then names the member, for a request it proved its key for. */
  const acceptMember = (request: FleetSyncRequest, purpose: string) =>
    locked(
      Effect.gen(function* () {
        const membership = yield* SubscriptionRef.get(current);
        if (membership === null || membership.fleetId !== request.fleetId) {
          return yield* fail("not_in_fleet", "This computer is not in that Fleet.");
        }
        if (
          !(yield* spendChallenge(request.proof.challenge)) ||
          !verifyFleetProof(request.proof, purpose, request.proof.challenge)
        ) {
          return yield* fail("forbidden", "The Fleet request was not signed for this computer.");
        }
        const applied = yield* apply(membership, request.changes);
        if (applied.membership === null) {
          return yield* fail("not_in_fleet", "This computer is no longer in that Fleet.");
        }
        const learned = applied.membership;
        const member = learned.resolution.member(request.proof.key);
        // A removed member may still learn of its removal, so it stops calling itself a member.
        const learning = learned.resolution.removedKeys.has(request.proof.key);
        if (member === undefined && !(learning && purpose === FLEET_PROOF_PURPOSES.sync)) {
          return yield* fail("not_a_member", "That device is not in this Fleet.");
        }
        return { membership: learned, member, added: applied.added };
      }),
    ).pipe(Effect.tap(({ added }) => (added > 0 ? wake : Effect.void)));

  const acceptJoin: Fleet["Service"]["acceptJoin"] = Effect.fn("Fleet.acceptJoin")(
    function* (request) {
      const changes = yield* locked(
        Effect.gen(function* () {
          const membership = yield* SubscriptionRef.get(current);
          if (membership === null) {
            return yield* fail("not_in_fleet", "This computer is not in a Fleet.");
          }
          if (
            !verifyFleetProof(
              { key: request.member.key, signature: request.signature },
              FLEET_PROOF_PURPOSES.join,
              request.invitation,
            )
          ) {
            return yield* fail(
              "forbidden",
              "The join request was not signed by the joining device.",
            );
          }
          if (membership.resolution.member(request.member.key) !== undefined) {
            return membership.resolution.changes.map(fleetChangeWire);
          }
          if (membership.resolution.removedKeys.has(request.member.key)) {
            return yield* fail(
              "forbidden",
              "That device was removed from this Fleet. Join again from a fresh start.",
            );
          }
          if (request.member.kind === "computer" && !isRelayAddress(request.member.relayAddress)) {
            return yield* fail(
              "incompatible",
              "A Fleet computer must be reachable through the relay.",
            );
          }
          yield* dropExpiredInvitations;
          const invitation = invitations.get(request.invitation);
          if (invitation === undefined) {
            return yield* fail(
              "invitation_invalid",
              "That invitation expired or was already used. Ask for a new one.",
            );
          }
          invitations.delete(request.invitation);
          invitation.cancel();
          const joining = request.member;
          const replaced =
            joining.kind === "computer"
              ? membership.resolution.state.members.find(
                  ({ member }) =>
                    member.kind === "computer" &&
                    member.environmentId === joining.environmentId &&
                    member.key !== joining.key,
                )
              : undefined;
          const before =
            replaced === undefined
              ? membership
              : yield* author(membership, { type: "remove", key: replaced.member.key });
          if (before === null)
            return yield* fail("not_in_fleet", "This computer is no longer in a Fleet.");
          const after = yield* author(before, { type: "add", member: request.member });
          if (after === null)
            return yield* fail("not_in_fleet", "This computer is no longer in a Fleet.");
          return after.resolution.changes.map(fleetChangeWire);
        }),
      );
      yield* wake;
      return changes;
    },
  );

  const acceptSync: Fleet["Service"]["acceptSync"] = Effect.fn("Fleet.acceptSync")(
    function* (request) {
      const { membership } = yield* acceptMember(request, FLEET_PROOF_PURPOSES.sync);
      return membership.resolution.changes.map(fleetChangeWire);
    },
  );

  const recordGrant = (sessionId: string, key: FleetMemberKey) =>
    sql`INSERT OR REPLACE INTO fleet_grants (session_id, member_key) VALUES (${sessionId}, ${key})`.pipe(
      Effect.mapError(storageError),
    );

  const acceptSession: Fleet["Service"]["acceptSession"] = Effect.fn("Fleet.acceptSession")(
    function* (request) {
      if (!ManagedLimits.allowsRemoteClients(policy)) {
        return yield* fail(
          "forbidden",
          "A managed policy allows no remote clients on this computer.",
        );
      }
      const { membership, member } = yield* acceptMember(request, FLEET_PROOF_PURPOSES.session);
      if (member === undefined)
        return yield* fail("not_a_member", "That device is not in this Fleet.");
      const label = request.label.trim() || member.label;
      const issued = yield* auth
        .issueSession({
          subject: fleetSessionSubject(member.key),
          label,
          scopes: AuthStandardClientScopes,
        })
        .pipe(Effect.mapError(storageError));
      yield* recordGrant(issued.sessionId, member.key);
      return {
        changes: membership.resolution.changes.map(fleetChangeWire),
        token: issued.token,
        expiresAt: DateTime.formatIso(issued.expiresAt),
      };
    },
  );

  const acceptLink: Fleet["Service"]["acceptLink"] = Effect.fn("Fleet.acceptLink")(
    function* (request) {
      if (peerLinks.disabled !== undefined) {
        return yield* fail("forbidden", peerLinks.disabled);
      }
      const { membership, member } = yield* acceptMember(request, FLEET_PROOF_PURPOSES.link);
      if (member?.kind !== "computer" || member.key === membership.key) {
        return yield* fail("forbidden", "Only another Fleet computer can link its agents here.");
      }
      const label = `${PeerLinks.LINK_CLIENT_NAME_PREFIX}${member.label}`;
      const issued = yield* auth
        .issueMcpClientSession({
          label,
          access: "approval-required",
          peerLink: true,
          client: { label, deviceType: "bot" },
        })
        .pipe(Effect.mapError(storageError));
      yield* recordGrant(issued.sessionId, member.key);
      const now = yield* DateTime.now;
      return {
        changes: membership.resolution.changes.map(fleetChangeWire),
        token: issued.token,
        expiresInSeconds: Math.max(
          1,
          Math.floor(Duration.toSeconds(DateTime.distance(now, issued.expiresAt))),
        ),
      };
    },
  );

  const ensureLink = Effect.fn("Fleet.ensureLink")(function* (
    membership: Membership,
    computer: FleetComputer,
  ) {
    if (peerLinks.disabled !== undefined) return;
    const ours = yield* sql<{ readonly member_key: string }>`
      SELECT member_key FROM fleet_links WHERE environment_id = ${computer.environmentId}
    `;
    const existing = yield* peerLinks.get(computer.environmentId);
    const now = yield* DateTime.now;
    const live = Option.isSome(existing) && DateTime.isGreaterThan(existing.value.expiresAt, now);
    if (live && (ours.length === 0 || ours[0]!.member_key === computer.key)) return;
    const linked = yield* peerLinks.linkThrough(
      {
        url: computer.relayAddress,
        access: "approval-required",
        expectedEnvironmentId: computer.environmentId,
        expectedLabel: computer.label,
        ...(computer.irohRelayUrls === undefined ? {} : { irohRelayUrls: computer.irohRelayUrls }),
      },
      (origin) =>
        peers.link(origin, proofFor(membership, FLEET_PROOF_PURPOSES.link)).pipe(
          Effect.tap((result) => absorb(result.changes)),
          Effect.map((result) => ({
            access_token: result.token,
            expires_in: result.expiresInSeconds,
          })),
          Effect.mapError(
            (error) => new PeerLinkError({ reason: "pairing_rejected", message: error.message }),
          ),
        ),
    );
    if (!linked.alreadyLinked) {
      yield* sql`
        INSERT OR REPLACE INTO fleet_links (environment_id, member_key)
        VALUES (${computer.environmentId}, ${computer.key})
      `;
    }
  });

  /** One round: restate this computer if it changed, trade changes with every other computer, link to each. */
  const reconcile = Effect.gen(function* () {
    let membership = yield* SubscriptionRef.get(current);
    if (membership === null) return true;
    const recorded = membership.resolution.member(membership.key);
    const restated = yield* selfComputer(membership.key).pipe(Effect.option);
    if (
      recorded !== undefined &&
      Option.isSome(restated) &&
      !sameRecord(recorded, restated.value)
    ) {
      membership = yield* mutate((latest) =>
        author(latest, { type: "update", member: restated.value }),
      );
      if (membership === null) return true;
    }
    const round = membership;
    const outcomes = yield* Effect.forEach(
      computersOf(round),
      (computer) =>
        peers.sync(computer, proofFor(round, FLEET_PROOF_PURPOSES.sync)).pipe(
          Effect.flatMap(absorb),
          Effect.flatMap(() => ensureLink(round, computer)),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      { concurrency: 4 },
    );
    return outcomes.every(Boolean);
  }).pipe(Effect.withSpan("Fleet.reconcile"));

  const start: Fleet["Service"]["start"] = Effect.forever(
    Effect.gen(function* () {
      const settled = yield* reconcile.pipe(Effect.orElseSucceed(() => false));
      yield* Queue.take(wakeups).pipe(
        Effect.timeoutOrElse({
          duration: settled ? SYNC_INTERVAL : RETRY_INTERVAL,
          orElse: () => Effect.void,
        }),
      );
    }),
  ).pipe(Effect.forkScoped, Effect.asVoid);

  return Fleet.of({
    view: SubscriptionRef.get(current).pipe(Effect.map(viewOf)),
    changes: SubscriptionRef.changes(current).pipe(Stream.map(viewOf)),
    invite,
    cancelInvitation,
    join,
    remove,
    leave,
    signIn,
    challenge,
    acceptJoin,
    acceptSync,
    acceptSession,
    acceptLink,
    start,
  });
});

export const layer = Layer.effect(Fleet, make);
