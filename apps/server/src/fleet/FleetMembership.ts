import { canonicalJsonDigest } from "@supaterm/contracts/canonicalDigest";
import type { ExecutionEnvironmentPlatformOs } from "@supaterm/contracts/environment";
import {
  FLEET_MAX_RECORDS,
  FleetError,
  FleetId,
  FleetPairingId,
  isFleetError,
  type FleetComputerSubject,
  type FleetEnrollmentId,
  type FleetExchangeRequest,
  type FleetExchangeResponse,
  type FleetItem,
  type FleetItemBody,
  type FleetItemId,
  type FleetMember,
  type FleetProfileBody,
  type FleetSelfStatus,
  type FleetSnapshot,
  type FleetSubject,
} from "@supaterm/contracts/fleet";
import { managedCapabilityDenial } from "@supaterm/contracts/managedPolicy";
import { fleetIdsSize, fleetPage } from "@supaterm/shared/fleet/exchange";
import {
  decideFleet,
  fleetSupportChain,
  type FleetEnrollment,
} from "@supaterm/shared/fleet/membership";
import {
  admitFleetItemsInTurns,
  fleetComputerSubject,
  fleetDigest,
  fleetItemId,
  openStoredFleetItem,
  sealFleetBody,
  type FleetProfileFact,
  type SignedFleetFact,
} from "@supaterm/shared/fleet/records";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as FleetAccessDenials from "../persistence/FleetAccessDenials.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as FleetIdentity from "./FleetIdentity.ts";
import * as FleetStore from "./FleetStore.ts";

/** One fleet as this computer knows it, decided once per change and then only read. */
export interface FleetView {
  readonly fleetId: FleetId;
  readonly self: FleetEnrollmentId;
  readonly selfStatus: FleetSelfStatus;
  readonly store: string;
  readonly digest: string;
  readonly records: ReadonlyMap<FleetItemId, SignedFleetFact>;
  readonly profiles: ReadonlyMap<FleetEnrollmentId, FleetProfileFact>;
  readonly enrollments: ReadonlyMap<FleetEnrollmentId, FleetEnrollment>;
  /** Records and profiles in stored order, which cursors count by. */
  readonly items: ReadonlyMap<FleetItemId, FleetStore.StoredFleetItem>;
}

export interface FleetChange {
  readonly view: FleetView | null;
  /** New items, and the member they came from, which has them already. */
  readonly added: ReadonlyArray<FleetItemId>;
  readonly source?: FleetEnrollmentId | undefined;
}

export type FleetProfileFields = Pick<FleetProfileBody, "label" | "addresses"> & {
  readonly os?: ExecutionEnvironmentPlatformOs;
  readonly irohRelayUrls?: NonNullable<FleetProfileBody["irohRelayUrls"]>;
};

/**
 * This computer's place in its fleet. It is the only writer of fleet records here, and it ends
 * the sessions of members that lose access before anything else learns of the change.
 */
