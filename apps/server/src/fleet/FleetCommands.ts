import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import {
  FleetError,
  isFleetError,
  type FleetEnrollmentId,
  type FleetInvitation,
  type FleetInvitationPreview,
  type FleetInviteInput,
  type FleetLeaveResult,
  type FleetSnapshot,
} from "@supaterm/contracts/fleet";
import { irohJoinFailureOf } from "@supaterm/shared/iroh/helperClient";
import { pairingBootstrapRelays, parsePairingWords } from "@supaterm/shared/iroh/protocol";
import { fleetInvitationPairingId, sealFleetBody } from "@supaterm/shared/fleet/records";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type * as Stream from "effect/Stream";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as PairingWords from "../relay/PairingWords.ts";
import * as FleetMembership from "./FleetMembership.ts";
import * as FleetSync from "./FleetSync.ts";
import * as FleetTransport from "./FleetTransport.ts";
import { fleetInvitationSubject } from "./invitationSubject.ts";

const WORDS_TIMEOUT = Duration.seconds(30);
const WORDS_KEPT = Duration.minutes(5);
/** Joining is done once the approval is stored, so a slow rest of the history can follow. */
const FIRST_SYNC_TIMEOUT = Duration.seconds(20);
const DEPARTURE_TIMEOUT = Duration.seconds(10);

/**
 * What a person can do with this computer's fleet, from Settings or the CLI. Agents get no tool
 * for any of it.
 */
export class FleetCommands extends Context.Service<
  FleetCommands,
  {
    readonly show: Effect.Effect<FleetSnapshot, FleetError>;
    readonly snapshots: Stream.Stream<FleetSnapshot, FleetError>;
    /** One page of records both ways, for an app that carries them between computers. */
    readonly exchange: FleetMembership.FleetMembership["Service"]["exchange"];
    readonly create: Effect.Effect<FleetSnapshot, FleetError>;
    readonly invite: (
      input: FleetInviteInput,
      callerSessionId: AuthSessionId,
    ) => Effect.Effect<FleetInvitation, FleetError>;
    readonly preview: (invitation: string) => Effect.Effect<FleetInvitationPreview, FleetError>;
    readonly join: (invitation: string) => Effect.Effect<FleetSnapshot, FleetError>;
    readonly leave: Effect.Effect<FleetLeaveResult, FleetError>;
    readonly forget: Effect.Effect<FleetSnapshot, FleetError>;
    readonly remove: (enrollmentId: FleetEnrollmentId) => Effect.Effect<FleetSnapshot, FleetError>;
    readonly allow: (enrollmentId: FleetEnrollmentId) => Effect.Effect<FleetSnapshot, FleetError>;
  }
>()("supaterm/fleet/FleetCommands") {}

const error = (reason: FleetError["reason"], message: string) =>
  new FleetError({ reason, message });

const INVITER = "The computer that made the invitation";

const WORDS_FAILURES = {
  "invalid-words": "Those are not pairing words. Check each word and try again.",
  "not-found": "No computer is waiting for these words. Check them, or get new ones.",
  used: "These words were already used. Get new ones on the other computer.",
  closed: "These words are no longer open. Get new ones on the other computer.",
  mismatch: "The words did not match. Get new ones on the other computer.",
  unreachable: "Could not reach the other computer. Check that both are online, then try again.",
  cancelled: "Joining with these words was cancelled.",
  unavailable: "This computer cannot use pairing words. Use an invitation link instead.",
} as const satisfies Record<ReturnType<typeof irohJoinFailureOf>, string>;

