import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetError,
  type FleetEnrollmentId,
  type FleetErrorReason,
  type FleetMemberStatus,
  type FleetSelfStatus,
  type FleetSession,
} from "@supaterm/contracts/fleet";
import { PeerLinkError, type PeerLink } from "@supaterm/contracts/peerLink";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import * as KeyedLock from "@supaterm/shared/KeyedLock";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { FleetPeers } from "../peer/FleetPeers.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as FleetMembership from "./FleetMembership.ts";
import * as FleetSync from "./FleetSync.ts";
import * as FleetTransport from "./FleetTransport.ts";

/** How long a member's session lasts unless it is used, which renews it. */
const SESSION_DAYS = 30;

/** Answers that only a person on the other computer can change. */
const FINAL_REFUSALS: ReadonlySet<FleetErrorReason> = new Set([
  "denied-here",
  "removed",
  "unapproved",
  "disabled",
  "other-fleet",
]);

const SELF_INACTIVE: Record<Exclude<FleetSelfStatus, "active" | "suspended">, string> = {
  unapproved: "nothing in the fleet approves this environment any more",
  removed: "this environment was removed from the fleet",
  departed: "this environment left the fleet",
  "identity-lost": "this environment lost the key it joined its fleet with",
};
const MEMBER_INACTIVE: Record<
  Exclude<FleetMemberStatus, "active" | "suspended">,
  (label: string) => string
> = {
  unapproved: (label) => `nothing in the fleet approves ${label} any more`,
  removed: (label) => `${label} was removed from this environment's fleet`,
  departed: (label) => `${label} left this environment's fleet`,
};

interface GrantRow {
  readonly environment_id: string;
  readonly enrollment_id: string;
  readonly secret_name: string;
  readonly linked_at: string;
  readonly expires_at: string;
  readonly last_reached_at: string | null;
  readonly last_error: string | null;
}

type Service = (typeof FleetPeers)["Service"];

/** An active computer of this environment's fleet, as its signed profile describes it. */
interface Computer {
  readonly environmentId: EnvironmentId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly joinedAt: number;
  readonly label: string;
  readonly addresses: ReadonlyArray<string>;
  readonly irohRelayUrls: IrohRelayUrls | undefined;
}

const failStorage = (cause: unknown) =>
  Effect.logWarning("Fleet session storage failed", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new PeerLinkError({
          reason: "storage",
          message:
            "This environment's fleet sessions could not be read or saved. The server log has details.",
          cause,
        }),
      ),
    ),
  );