export class FleetMembership extends Context.Service<
  FleetMembership,
  {
    /** Why an administrator keeps this computer out of fleets. */
    readonly disabled: string | undefined;
    readonly view: Effect.Effect<FleetView | null>;
    readonly snapshot: Effect.Effect<FleetSnapshot, FleetError>;
    /** The current snapshot, then each later one, with no gap between. */
    readonly snapshots: Stream.Stream<FleetSnapshot, FleetError>;
    readonly changes: Stream.Stream<FleetChange>;
    readonly create: (profile: FleetProfileFields) => Effect.Effect<void, FleetError>;
    /** The subject this computer joins `fleetId` as. The same pairing always gives the same one. */
    readonly prepareJoin: (
      pairingId: FleetPairingId,
    ) => Effect.Effect<
      { readonly subject: FleetComputerSubject; readonly signer: FleetIdentity.FleetSigner },
      FleetError
    >;
    /** Takes up membership once `items` prove this computer active in `fleetId`. */
    readonly completeJoin: (
      fleetId: FleetId,
      subject: FleetComputerSubject,
      items: ReadonlyArray<FleetItem>,
    ) => Effect.Effect<void, FleetError>;
    /**
     * Approves `subject` and stores its profile, inside `whileUnchanged`. Approving the same
     * enrollment again changes nothing.
     */
    readonly approve: (
      subject: FleetSubject,
      profile: FleetItem,
      redeem: Effect.Effect<void, FleetError>,
    ) => Effect.Effect<void, FleetError>;
    readonly remove: (enrollmentId: FleetEnrollmentId) => Effect.Effect<void, FleetError>;
    readonly leave: Effect.Effect<FleetView, FleetError>;
    /** Drops membership without telling the fleet, for a computer that cannot sign any more. */
    readonly forget: Effect.Effect<void, FleetError>;
    readonly updateProfile: (fields: FleetProfileFields) => Effect.Effect<void, FleetError>;
    readonly apply: (
      items: ReadonlyArray<FleetItem>,
      options?: {
        readonly source?: FleetEnrollmentId | undefined;
        /** False for a caller that has proven nothing yet. */
        readonly keepWaiting?: boolean;
      },
    ) => Effect.Effect<void, FleetError>;
    /**
     * Takes a page and answers with what the sender lacks. Anyone may hand in records, which prove
     * themselves. A `member` that lost its standing is told only why.
     */
    readonly exchange: (
      request: FleetExchangeRequest,
      member?: FleetEnrollmentId,
    ) => Effect.Effect<FleetExchangeResponse, FleetError>;
    /** The records that prove `enrollmentId`, as one page. */
    readonly evidence: (
      view: FleetView,
      enrollmentId: FleetEnrollmentId,
    ) => ReadonlyArray<FleetItem>;
    readonly allow: (enrollmentId: FleetEnrollmentId) => Effect.Effect<void, FleetError>;
    /** Runs `effect` while membership cannot change under it. */
    readonly whileUnchanged: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** A fleet this computer left, to deliver its departure from. */
    readonly left: (
      membership: FleetStore.StoredMembership,
    ) => Effect.Effect<FleetView, FleetError>;
    readonly signer: Effect.Effect<FleetIdentity.FleetSigner, FleetError>;
  }
>()("supaterm/fleet/FleetMembership") {}

const error = (reason: FleetError["reason"], message: string) =>
  new FleetError({ reason, message });

const failStorage = (cause: unknown) =>
  Effect.logWarning("Fleet membership could not be read or saved", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        error(
          "storage",
          "This computer's fleet membership could not be read or saved. The server log has details.",
        ),
      ),
    ),
  );

const toFleetError = (cause: unknown) =>
  isFleetError(cause) ? Effect.fail(cause) : failStorage(cause);

const SELF_REFUSALS: Record<Exclude<FleetSelfStatus, "active">, FleetError> = {
  suspended: error(
    "suspended",
    "Conflicting removals put this computer's membership on hold. It comes back by itself if they are settled.",
  ),
  unapproved: error(
    "unapproved",
    "Nothing in the fleet approves this computer any more. Leave the fleet, then join it again.",
  ),
  removed: error("removed", "This computer was removed from its fleet."),
  departed: error("removed", "This computer left its fleet."),
  "identity-lost": error(
    "identity-lost",
    "This computer lost the key it joined its fleet with. Forget the fleet here, then join it again.",
  ),
};

const NOT_IN_FLEET = error("not-in-fleet", "This computer is not in a fleet.");

/** Lets sockets and timers run between signature checks. */
const yieldToHost = Effect.callback<void>((resume) => {
  const handle = setImmediate(() => resume(Effect.void));
  return Effect.sync(() => clearImmediate(handle));
});