const make = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  const membership = yield* FleetMembership.FleetMembership;
  const sync = yield* FleetSync.FleetSync;
  const transport = yield* FleetTransport.FleetTransport;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const words = yield* PairingWords.PairingWords;
  const helper = yield* IrohHelper.IrohHelper;

  const wordsFailure = (cause: unknown) => {
    const reason = irohJoinFailureOf(cause);
    return error(
      reason === "unreachable" ? "unreachable" : "invitation-invalid",
      WORDS_FAILURES[reason],
    );
  };

  // Words open once, and a person looks at an invitation before accepting it.
  let openedWords:
    | { readonly words: string; readonly link: string; readonly until: number }
    | undefined;

  const invitationLink = Effect.fn("FleetCommands.invitationLink")(function* (invitation: string) {
    const pairing = parsePairingWords(invitation);
    if (pairing === null) return invitation;
    const now = yield* Clock.currentTimeMillis;
    if (openedWords?.words === pairing.words && now < openedWords.until) return openedWords.link;
    const client = yield* helper.client.pipe(
      Effect.mapError(() => error("unreachable", WORDS_FAILURES.unavailable)),
    );
    const link = yield* Effect.tryPromise({
      try: async (signal) => {
        await client.start(pairingBootstrapRelays(pairing.lookupUrl));
        const joining = client.join(pairing);
        signal.addEventListener("abort", joining.cancel);
        return await joining.payload;
      },
      catch: wordsFailure,
    }).pipe(
      Effect.timeoutOrElse({
        duration: WORDS_TIMEOUT,
        orElse: () => Effect.fail(error("unreachable", WORDS_FAILURES.unreachable)),
      }),
    );
    openedWords = { words: pairing.words, link, until: now + Duration.toMillis(WORDS_KEPT) };
    return link;
  });

  /** The computer behind an invitation, without spending it. */
  const openInvitation = Effect.fn("FleetCommands.openInvitation")(function* (invitation: string) {
    const link = yield* invitationLink(invitation.trim());
    const target = yield* Effect.try({
      try: () => resolveRemotePairingTarget({ pairingUrl: link }),
      catch: () =>
        error(
          "invitation-invalid",
          "That is not a fleet invitation. Paste the whole link, or the four words.",
        ),
    });
    if (target.fleet?.kind !== "computer") {
      return yield* error(
        "invitation-other-kind",
        target.fleet === undefined
          ? "That link pairs with one computer. Ask for an invitation that adds a computer to a fleet."
          : "That invitation pairs an app. Ask for one that adds a computer.",
      );
    }
    const host = yield* transport.reach({
      addresses: [target.httpBaseUrl, ...(target.routes ?? [])],
      irohRelayUrls: target.irohRelayUrls,
      expected: target.environmentId,
      name: INVITER,
    });
    return { host, fleetId: target.fleet.fleetId, credential: target.credential };
  });

  const joinFrom = Effect.fn("FleetCommands.joinFrom")(function* (invitation: string) {
    const { host, fleetId, credential } = yield* openInvitation(invitation);
    const { subject, signer } = yield* membership.prepareJoin(
      fleetInvitationPairingId(fleetId, credential),
    );
    const proof = yield* transport.prove({
      host,
      purpose: "join",
      fleetId,
      enrollmentId: subject.enrollmentId,
      signer,
    });
    const { text, bytes } = sealFleetBody({
      version: 1,
      type: "profile",
      fleetId,
      enrollmentId: subject.enrollmentId,
      revision: (yield* DateTime.now).epochMilliseconds,
      ...(yield* sync.profile),
    });
    const profile = { body: text, signature: signer.sign(bytes) };
    const { exchange } = yield* FleetTransport.askFleetHost(
      INVITER,
      host.client.fleet.enroll({ payload: { credential, subject, proof, profile } }),
    );
    yield* membership.completeJoin(fleetId, subject, [...exchange.items, profile]);
    return host;
  }, Effect.scoped);

  const join: FleetCommands["Service"]["join"] = Effect.fn("FleetCommands.join")(
    function* (invitation) {
      const current = yield* membership.view;
      if (current !== null) {
        return yield* error(
          "already-in-fleet",
          "This computer is already in a fleet. Leave that one first.",
        );
      }
      const inviter = yield* joinFrom(invitation);
      const view = yield* membership.view;
      const peer = [...(view?.enrollments.values() ?? [])].find(
        ({ subject, status }) =>
          status === "active" &&
          subject.kind === "computer" &&
          subject.environmentId === inviter.environmentId,
      );
      if (peer !== undefined) {
        yield* sync
          .syncWith(peer.subject.enrollmentId, inviter.address)
          .pipe(Effect.timeout(FIRST_SYNC_TIMEOUT), Effect.ignore({ log: true }));
      }
      return yield* membership.snapshot;
    },
  );

  const invite: FleetCommands["Service"]["invite"] = Effect.fn("FleetCommands.invite")(
    function* (input, callerSessionId) {
      const snapshot = yield* membership.snapshot;
      if (snapshot.disabled !== undefined) return yield* error("disabled", snapshot.disabled);
      if (snapshot.fleet === null) {
        return yield* error("not-in-fleet", "Create a fleet on this computer first.");
      }
      if (snapshot.fleet.selfStatus !== "active") {
        return yield* error(
          snapshot.fleet.selfStatus === "departed" ? "removed" : snapshot.fleet.selfStatus,
          "This computer cannot invite anyone while its own membership is not active.",
        );
      }
      const target = { kind: input.kind, fleetId: snapshot.fleet.fleetId };
      const label = input.label === undefined ? {} : { label: input.label };
      if (input.words === true) {
        const offered = yield* words.create(label, callerSessionId, true, target).pipe(
          Effect.asSome,
          // The link still works on the LAN or tailnet without the relay.
          Effect.catchCause((cause) =>
            Effect.logWarning("A fleet invitation could not use the relay", { cause }).pipe(
              Effect.as(undefined),
            ),
          ),
        );
        if (offered?._tag === "Some") {
          const relay = offered.value;
          const credential = resolveRemotePairingTarget({ pairingUrl: relay.pairingUrl ?? "" });
          return {
            id: relay.id,
            ...target,
            credential: credential.credential,
            expiresAt: relay.expiresAt,
            relay,
          };
        }
      }
      const link = yield* auth
        .createPairingLink({ callerSessionId, subject: fleetInvitationSubject(target), ...label })
        .pipe(
          Effect.catchTags({
            ManagedPolicyRefusedError: (refused) => Effect.fail(error("disabled", refused.message)),
          }),
          Effect.catchIf(
            (cause) => !isFleetError(cause),
            (cause) =>
              Effect.logWarning("A fleet invitation could not be made", { cause }).pipe(
                Effect.andThen(
                  Effect.fail(error("storage", "The invitation could not be made. Try again.")),
                ),
              ),
          ),
        );
      return { id: link.id, ...target, credential: link.credential, expiresAt: link.expiresAt };
    },
  );

  return FleetCommands.of({
    show: membership.snapshot,
    snapshots: membership.snapshots,
    exchange: membership.exchange,
    create: sync.profile.pipe(
      Effect.flatMap(membership.create),
      Effect.andThen(membership.snapshot),
      Effect.withSpan("FleetCommands.create"),
    ),
    invite,
    preview: Effect.fn("FleetCommands.preview")(function* (invitation) {
      const { host, fleetId, credential } = yield* openInvitation(invitation);
      const preview = yield* FleetTransport.askFleetHost(
        INVITER,
        host.client.fleet.invitation({ payload: { credential } }),
      );
      // The link came from a person. An address that answers for another fleet did not.
      if (preview.fleetId !== fleetId || preview.kind !== "computer") {
        return yield* error("invitation-invalid", "That computer answered for a different fleet.");
      }
      return preview;
    }, Effect.scoped),
    join,
    leave: Effect.gen(function* () {
      const view = yield* membership.leave;
      const delivered = yield* sync
        .deliverDeparture({ fleetId: view.fleetId, enrollmentId: view.self, store: view.store })
        .pipe(
          Effect.timeoutOption(DEPARTURE_TIMEOUT),
          Effect.map((done) => done._tag === "Some" && done.value),
          Effect.orElseSucceed(() => false),
        );
      return { delivered };
    }).pipe(
      // The session that requested the departure can be the first one it ends.
      Effect.forkIn(scope),
      Effect.flatMap(Fiber.join),
      Effect.withSpan("FleetCommands.leave"),
    ),
    forget: membership.forget.pipe(Effect.andThen(membership.snapshot)),
    remove: Effect.fn("FleetCommands.remove")((enrollmentId) =>
      membership.remove(enrollmentId).pipe(Effect.andThen(membership.snapshot)),
    ),
    allow: Effect.fn("FleetCommands.allow")((enrollmentId) =>
      membership.allow(enrollmentId).pipe(Effect.andThen(membership.snapshot)),
    ),
  });
});

export const layer = Layer.effect(FleetCommands, make);