/** Lets this environment's agents work on its fleet's computers, with a session each on first use. */
const make = Effect.gen(function* () {
  const membership = yield* FleetMembership.FleetMembership;
  const sync = yield* FleetSync.FleetSync;
  const transport = yield* FleetTransport.FleetTransport;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const signingIn = yield* KeyedLock.make<EnvironmentId>();
  const changes = yield* PubSub.sliding<void>(1);
  const hereId = yield* environment.getEnvironmentId;

  const computers = membership.view.pipe(
    Effect.map((view): ReadonlyArray<Computer> => {
      if (view?.selfStatus !== "active" || membership.disabled !== undefined) return [];
      const active = FleetMembership.activeComputers(view)
        .map(({ enrollmentId, subject, profile }) => ({
          environmentId: subject.environmentId,
          enrollmentId,
          joinedAt: view.enrollments.get(enrollmentId)?.joinedAt ?? 0,
          label: profile?.label ?? subject.environmentId,
          addresses: profile?.addresses ?? [],
          irohRelayUrls: profile?.irohRelayUrls,
        }))
        .filter(({ environmentId }) => environmentId !== hereId)
        .sort((left, right) => left.joinedAt - right.joinedAt);
      // One that joined again can be active under both enrollments for a while: the later one counts.
      return [...new Map(active.map((computer) => [computer.environmentId, computer])).values()];
    }),
  );

  /** Why a computer the fleet knows may not be used now, or nothing for one it does not know. */
  const inactive = Effect.fn("FleetPeerAccess.inactive")(function* (environmentId: EnvironmentId) {
    const view = yield* membership.view;
    const member = [...(view?.enrollments ?? [])].findLast(
      ([, { subject }]) => subject.kind === "computer" && subject.environmentId === environmentId,
    );
    if (view === null || member === undefined) return undefined;
    const [enrollmentId, { status }] = member;
    const label = view.profiles.get(enrollmentId)?.body.label ?? environmentId;
    if (view.selfStatus === "suspended" || status === "suspended") {
      const held = view.selfStatus === "suspended" ? "this environment" : label;
      return new PeerLinkError({
        // Not a final reason: a task already running there is followed again once this settles.
        reason: "unreachable",
        message: `Conflicting removals put the fleet membership of ${held} on hold, so agents here cannot use ${label}. It works again by itself once they are settled.`,
      });
    }
    const why =
      view.selfStatus !== "active"
        ? SELF_INACTIVE[view.selfStatus]
        : status === "active"
          ? undefined
          : MEMBER_INACTIVE[status](label);
    if (why === undefined) return undefined;
    return new PeerLinkError({
      reason: "unknown_link",
      message: `Agents here can no longer use ${label}, because ${why}.`,
    });
  });

  const readRows = sql<GrantRow>`SELECT * FROM fleet_peer_grants`.pipe(
    NodeSqliteClient.readOnly,
    Effect.catch(failStorage),
  );

  /** The session in use for `computer`, among those stored. */
  const sessionOf = (computer: Computer, rows: ReadonlyArray<GrantRow>, now: DateTime.Utc) =>
    rows.find(
      (row) =>
        row.environment_id === computer.environmentId &&
        row.enrollment_id === computer.enrollmentId &&
        DateTime.isGreaterThan(DateTime.makeUnsafe(row.expires_at), now),
    );

  const linkTo = Effect.fnUntraced(function* (
    computer: Computer,
    row: GrantRow | undefined,
    now: DateTime.Utc,
  ) {
    // A profile also lists plain LAN addresses, which a token never goes to.
    const urls = yield* Effect.forEach(computer.addresses, (address) =>
      PeerLinks.peerOrigin(address).pipe(Effect.option),
    );
    return {
      environmentId: computer.environmentId,
      label: computer.label,
      urls: [...new Set(urls.flatMap(Option.toArray))],
      access: "full-access",
      automaticThreadMoves: false,
      linkedAt: DateTime.makeUnsafe(row?.linked_at ?? computer.joinedAt),
      expiresAt:
        row === undefined
          ? DateTime.add(now, { days: SESSION_DAYS })
          : DateTime.makeUnsafe(row.expires_at),
      lastReachedAt: row?.last_reached_at ? DateTime.makeUnsafe(row.last_reached_at) : null,
      lastError: row?.last_error ?? null,
      ...(computer.irohRelayUrls === undefined ? {} : { irohRelayUrls: computer.irohRelayUrls }),
      fleet: true,
    } satisfies PeerLink;
  });

  const links = Effect.gen(function* () {
    const active = yield* computers;
    if (active.length === 0) return [];
    const rows = yield* readRows;
    const now = yield* DateTime.now;
    return yield* Effect.forEach(active, (computer) =>
      linkTo(computer, sessionOf(computer, rows, now), now),
    );
  });

  const held = Effect.fn("FleetPeerAccess.held")(function* (computer: Computer) {
    const now = yield* DateTime.now;
    const row = sessionOf(computer, yield* readRows, now);
    if (row === undefined) return Option.none();
    const token = yield* secrets.get(row.secret_name).pipe(Effect.catch(failStorage));
    if (Option.isNone(token)) return Option.none();
    return Option.some({
      link: yield* linkTo(computer, row, now),
      token: new TextDecoder().decode(token.value),
    });
  });

  const forget = Effect.fn("FleetPeerAccess.forget")(function* (
    row: Pick<GrantRow, "environment_id" | "linked_at">,
  ) {
    const deleted = yield* sql<{ secret_name: string }>`
      DELETE FROM fleet_peer_grants
      WHERE environment_id = ${row.environment_id} AND linked_at = ${row.linked_at}
      RETURNING secret_name
    `.pipe(Effect.catch(failStorage));
    for (const { secret_name } of deleted) {
      yield* secrets.remove(secret_name).pipe(Effect.catch(failStorage));
    }
  });

  /** Asks `computer` for a session, proving this environment's own membership. */
  const signIn = Effect.fn("FleetPeerAccess.signIn")(
    function* (computer: Computer) {
      const host = yield* transport.reach({
        addresses: computer.addresses,
        irohRelayUrls: computer.irohRelayUrls,
        expected: computer.environmentId,
        name: computer.label,
      });
      const ask = Effect.gen(function* () {
        const view = yield* membership.view;
        if (view === null) {
          return yield* new FleetError({
            reason: "not-in-fleet",
            message: "This environment left its fleet.",
          });
        }
        const proof = yield* transport.prove({
          host,
          purpose: "peer",
          fleetId: view.fleetId,
          enrollmentId: view.self,
          signer: yield* membership.signer,
          view,
        });
        const here = (yield* environment.getDescriptor).label;
        return yield* FleetTransport.askFleetHost(
          computer.label,
          host.client.fleet.peer({
            payload: {
              proof,
              evidence: membership.evidence(view, view.self),
              client: { label: `${PeerLinks.LINK_CLIENT_NAME_PREFIX}${here}` },
            },
          }),
        );
      });
      return yield* ask.pipe(
        Effect.catchIf(
          (error) => error.reason === "missing-evidence",
          () => sync.syncWith(computer.enrollmentId, host.address).pipe(Effect.andThen(ask)),
        ),
      );
    },
    (effect, { label }) =>
      effect.pipe(
        Effect.scoped,
        Effect.mapError(
          (error) =>
            new PeerLinkError({
              reason:
                error.reason === "incompatible"
                  ? "incompatible"
                  : FINAL_REFUSALS.has(error.reason)
                    ? "pairing_rejected"
                    : "unreachable",
              message: `${label} did not let this environment in: ${error.message}`,
            }),
        ),
      ),
  );

  const save = Effect.fn("FleetPeerAccess.save")(function* (
    computer: Computer,
    session: FleetSession,
  ) {
    const { environmentId, enrollmentId } = computer;
    const secretName = `fleet-peer-${Hex.encode(yield* random.randomBytes(16).pipe(Effect.orDie))}`;
    const now = yield* DateTime.now;
    yield* secrets
      .set(secretName, new TextEncoder().encode(session.accessToken))
      .pipe(Effect.catch(failStorage));
    yield* Effect.gen(function* () {
      const replaced = (yield* readRows).filter((row) => row.environment_id === environmentId);
      yield* Effect.forEach(replaced, forget, { discard: true });
      yield* sql`
        INSERT INTO fleet_peer_grants (
          environment_id, enrollment_id, secret_name, linked_at, expires_at, last_reached_at
        ) VALUES (
          ${environmentId}, ${enrollmentId}, ${secretName}, ${DateTime.formatIso(now)},
          ${DateTime.formatIso(DateTime.add(now, { seconds: session.expiresIn }))},
          ${DateTime.formatIso(now)}
        )
      `.pipe(Effect.catch(failStorage));
    }).pipe(Effect.onError(() => secrets.remove(secretName).pipe(Effect.ignore)));
  });

  const activeAt = (environmentId: EnvironmentId) =>
    computers.pipe(
      Effect.map((active) => active.find((found) => found.environmentId === environmentId)),
    );

  const start = Effect.fn("FleetPeerAccess.start")(function* (environmentId: EnvironmentId) {
    const computer = yield* activeAt(environmentId);
    if (computer === undefined) return Option.none();
    const existing = yield* held(computer);
    if (Option.isSome(existing)) return existing;
    yield* save(computer, yield* signIn(computer));
    // Read after saving, so a removal is seen either here or by the reader of its change.
    if ((yield* activeAt(environmentId))?.enrollmentId === computer.enrollmentId) {
      return yield* held(computer);
    }
    yield* dropInactive;
    return Option.none();
  });

  const grant: Service["grant"] = Effect.fn("FleetPeerAccess.grant")(
    function* (environmentId, linkedAt) {
      const computer = yield* activeAt(environmentId);
      const existing = computer === undefined ? Option.none() : yield* held(computer);
      if (computer !== undefined && linkedAt !== undefined) {
        return Option.isSome(existing) &&
          DateTime.formatIso(existing.value.link.linkedAt) === linkedAt
          ? existing
          : yield* PeerLinks.linkMadeAgain(computer.label);
      }
      const granted = Option.isSome(existing)
        ? existing
        : computer === undefined
          ? Option.none()
          : yield* signingIn.withLock(environmentId, start(environmentId));
      if (Option.isSome(granted)) return granted;
      const refusal = yield* inactive(environmentId);
      return refusal === undefined ? Option.none() : yield* refusal;
    },
  );

  const dropInactive = Effect.gen(function* () {
    const active = new Map(
      (yield* computers).map(({ environmentId, enrollmentId }) => [
        environmentId as string,
        enrollmentId as string,
      ]),
    );
    const dropped = (yield* readRows).filter(
      (row) => active.get(row.environment_id) !== row.enrollment_id,
    );
    yield* Effect.forEach(dropped, forget, { discard: true });
  }).pipe(Effect.withSpan("FleetPeerAccess.dropInactive"));

  let announced: ReadonlyArray<Computer> = [];
  const follow = Effect.gen(function* () {
    yield* dropInactive.pipe(Effect.ignore({ log: true }));
    const current = yield* computers;
    if (Equal.equals(current, announced)) return;
    announced = current;
    yield* PubSub.publish(changes, undefined);
  });
  yield* membership.changes.pipe(
    Stream.runForEach(() => follow),
    Effect.forkScoped({ startImmediately: true }),
  );
  // A removal stored just before a crash left its session behind.
  yield* follow.pipe(Effect.forkScoped);

  const discard: Service["discard"] = Effect.fn("FleetPeerAccess.discard")(
    ({ environmentId, linkedAt }) =>
      forget({ environment_id: environmentId, linked_at: DateTime.formatIso(linkedAt) }),
  );

  const recordOutcome: Service["recordOutcome"] = Effect.fn("FleetPeerAccess.recordOutcome")(
    function* ({ environmentId, linkedAt }, { error }) {
      if ((yield* membership.view) === null) return;
      const reachedAt = error === null ? DateTime.formatIso(yield* DateTime.now) : null;
      yield* sql`
        UPDATE fleet_peer_grants
        SET last_error = ${error}, last_reached_at = COALESCE(${reachedAt}, last_reached_at)
        WHERE environment_id = ${environmentId} AND linked_at = ${DateTime.formatIso(linkedAt)}
      `;
    },
    Effect.ignoreCause({ log: true }),
  );

  const recordExpiry: Service["recordExpiry"] = Effect.fn("FleetPeerAccess.recordExpiry")(
    function* ({ environmentId, linkedAt }, expiresAt) {
      if ((yield* membership.view) === null) return;
      yield* sql`
        UPDATE fleet_peer_grants SET expires_at = ${DateTime.formatIso(expiresAt)}
        WHERE environment_id = ${environmentId} AND linked_at = ${DateTime.formatIso(linkedAt)}
          AND expires_at < ${DateTime.formatIso(expiresAt)}
      `;
    },
    Effect.ignoreCause({ log: true }),
  );

  return FleetPeers.of({
    links,
    grant,
    discard,
    recordOutcome,
    recordExpiry,
    changes: Stream.fromPubSub(changes),
  });
});

export const layer = Layer.effect(FleetPeers, make);
