import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetExchangeRequest, FleetId } from "@supaterm/contracts/fleet";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { exchangeFleetItems } from "@supaterm/shared/fleet/exchange";
import { fleetItemId } from "@supaterm/shared/fleet/records";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import type { PreparedConnection } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  connectionRouteId,
  fleetEnrollmentOf,
  routeHttpBaseUrl,
  usableRoutes,
} from "../connection/routes.ts";
import { leaseRouteOrigin } from "../connection/driver.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import { AppIdentity, type AppIdentityError } from "../platform/appIdentity.ts";
import type { ConnectionPersistenceError } from "../platform/persistence.ts";
import { requestGuarded, subscribe } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import { EnvironmentSessions } from "../state/environmentSessions.ts";
import { runEnvironmentCommand } from "../state/runtime.ts";
import { FleetClient } from "./client.ts";
import type { HeldFleet } from "./document.ts";
import { fleetComputers, planFleetComputers } from "./plan.ts";
import { FleetRecords, type HeldFleets } from "./records.ts";

/** How long a return to the app may wait for a second computer to compare records with. */
const ROTATION_TIMEOUT = "30 seconds";

interface FleetLink {
  readonly environmentId: EnvironmentId;
  readonly session: RpcSession;
  readonly prepared: PreparedConnection;
}

class FleetUnavailableError extends Schema.TaggedError<FleetUnavailableError>()(
  "FleetUnavailableError",
  {},
) {}

/**
 * Keeps this app's list of fleet computers in step with their signed records, and carries those
 * records between computers that are never awake together. It does nothing outside a fleet.
 */
export class FleetApps extends Context.Service<
  FleetApps,
  {
    /** Takes this app out of a fleet on this device only: its entries, records and key. */
    readonly signOut: (
      fleetId: FleetId,
    ) => Effect.Effect<void, AppIdentityError | ConnectionPersistenceError>;
    /** Lists a computer again after the user removed it here. It starts switched off. */
    readonly restoreComputer: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, AppIdentityError>;
  }
>()("@supaterm/client-runtime/fleet/apps/FleetApps") {}