const make = Effect.gen(function* () {
  const store = yield* FleetStore.FleetStore;
  const identity = yield* FleetIdentity.FleetIdentity;
  const sessions = yield* SessionStore.SessionStore;
  const denials = yield* FleetAccessDenials.FleetAccessDenials;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* Semaphore.make(1);
  const current = yield* Ref.make<FleetView | null>(null);
  const changes = yield* PubSub.sliding<FleetChange>(64);

  const disabled =
    managedCapabilityDenial(managedPolicy.summary, "linkedEnvironments") ??
    (ManagedLimits.allowsRemoteClients(managedPolicy)
      ? undefined
      : ManagedLimits.refuseRemoteClients(managedPolicy, "so this computer cannot be in a fleet")
          .message);
  const requireAllowed =
    disabled === undefined ? Effect.void : Effect.fail(error("disabled", disabled));

  const load = Effect.fn("FleetMembership.load")(function* (
    membership: FleetStore.StoredMembership,
    previous: FleetView | null,
  ) {
    const records = new Map<FleetItemId, SignedFleetFact>();
    const profiles = new Map<FleetEnrollmentId, FleetProfileFact>();
    const items = new Map<FleetItemId, FleetStore.StoredFleetItem>();
    for (const item of yield* store.items(membership.fleetId)) {
      const known = previous?.records.get(item.id);
      const opened = known ?? openStoredFleetItem({ body: item.body, signature: item.signature });
      if (opened === undefined) continue;
      items.set(item.id, item);
      if (opened.body.type === "profile") {
        const profile = { ...opened, body: opened.body };
        profiles.set(opened.body.enrollmentId, profile);
      } else records.set(opened.id, { ...opened, body: opened.body });
    }
    const enrollments = decideFleet(membership.fleetId, records.values());
    const own = enrollments.get(membership.enrollmentId);
    const signer = yield* identity.existing;
    return {
      fleetId: membership.fleetId,
      self: membership.enrollmentId,
      selfStatus:
        own === undefined || Option.getOrUndefined(signer)?.publicKey !== own.subject.publicKey
          ? "identity-lost"
          : own.status,
      store: membership.store,
      digest: fleetDigest(items.keys()),
      records,
      profiles,
      enrollments,
      items,
    } satisfies FleetView;
  });

  /** Reads what is stored, ends sessions that lost their standing, then tells everyone. */
  const refreshStored = Effect.fn("FleetMembership.refresh")(function* (
    source?: FleetEnrollmentId,
  ) {
    const previous = yield* Ref.get(current);
    const membership = yield* store.current;
    const view = membership === null ? null : yield* load(membership, previous);
    yield* Ref.set(current, view);
    yield* sessions.revokeFleet((enrollmentId) => !isWelcome(view, enrollmentId));
    const added =
      view === null ? [] : [...view.items.keys()].filter((id) => previous?.items.has(id) !== true);
    yield* PubSub.publish(changes, { view, added, source });
  });
  const refresh = (source?: FleetEnrollmentId) =>
    refreshStored(source).pipe(Effect.catch(toFleetError));

  const isWelcome = (view: FleetView | null, enrollmentId: FleetEnrollmentId) =>
    disabled === undefined &&
    view?.selfStatus === "active" &&
    view.enrollments.get(enrollmentId)?.status === "active";

  const requireView = Ref.get(current).pipe(
    Effect.filterOrFail(
      (view) => view !== null,
      () => NOT_IN_FLEET,
    ),
  );

  const requireSigner = Effect.gen(function* () {
    const signer = yield* identity.existing.pipe(Effect.catch(toFleetError));
    return yield* Effect.fromOption(signer, () => SELF_REFUSALS["identity-lost"]);
  });

  /** What this computer needs to sign a record: its key and the approval it acts under. */
  const requireAuthority = Effect.gen(function* () {
    yield* requireAllowed;
    const view = yield* requireView;
    if (view.selfStatus !== "active") return yield* SELF_REFUSALS[view.selfStatus];
    const support = view.enrollments.get(view.self)?.support;
    if (support === undefined) return yield* SELF_REFUSALS.unapproved;
    return { view, support, signer: yield* requireSigner };
  });

  const signItem = (signer: FleetIdentity.FleetSigner, body: FleetItemBody): FleetItem => {
    const { text, bytes } = sealFleetBody(body);
    return { body: text, signature: signer.sign(bytes) };
  };

  const admit = Effect.fn("FleetMembership.admit")(function* (
    fleetId: FleetId,
    held: FleetView | null,
    items: ReadonlyArray<FleetItem>,
    keepWaiting: boolean,
  ) {
    const fresh = items.filter((item) => held?.items.has(fleetItemId(item)) !== true);
    if (fresh.length === 0) return false;
    const waiting = held === null ? [] : yield* store.waiting(fleetId);
    const admission = yield* admitFleetItemsInTurns(
      fleetId,
      held?.records ?? new Map(),
      [...waiting, ...fresh],
      yieldToHost,
    );
    const profiles = new Map<FleetEnrollmentId, FleetProfileFact>();
    for (const profile of admission.profiles) {
      const { enrollmentId, revision } = profile.body;
      const known = profiles.get(enrollmentId) ?? held?.profiles.get(enrollmentId);
      if (
        known === undefined ||
        revision > known.body.revision ||
        (revision === known.body.revision && profile.id > known.id)
      ) {
        profiles.set(enrollmentId, profile);
      }
    }
    if (admission.rejected > 0) {
      yield* Effect.logWarning("Refused fleet items that do not check out", {
        rejected: admission.rejected,
      });
    }
    yield* store.transaction(
      store
        .add(fleetId, { records: admission.records, profiles: [...profiles.values()] })
        .pipe(
          Effect.andThen(
            keepWaiting ? store.replaceWaiting(fleetId, admission.waiting) : Effect.void,
          ),
        ),
    );
    return admission.records.length > 0 || profiles.size > 0;
  }, Effect.catch(toFleetError));

  // Revoking the caller closes its socket. Finish the commit, session cleanup and publication
  // together even if the request has already gone away.
  const applyLocked = Effect.fnUntraced(function* (
    items: ReadonlyArray<FleetItem>,
    options: {
      readonly source?: FleetEnrollmentId | undefined;
      readonly keepWaiting?: boolean;
      readonly redeem?: Effect.Effect<void, FleetError>;
    } = {},
  ) {
    const view = yield* requireView;
    const save = admit(view.fleetId, view, items, options.keepWaiting !== false);
    const changed = yield* options.redeem === undefined
      ? save
      : store
          .transaction(options.redeem.pipe(Effect.andThen(save)))
          .pipe(Effect.catch(toFleetError));
    if (changed) yield* refresh(options.source);
  }, Effect.uninterruptible);

  const memberOf = (
    view: FleetView,
    denied: ReadonlySet<FleetEnrollmentId>,
    [enrollmentId, { subject, status, joinedAt }]: readonly [FleetEnrollmentId, FleetEnrollment],
  ): FleetMember => {
    const profile = view.profiles.get(enrollmentId)?.body;
    return {
      enrollmentId,
      kind: subject.kind,
      status,
      label: profile?.label ?? (subject.kind === "computer" ? subject.environmentId : "App"),
      ...(profile?.os === undefined ? {} : { os: profile.os }),
      ...(subject.kind === "computer" ? { environmentId: subject.environmentId } : {}),
      joinedAt,
      ...(denied.has(enrollmentId) ? { deniedHere: true as const } : {}),
    };
  };

  const snapshotOf = Effect.fn("FleetMembership.snapshotOf")(function* (view: FleetView | null) {
    const denied = yield* denials.list.pipe(Effect.catch(toFleetError));
    return {
      fleet:
        view === null
          ? null
          : {
              fleetId: view.fleetId,
              self: view.self,
              selfStatus: view.selfStatus,
              digest: view.digest,
              members: [...view.enrollments]
                .map((entry) => memberOf(view, denied, entry))
                .sort((left, right) => left.joinedAt - right.joinedAt),
            },
      ...(disabled === undefined ? {} : { disabled }),
    } satisfies FleetSnapshot;
  });

  const startFleet = Effect.fnUntraced(function* (
    fleetId: FleetId,
    subject: FleetComputerSubject,
    items: ReadonlyArray<FleetItem>,
  ) {
    const admission = yield* admitFleetItemsInTurns(fleetId, new Map(), items, yieldToHost);
    const status = decideFleet(fleetId, admission.records).get(subject.enrollmentId)?.status;
    if (status !== "active") {
      return yield* error(
        "missing-evidence",
        "The other computer did not send proof that it approved this one. Try the invitation again.",
      );
    }
    yield* store
      .transaction(
        store
          .add(fleetId, admission)
          .pipe(Effect.andThen(store.join({ fleetId, enrollmentId: subject.enrollmentId }))),
      )
      .pipe(Effect.catch(toFleetError));
    yield* refresh();
  }, Effect.uninterruptible);

  const requireNoFleet = Ref.get(current).pipe(
    Effect.flatMap((view) =>
      view === null
        ? Effect.void
        : Effect.fail(
            error("already-in-fleet", "This computer is already in a fleet. Leave that one first."),
          ),
    ),
  );

  const prepareJoin: FleetMembership["Service"]["prepareJoin"] = Effect.fn(
    "FleetMembership.prepareJoin",
  )(function* (pairingId) {
    yield* requireAllowed;
    const signer = yield* identity.getOrCreate.pipe(Effect.catch(toFleetError));
    return {
      signer,
      subject: fleetComputerSubject({
        publicKey: signer.publicKey,
        pairingId,
        environmentId: yield* environment.getEnvironmentId,
      }),
    };
  });

  const profileItem = (
    signer: FleetIdentity.FleetSigner,
    fleetId: FleetId,
    enrollmentId: FleetEnrollmentId,
    revision: number,
    fields: FleetProfileFields,
  ) =>
    signItem(signer, { version: 1, type: "profile", fleetId, enrollmentId, revision, ...fields });

  const create: FleetMembership["Service"]["create"] = Effect.fn("FleetMembership.create")(
    function* (fields) {
      yield* requireNoFleet;
      const pairingId = yield* random.randomBytes(16).pipe(Effect.orDie);
      const { subject, signer } = yield* prepareJoin(
        FleetPairingId.make(Base64Url.encode(pairingId)),
      );
      const issuedAt = (yield* DateTime.now).epochMilliseconds;
      const creation = signItem(signer, { version: 1, type: "creation", subject, issuedAt });
      const fleetId = FleetId.make(fleetItemId(creation));
      yield* startFleet(fleetId, subject, [
        creation,
        profileItem(signer, fleetId, subject.enrollmentId, issuedAt, fields),
      ]);
    },
    lock.withPermits(1),
  );

  const completeJoin: FleetMembership["Service"]["completeJoin"] = Effect.fn(
    "FleetMembership.completeJoin",
  )(function* (fleetId, subject, items) {
    yield* requireNoFleet;
    yield* startFleet(fleetId, subject, items);
  }, lock.withPermits(1));

  const approve: FleetMembership["Service"]["approve"] = Effect.fn("FleetMembership.approve")(
    function* (subject, profile, redeem) {
      const { view, support, signer } = yield* requireAuthority;
      const known = view.enrollments.get(subject.enrollmentId);
      if (known?.status === "active") return yield* applyLocked([profile], { redeem });
      if (known?.status === "removed" || known?.status === "departed") {
        return yield* error("removed", "That pairing was already ended. Ask for a new invitation.");
      }
      if (view.records.size >= FLEET_MAX_RECORDS) {
        return yield* error(
          "full",
          "This fleet has reached its limit of membership changes. Create a new fleet to keep adding devices.",
        );
      }
      const issuedAt = (yield* DateTime.now).epochMilliseconds;
      const act = {
        version: 1 as const,
        fleetId: view.fleetId,
        issuer: view.self,
        support,
        issuedAt,
      };
      yield* applyLocked(
        [
          signItem(signer, { ...act, type: "approval", subject }),
          profile,
          // A new pairing replaces the same installation, including the sessions it opened.
          ...replacedBy(view, subject).map((enrollmentId) =>
            signItem(signer, removalBody(view, act, enrollmentId)),
          ),
        ],
        { redeem },
      );
    },
  );

  const replacedBy = (view: FleetView, subject: FleetSubject) =>
    [...view.enrollments].flatMap(([enrollmentId, member]) => {
      const previous = member.subject;
      const sameDevice =
        subject.kind === "app"
          ? previous.kind === "app" && previous.publicKey === subject.publicKey
          : previous.kind === "computer" && previous.environmentId === subject.environmentId;
      return sameDevice &&
        enrollmentId !== subject.enrollmentId &&
        enrollmentId !== view.self &&
        member.status !== "removed" &&
        member.status !== "departed"
        ? [enrollmentId]
        : [];
    });

  const removalBody = (
    view: FleetView,
    act: {
      readonly version: 1;
      readonly fleetId: FleetId;
      readonly issuer: FleetEnrollmentId;
      readonly support: FleetItemId;
      readonly issuedAt: number;
    },
    enrollmentId: FleetEnrollmentId,
  ) => ({
    ...act,
    type: "removal" as const,
    enrollmentId,
    known: [...view.records.values()].flatMap(({ id, body }) =>
      body.type === "approval" && body.issuer === enrollmentId ? [id] : [],
    ),
  });

  const remove: FleetMembership["Service"]["remove"] = Effect.fn("FleetMembership.remove")(
    function* (enrollmentId) {
      const { view, support, signer } = yield* requireAuthority;
      const member = view.enrollments.get(enrollmentId);
      if (member === undefined) {
        return yield* error("unknown-member", "That device is not in this fleet.");
      }
      if (enrollmentId === view.self) {
        return yield* error("unknown-member", "To take this computer out, leave the fleet here.");
      }
      if (member.status === "removed" || member.status === "departed") return;
      const issuedAt = (yield* DateTime.now).epochMilliseconds;
      const act = {
        version: 1 as const,
        fleetId: view.fleetId,
        issuer: view.self,
        support,
        issuedAt,
      };
      yield* applyLocked([signItem(signer, removalBody(view, act, enrollmentId))]);
    },
    lock.withPermits(1),
  );

  /** A departure is valid whatever became of the approval, so it rests on any the key was given. */
  const ownApproval = (view: FleetView) =>
    view.enrollments.get(view.self)?.support ??
    [...view.records.values()].find(
      ({ body }) => body.type !== "removal" && body.subject.enrollmentId === view.self,
    )?.id;

  const leave: FleetMembership["Service"]["leave"] = Effect.gen(function* () {
    const view = yield* requireView;
    const support = ownApproval(view);
    if (view.selfStatus === "identity-lost" || support === undefined) {
      return yield* SELF_REFUSALS["identity-lost"];
    }
    const signer = yield* requireSigner;
    const issuedAt = (yield* DateTime.now).epochMilliseconds;
    const departure = signItem(
      signer,
      removalBody(
        view,
        { version: 1, fleetId: view.fleetId, issuer: view.self, support, issuedAt },
        view.self,
      ),
    );
    yield* store
      .transaction(
        admit(view.fleetId, view, [departure], false).pipe(
          Effect.andThen(store.leave(view.fleetId, true)),
        ),
      )
      .pipe(Effect.catch(toFleetError));
    const after = yield* left({
      fleetId: view.fleetId,
      enrollmentId: view.self,
      store: view.store,
    });
    yield* refresh();
    return after;
  }).pipe(Effect.uninterruptible, lock.withPermits(1), Effect.withSpan("FleetMembership.leave"));

  const left: FleetMembership["Service"]["left"] = (membership) =>
    load(membership, null).pipe(Effect.catch(toFleetError));

  const forget = Effect.gen(function* () {
    const view = yield* requireView;
    yield* store.leave(view.fleetId, false).pipe(Effect.catch(toFleetError));
    yield* refresh();
  }).pipe(Effect.uninterruptible, lock.withPermits(1), Effect.withSpan("FleetMembership.forget"));

  const updateProfile: FleetMembership["Service"]["updateProfile"] = Effect.fn(
    "FleetMembership.updateProfile",
  )(function* (fields) {
    const view = yield* Ref.get(current);
    if (view === null || view.selfStatus !== "active") return;
    const known = view.profiles.get(view.self)?.body;
    if (known !== undefined) {
      const {
        version: _v,
        type: _t,
        fleetId: _f,
        enrollmentId: _e,
        revision: _r,
        ...saved
      } = known;
      if (canonicalJsonDigest(saved) === canonicalJsonDigest(fields)) return;
    }
    const revision = Math.max((yield* DateTime.now).epochMilliseconds, (known?.revision ?? 0) + 1);
    const signer = yield* requireSigner;
    yield* applyLocked([profileItem(signer, view.fleetId, view.self, revision, fields)]);
  }, lock.withPermits(1));

  /** The removals of `enrollmentId` with what they rest on, so it can see for itself that it is out. */
  const verdictOn = (view: FleetView, enrollmentId: FleetEnrollmentId) =>
    [...view.records.values()].flatMap(({ id, body }) =>
      body.type === "removal" && body.enrollmentId === enrollmentId
        ? fleetSupportChain(view.records, id).flatMap((fact) => view.items.get(fact.id) ?? [])
        : [],
    );

  const exchange: FleetMembership["Service"]["exchange"] = Effect.fn("FleetMembership.exchange")(
    function* (request, member) {
      const before = yield* requireView;
      if (before.fleetId !== request.fleetId) {
        return yield* error("other-fleet", "This computer is in another fleet.");
      }
      if (request.items.length > 0) {
        yield* applyLocked(request.items, {
          source: member,
          keepWaiting: member === undefined || before.enrollments.has(member),
        });
      }
      const view = yield* requireView;
      const waiting = new Set(
        request.offer.length === 0
          ? []
          : (yield* store.waiting(view.fleetId).pipe(Effect.catch(toFleetError))).map(fleetItemId),
      );
      const want = request.offer.filter((id) => !view.items.has(id) && !waiting.has(id));
      const from = request.cursor?.store === view.store ? request.cursor.sequence : 0;
      const status = member === undefined ? "active" : view.enrollments.get(member)?.status;
      const welcome = status === "active" || status === "suspended";
      const rest =
        view.digest === request.digest
          ? []
          : welcome
            ? [...view.items.values()].filter((item) => item.sequence > from)
            : member === undefined
              ? []
              : verdictOn(view, member);
      const page = fleetPage(rest, fleetIdsSize(want));
      return {
        digest: view.digest,
        cursor: {
          store: view.store,
          sequence: welcome ? (page.at(-1)?.sequence ?? from) : from,
        },
        more: welcome && page.length < rest.length,
        items: page.map(({ body, signature }) => ({ body, signature })),
        want,
      };
    },
    lock.withPermits(1),
  );

  const evidence: FleetMembership["Service"]["evidence"] = (view, enrollmentId) => {
    const support = view.enrollments.get(enrollmentId)?.support;
    return support === undefined
      ? []
      : fleetPage(fleetSupportChain(view.records, support).map(({ item }) => item));
  };

  // Before anything can sign in: a removal stored just before a crash still ends its sessions.
  yield* refresh().pipe(
    Effect.catch((cause) =>
      sessions
        .revokeFleet(() => true)
        .pipe(
          Effect.andThen(Effect.logError("Fleet membership could not be loaded", { cause })),
          Effect.orDie,
        ),
    ),
  );

  return FleetMembership.of({
    disabled,
    view: Ref.get(current),
    snapshot: Ref.get(current).pipe(Effect.flatMap(snapshotOf)),
    snapshots: Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(Ref.get(current)),
          Stream.fromSubscription(subscription).pipe(Stream.map(({ view }) => view)),
        ).pipe(Stream.mapEffect(snapshotOf));
      }),
    ),
    changes: Stream.fromPubSub(changes),
    create,
    prepareJoin,
    completeJoin,
    approve,
    remove,
    leave,
    forget,
    updateProfile,
    apply: Effect.fn("FleetMembership.apply")(applyLocked, lock.withPermits(1)),
    exchange,
    evidence,
    allow: Effect.fn("FleetMembership.allow")(function* (enrollmentId) {
      yield* denials.allow(enrollmentId).pipe(Effect.catch(toFleetError));
      yield* PubSub.publish(changes, { view: yield* Ref.get(current), added: [] });
    }),
    whileUnchanged: lock.withPermits(1),
    left,
    signer: requireSigner,
  });
});

export const layer = Layer.effect(FleetMembership, make).pipe(
  Layer.provide(FleetStore.layer),
  Layer.provide(FleetIdentity.layer),
);

/** The environment ID of an active computer, or undefined for anything else. */
export const activeComputers = (view: FleetView) =>
  [...view.enrollments].flatMap(([enrollmentId, { subject, status }]) =>
    status === "active" && subject.kind === "computer" && enrollmentId !== view.self
      ? [{ enrollmentId, subject, profile: view.profiles.get(enrollmentId)?.body }]
      : [],
  );