const make = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const records = yield* FleetRecords;
  const client = yield* FleetClient;
  const identity = yield* AppIdentity;
  const sessions = yield* EnvironmentSessions;
  const wakeups = yield* ConnectionWakeups.ConnectionWakeups;
  const links = yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, FleetLink>>(new Map());
  /** Sessions whose host does not serve this fleet to this app. A new session may. */
  const refused = yield* SubscriptionRef.make<ReadonlySet<RpcSession>>(new Set());
  const open = yield* SubscriptionRef.make(wakeups.appState?.current() !== "background");
  const watchers = yield* FiberMap.make<EnvironmentId>();
  const workers = yield* FiberMap.make<FleetId>();
  const reconciling = yield* Semaphore.make(1);
  let lastRotated: EnvironmentId | undefined;
  let seenDigests = "";

  const savedEntries = Effect.gen(function* () {
    const shown = yield* SubscriptionRef.get(registry.entries);
    const hidden = yield* SubscriptionRef.get(registry.hiddenEntries);
    return new Map<EnvironmentId, ConnectionCatalogEntry>([...shown, ...hidden]);
  });

  const reconcile = Effect.fn("FleetApps.reconcile")(function* (fleets: HeldFleets) {
    for (const step of planFleetComputers(fleets, yield* savedEntries)) {
      const environmentId =
        step._tag === "Place" ? step.placement.environmentId : step.environmentId;
      yield* (() => {
        switch (step._tag) {
          case "Place":
            return registry.placeFleetComputer(step.placement);
          case "Hide":
            return registry.hideFleetComputer(step.environmentId);
          case "Clear":
            return registry.clearFleetComputer(step.environmentId, step.enrollmentId);
        }
      })().pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not update a fleet computer on this device.", {
            environmentId,
            error,
          }),
        ),
      );
    }
  }, reconciling.withPermits(1));

  /** New records may let this app into a computer that turned it away. */
  const retryPending = Effect.fn("FleetApps.retryPending")(function* (fleets: HeldFleets) {
    const digests = [...fleets.values()].map(({ digest }) => digest).join(" ");
    if (digests === seenDigests) return;
    seenDigests = digests;
    for (const environmentId of fleetEnvironments(fleets)) {
      const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
      if (entry?.enabled !== true) continue;
      const state = yield* registry.state(environmentId).pipe(Effect.option);
      if (Option.isSome(state) && state.value.lastFailure?.failureCause === "fleet_pending")
        yield* registry.retryNow(environmentId);
    }
  });

  const fleetEnvironments = (fleets: HeldFleets): ReadonlySet<EnvironmentId> =>
    new Set(
      [...fleets.values()].flatMap((fleet) =>
        fleetComputers(fleet).flatMap(({ subject, status }) =>
          status === "active" ? [subject.environmentId] : [],
        ),
      ),
    );

  const setLink = (environmentId: EnvironmentId, link: FleetLink | null) =>
    SubscriptionRef.updateSome(links, (current) => {
      const previous = current.get(environmentId);
      if (previous?.session === link?.session && previous?.prepared === link?.prepared)
        return Option.none();
      const next = new Map(current);
      if (link === null) next.delete(environmentId);
      else next.set(environmentId, link);
      return Option.some(next);
    });

  const watch = (environmentId: EnvironmentId) =>
    registry
      .followStream(
        environmentId,
        Stream.unwrap(
          Effect.map(EnvironmentSupervisor.EnvironmentSupervisor, (supervisor) =>
            SubscriptionRef.changes(supervisor.session).pipe(
              Stream.zipLatest(SubscriptionRef.changes(supervisor.prepared)),
              Stream.map(([session, prepared]) =>
                Option.isSome(session) && Option.isSome(prepared)
                  ? { environmentId, session: session.value, prepared: prepared.value }
                  : null,
              ),
            ),
          ),
        ),
        { onRemoved: Stream.succeed(null) },
      )
      .pipe(
        Stream.runForEach((link) => setLink(environmentId, link)),
        Effect.ensuring(setLink(environmentId, null)),
      );

  /** A fleet session has full access. Any other connection has to hold every scope a fleet needs. */
  const mayCarry = Effect.fnUntraced(function* ({ environmentId, prepared }: FleetLink) {
    if (prepared.descriptor?.capabilities.fleetApps !== true) return false;
    if (fleetEnrollmentOf(connectionRouteId(prepared.target)) !== undefined) return true;
    return yield* sessions.authorize(environmentId, WS_METHODS.fleetSubscribe, {}).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  });

  const exchange = Effect.fn("FleetApps.exchange")(function* (fleetId: FleetId, link: FleetLink) {
    const { environmentId } = link;
    const local = Effect.flatMap(
      SubscriptionRef.get(records.fleets),
      (fleets): Effect.Effect<HeldFleet, FleetUnavailableError | AppIdentityError> => {
        const fleet = fleets.get(fleetId);
        return fleet === undefined
          ? Effect.fail(new FleetUnavailableError())
          : Effect.succeed(fleet);
      },
    );
    const start = yield* local;
    const enrollmentId = fleetComputers(start).find(
      ({ subject, status }) => status === "active" && subject.environmentId === environmentId,
    )?.subject.enrollmentId;
    if (enrollmentId === undefined) return yield* new FleetUnavailableError();
    const send = (request: FleetExchangeRequest) =>
      runEnvironmentCommand(environmentId, requestGuarded(WS_METHODS.fleetExchange, request)).pipe(
        Effect.provideService(EnvironmentSessions, sessions),
        Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      );
    const result = yield* exchangeFleetItems({
      fleetId,
      cursor: start.cursors[enrollmentId] ?? null,
      local,
      send,
      receive: (items) => records.receive(fleetId, items),
      idOf: fleetItemId,
    });
    if (result.cursor !== null) yield* records.saveCursor(fleetId, enrollmentId, result.cursor);
    return result.complete;
  });

  const logFailure = (message: string, environmentId: EnvironmentId) =>
    Effect.catchCause((cause: Cause.Cause<unknown>) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning(message, { environmentId, cause: Cause.pretty(cause) }),
    );

  /** Follows one computer's records, and settles any difference in either direction. */
  const follow = Effect.fn("FleetApps.follow")(function* (
    fleetId: FleetId,
    environmentId: EnvironmentId,
    turn: Semaphore.Semaphore,
  ) {
    const currentLink = Effect.map(SubscriptionRef.get(links), (live) => live.get(environmentId));
    const refuse = Effect.flatMap(currentLink, (link) =>
      link === undefined
        ? Effect.void
        : SubscriptionRef.update(refused, (current) => new Set(current).add(link.session)),
    );
    let theirs: string | undefined;
    let settled: string | undefined;
    const snapshots = registry
      .followStream(
        environmentId,
        subscribe(WS_METHODS.fleetSubscribe, {}, { onExpectedFailure: () => refuse }),
      )
      .pipe(Stream.map(({ fleet }) => ({ fleet })));
    const localChanges = SubscriptionRef.changes(records.fleets).pipe(Stream.as(null));
    yield* Stream.merge(snapshots, localChanges).pipe(
      Stream.runForEach(
        Effect.fnUntraced(function* (snapshot) {
          if (snapshot !== null) {
            if (snapshot.fleet?.fleetId !== fleetId) return yield* refuse;
            theirs = snapshot.fleet.digest;
            settled = undefined;
          }
          const ours = (yield* SubscriptionRef.get(records.fleets)).get(fleetId)?.digest;
          const link = yield* currentLink;
          if (link === undefined || theirs === undefined || ours === undefined) return;
          const difference = `${theirs} ${ours}`;
          if (theirs === ours || settled === difference) return;
          settled = difference;
          const complete = yield* turn
            .withPermits(1)(exchange(fleetId, link))
            .pipe(
              logFailure("Could not exchange fleet records.", environmentId),
              Effect.map((result) => result === true),
            );
          if (complete) theirs = (yield* SubscriptionRef.get(records.fleets)).get(fleetId)?.digest;
        }),
      ),
    );
  });

  const carriers = Effect.fnUntraced(function* (fleetId: FleetId) {
    const fleet = (yield* SubscriptionRef.get(records.fleets)).get(fleetId);
    if (fleet === undefined) return [];
    const members = fleetEnvironments(new Map([[fleetId, fleet]]));
    const turnedAway = yield* SubscriptionRef.get(refused);
    const candidates = [...(yield* SubscriptionRef.get(links)).values()].filter(
      ({ environmentId, session }) => members.has(environmentId) && !turnedAway.has(session),
    );
    return yield* Effect.filter(candidates, mayCarry);
  });

  const nextAfter = <A extends { readonly environmentId: EnvironmentId }>(
    values: ReadonlyArray<A>,
    last: EnvironmentId | undefined,
  ): A | undefined => {
    const index = values.findIndex(({ environmentId }) => environmentId === last);
    return values[(index + 1) % Math.max(values.length, 1)];
  };

  /** An app whose own access is on hold has no session, so one computer is asked without one. */
  const recover = Effect.fn("FleetApps.recover")(function* (fleetId: FleetId) {
    const fleet = (yield* SubscriptionRef.get(records.fleets)).get(fleetId);
    if (fleet?.members.get(fleet.app.enrollmentId)?.status !== "suspended") return;
    const hidden = yield* SubscriptionRef.get(registry.hiddenEntries);
    const computers = fleetComputers(fleet).flatMap(({ subject, status }) => {
      const entry = hidden.get(subject.environmentId);
      return status === "active" &&
        entry?.enabled === true &&
        !fleet.forgotten.has(subject.environmentId)
        ? [{ environmentId: subject.environmentId, enrollmentId: subject.enrollmentId, entry }]
        : [];
    });
    const computer = nextAfter(computers, lastRotated);
    if (computer === undefined) return;
    const { environmentId, enrollmentId, entry } = computer;
    lastRotated = environmentId;
    for (const route of usableRoutes(entry)) {
      const address = routeHttpBaseUrl(route);
      if (address === null) continue;
      const reached = yield* leaseRouteOrigin(route, address).pipe(
        Effect.flatMap((httpBaseUrl) =>
          client.catchUp(fleetId, {
            environmentId,
            enrollmentId,
            label: entry.target.label,
            address,
            httpBaseUrl,
          }),
        ),
        Effect.scoped,
        Effect.as(true),
        // A computer that answered gave its answer. Only silence is worth another address.
        Effect.catch((error) => Effect.succeed(error.failureCause === "fleet_pending")),
      );
      if (reached) return;
    }
  });

  /**
   * Compares records with a computer other than the one being followed, once, each time the user
   * comes back. Two computers that never meet learn of each other's changes this way.
   */
  const rotate = Effect.fn("FleetApps.rotate")(function* (
    fleetId: FleetId,
    following: () => EnvironmentId | undefined,
    turn: Semaphore.Semaphore,
  ) {
    const others = Effect.map(carriers(fleetId), (connected) =>
      connected.filter(({ environmentId }) => environmentId !== following()),
    );
    let connected = yield* others;
    if (connected.length === 0) {
      const fleet = (yield* SubscriptionRef.get(records.fleets)).get(fleetId);
      if (fleet === undefined) return;
      const live = yield* SubscriptionRef.get(links);
      const entries = yield* SubscriptionRef.get(registry.entries);
      const asleep = [...fleetEnvironments(new Map([[fleetId, fleet]]))].flatMap((environmentId) =>
        entries.get(environmentId)?.enabled === true && !live.has(environmentId)
          ? [{ environmentId }]
          : [],
      );
      const candidate = nextAfter(asleep, lastRotated);
      if (candidate === undefined) {
        if (following() === undefined) yield* recover(fleetId);
        return;
      }
      lastRotated = candidate.environmentId;
      yield* registry.retryNow(candidate.environmentId);
      connected = yield* SubscriptionRef.changes(links).pipe(
        Stream.mapEffect(() => others),
        Stream.filter((found) => found.length > 0),
        Stream.runHead,
        Effect.map(Option.getOrElse(() => [])),
      );
    }
    const link = nextAfter(connected, lastRotated);
    if (link === undefined) return;
    lastRotated = link.environmentId;
    yield* turn
      .withPermits(1)(exchange(fleetId, link))
      .pipe(logFailure("Could not compare fleet records.", link.environmentId));
  });

  const wakes = wakeups.changes.pipe(Stream.filter(ConnectionWakeups.isForegroundWakeup));

  const runFleet = Effect.fnUntraced(function* (fleetId: FleetId) {
    const turn = yield* Semaphore.make(1);
    let following: EnvironmentId | undefined;
    const greeted = new WeakSet<RpcSession>();
    const choose = Effect.gen(function* () {
      const available = (yield* SubscriptionRef.get(open)) ? yield* carriers(fleetId) : [];
      const link =
        available.find(({ environmentId }) => environmentId === following) ?? available[0];
      following = link?.environmentId;
      return following;
    });
    const followOne = Stream.zipLatestAll(
      SubscriptionRef.changes(links),
      SubscriptionRef.changes(refused),
      SubscriptionRef.changes(open),
      // Membership decides who may be followed, and the links of a new member can come first.
      SubscriptionRef.changes(records.fleets),
    ).pipe(
      Stream.mapEffect(() => choose),
      Stream.changes,
      Stream.switchMap((environmentId) =>
        environmentId === undefined
          ? Stream.empty
          : Stream.fromEffect(
              follow(fleetId, environmentId, turn).pipe(
                logFailure("Could not follow fleet records.", environmentId),
              ),
            ),
      ),
      Stream.runDrain,
    );
    const compare = Stream.merge(
      wakes.pipe(Stream.as(true)),
      SubscriptionRef.changes(open).pipe(
        Stream.filter((isOpen) => !isOpen),
        Stream.as(false),
      ),
    ).pipe(
      Stream.switchMap((awake) =>
        awake
          ? Stream.fromEffect(
              rotate(fleetId, () => following, turn).pipe(Effect.timeoutOption(ROTATION_TIMEOUT)),
            )
          : Stream.empty,
      ),
      Stream.runDrain,
    );
    // An invitation's answer holds only part of the inviter's records, and another computer may
    // be the one followed, so each computer is compared with once when it is first reached.
    const greet = Stream.zipLatestAll(
      SubscriptionRef.changes(links),
      SubscriptionRef.changes(open),
      SubscriptionRef.changes(records.fleets),
    ).pipe(
      Stream.runForEach(
        Effect.fnUntraced(function* () {
          if (!(yield* SubscriptionRef.get(open))) return;
          for (const link of yield* carriers(fleetId)) {
            const fleet = (yield* SubscriptionRef.get(records.fleets)).get(fleetId);
            if (fleet === undefined) return;
            const met = fleetComputers(fleet).some(
              ({ subject }) =>
                subject.environmentId === link.environmentId &&
                fleet.cursors[subject.enrollmentId] !== undefined,
            );
            if (met || link.environmentId === following || greeted.has(link.session)) continue;
            greeted.add(link.session);
            yield* turn
              .withPermits(1)(exchange(fleetId, link))
              .pipe(logFailure("Could not compare fleet records.", link.environmentId));
          }
        }),
      ),
    );
    yield* Effect.all([followOne, compare, greet], { concurrency: "unbounded", discard: true });
  });

  const syncWorkers = Effect.fnUntraced(function* (fleets: HeldFleets) {
    const environments = fleetEnvironments(fleets);
    for (const [environmentId] of watchers)
      if (!environments.has(environmentId)) yield* FiberMap.remove(watchers, environmentId);
    for (const environmentId of environments)
      yield* FiberMap.run(watchers, environmentId, watch(environmentId), { onlyIfMissing: true });
    for (const [fleetId] of workers)
      if (fleets.get(fleetId)?.signingOut !== false) yield* FiberMap.remove(workers, fleetId);
    for (const fleet of fleets.values())
      if (!fleet.signingOut)
        yield* FiberMap.run(workers, fleet.fleetId, runFleet(fleet.fleetId), {
          onlyIfMissing: true,
        });
  });

  const signOut = Effect.fn("FleetApps.signOut")(function* (fleetId: FleetId) {
    const held = yield* records.ready;
    yield* records.beginSignOut(fleetId);
    yield* FiberMap.remove(workers, fleetId);
    const fleet = held.get(fleetId);
    const others: HeldFleets = new Map([...held].filter(([id]) => id !== fleetId));
    if (fleet !== undefined) {
      const steps = planFleetComputers(
        new Map([...others, [fleetId, { ...fleet, signingOut: true }]]),
        yield* savedEntries,
      );
      yield* reconciling.withPermits(1)(
        Effect.forEach(
          steps,
          (step) =>
            step._tag === "Clear"
              ? registry.clearFleetComputer(step.environmentId, step.enrollmentId)
              : Effect.void,
          { discard: true },
        ),
      );
    }
    if (others.size === 0) yield* identity.reset;
    yield* records.finishSignOut(fleetId);
  });

  const start = Effect.gen(function* () {
    const held = yield* records.ready;
    yield* Effect.forEach(
      [...held.values()].filter((fleet) => fleet.signingOut),
      ({ fleetId }) =>
        signOut(fleetId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not finish signing out of a fleet.", { error }),
          ),
        ),
      { discard: true },
    );
    const { appState } = wakeups;
    if (appState !== undefined) {
      const runFork = yield* Effect.context<never>().pipe(Effect.map(Effect.runForkWith));
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          appState.onChange((state) => {
            runFork(SubscriptionRef.set(open, state !== "background"));
          }),
        ),
        (stop) => Effect.sync(stop),
      );
    }
    // The platform's own machines are never fleet entries, so they have to be known first.
    yield* SubscriptionRef.changes(records.fleets).pipe(
      Stream.zipLatest(
        SubscriptionRef.changes(registry.platformEnvironments).pipe(
          Stream.filter((known) => known !== null),
        ),
      ),
      Stream.map(([fleets]) => fleets),
      Stream.runForEach((fleets) =>
        fleets.size === 0 && workerCount() === 0
          ? Effect.void
          : reconcile(fleets).pipe(
              Effect.andThen(syncWorkers(fleets)),
              Effect.andThen(retryPending(fleets)),
            ),
      ),
    );
  }).pipe(Effect.scoped);
  const workerCount = () => [...workers].length + [...watchers].length;

  yield* start.pipe(Effect.forkScoped);
  return FleetApps.of({
    signOut,
    restoreComputer: Effect.fn("FleetApps.restoreComputer")(function* (environmentId) {
      yield* records.setForgotten(environmentId, false);
    }),
  });
});

export const layer = Layer.effect(FleetApps, make);
