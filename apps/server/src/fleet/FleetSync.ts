import {
  FleetError,
  isFleetError,
  type FleetCursor,
  type FleetEnrollmentId,
  type FleetItem,
  type FleetItemId,
} from "@supaterm/contracts/fleet";
import { exchangeFleetItems } from "@supaterm/shared/fleet/exchange";
import { fleetItemId } from "@supaterm/shared/fleet/records";
import { isTailnetHost } from "@supaterm/shared/hostClassification";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as RelayAccess from "../relay/RelayAccess.ts";
import { forkParked } from "../serverActivation.ts";
import * as FleetMembership from "./FleetMembership.ts";
import * as FleetStore from "./FleetStore.ts";
import * as FleetTransport from "./FleetTransport.ts";

/** After a change, long enough for the rest of one approval or join to be stored. */
const SETTLE = Duration.millis(250);
/** Changes are pushed as they happen, so this only finds what a sleeping computer missed. */
const RECONCILE_INTERVAL = Duration.minutes(10);
const STARTUP_DELAY = Duration.seconds(5);
const CONCURRENT_PEERS = 3;

/** Keeps the fleet's computers up to date with each other, one short exchange at a time. */
export class FleetSync extends Context.Service<
  FleetSync,
  {
    /** What this computer tells the fleet about itself. */
    readonly profile: Effect.Effect<FleetMembership.FleetProfileFields>;
    /** `address` is one that member just answered at, which its profile may not list. */
    readonly syncWith: (
      enrollmentId: FleetEnrollmentId,
      address?: string,
    ) => Effect.Effect<void, FleetError>;
    /** Hands this computer's departure to one other member. False when none could be reached. */
    readonly deliverDeparture: (
      membership: FleetStore.StoredMembership,
    ) => Effect.Effect<boolean, FleetError>;
  }
>()("supaterm/fleet/FleetSync") {}

const make = Effect.gen(function* () {
  const membership = yield* FleetMembership.FleetMembership;
  const store = yield* FleetStore.FleetStore;
  const transport = yield* FleetTransport.FleetTransport;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const endpoints = yield* DirectEndpoints.DirectEndpoints;
  const relay = yield* RelayAccess.RelayAccess;
  const cursors = new Map<FleetEnrollmentId, FleetCursor>();
  const answeredAt = new Map<FleetEnrollmentId, string>();

  const profile = Effect.gen(function* () {
    // A fresh computer has no address until its first invitation or fleet enrollment.
    if (membership.disabled === undefined) yield* relay.activate.pipe(Effect.ignore({ log: true }));
    const { label, platform, relayEndpoint, irohRelayUrls } = yield* environment.getDescriptor;
    const direct = (yield* endpoints.resolveAvailable()).map((endpoint) => endpoint.httpBaseUrl);
    return {
      label: label.slice(0, 128).trim(),
      os: platform.os,
      // The LAN is plain HTTP, which only an app that was paired over it may use.
      addresses: [
        ...direct.filter((url) => url.startsWith("https:") || isTailnetHost(new URL(url).hostname)),
        ...(relayEndpoint === undefined ? [] : [relayEndpoint]),
        ...direct.filter(
          (url) => !url.startsWith("https:") && !isTailnetHost(new URL(url).hostname),
        ),
      ].slice(0, 12),
      ...(irohRelayUrls === undefined ? {} : { irohRelayUrls }),
    } satisfies FleetMembership.FleetProfileFields;
  });

  const exchangeWith = Effect.fn("FleetSync.exchangeWith")(function* (
    view: FleetMembership.FleetView,
    enrollmentId: FleetEnrollmentId,
    side: {
      readonly local: Effect.Effect<{
        readonly digest: string;
        readonly items: ReadonlyMap<FleetItemId, FleetItem>;
      }>;
      readonly receive: (items: ReadonlyArray<FleetItem>) => Effect.Effect<void, FleetError>;
    },
  ) {
    const member = view.enrollments.get(enrollmentId);
    const hints = view.profiles.get(enrollmentId)?.body;
    if (member?.subject.kind !== "computer" || hints === undefined) {
      return yield* new FleetError({
        reason: "unreachable",
        message: "This computer does not know where that member answers yet.",
      });
    }
    const host = yield* transport.reach({
      addresses: [answeredAt.get(enrollmentId) ?? [], hints.addresses].flat(),
      irohRelayUrls: hints.irohRelayUrls,
      expected: member.subject.environmentId,
      name: hints.label,
    });
    const signer = yield* membership.signer;
    let proof = yield* transport.prove({
      host,
      purpose: "sync",
      fleetId: view.fleetId,
      enrollmentId: view.self,
      signer,
      view,
    });
    const evidence = membership.evidence(view, view.self);
    let first = true;
    const { cursor } = yield* exchangeFleetItems({
      fleetId: view.fleetId,
      cursor: cursors.get(enrollmentId) ?? null,
      local: side.local,
      receive: side.receive,
      idOf: fleetItemId,
      send: Effect.fnUntraced(function* (exchange) {
        // A computer that has not heard of this one can only check the proof with its records.
        const items = first && exchange.items.length === 0 ? evidence : exchange.items;
        first = false;
        const answer = yield* FleetTransport.askFleetHost(
          hints.label,
          host.client.fleet.sync({ payload: { proof, exchange: { ...exchange, items } } }),
        );
        proof = transport.continueProof({
          proof,
          purpose: "sync",
          challenge: answer.challenge,
          audience: host.environmentId,
          signer,
        });
        return answer.exchange;
      }),
    });
    if (cursor !== null) cursors.set(enrollmentId, cursor);
    answeredAt.set(enrollmentId, host.address);
  }, Effect.scoped);

  const syncWith: FleetSync["Service"]["syncWith"] = Effect.fn("FleetSync.syncWith")(
    function* (enrollmentId, address) {
      if (address !== undefined) answeredAt.set(enrollmentId, address);
      const view = yield* membership.view;
      if (view === null || view.selfStatus === "identity-lost") return;
      yield* exchangeWith(view, enrollmentId, {
        local: membership.view.pipe(
          Effect.map((current) => ({
            digest: current?.digest ?? "",
            items: current?.items ?? new Map<FleetItemId, FleetItem>(),
          })),
        ),
        receive: (items) => membership.apply(items, { source: enrollmentId }),
      });
    },
  );

  const quietly = <A>(effect: Effect.Effect<A, FleetError>) =>
    effect.pipe(
      Effect.catchIf(isFleetError, (error) =>
        Effect.logDebug("A fleet computer could not be synced", { reason: error.reason }),
      ),
    );

  const deliverDeparture: FleetSync["Service"]["deliverDeparture"] = Effect.fn(
    "FleetSync.deliverDeparture",
  )(function* (left) {
    const view = yield* membership.left(left);
    for (const { enrollmentId } of FleetMembership.activeComputers(view)) {
      const delivered = yield* exchangeWith(view, enrollmentId, {
        local: Effect.succeed({ digest: view.digest, items: view.items }),
        // This computer is out. What the fleet does next is no longer its business.
        receive: () => Effect.void,
      }).pipe(
        Effect.as(true),
        Effect.catchIf(isFleetError, () => Effect.succeed(false)),
      );
      if (!delivered) continue;
      yield* store.markDelivered(left.fleetId).pipe(Effect.ignore({ log: true }));
      return true;
    }
    return false;
  });

  const push = Effect.fn("FleetSync.push")(function* (source: FleetEnrollmentId | undefined) {
    const view = yield* membership.view;
    if (view === null) return;
    yield* Effect.forEach(
      FleetMembership.activeComputers(view).filter((peer) => peer.enrollmentId !== source),
      (peer) => quietly(syncWith(peer.enrollmentId)),
      { concurrency: CONCURRENT_PEERS, discard: true },
    );
  });

  let turn = 0;
  const reconcile = Effect.gen(function* () {
    const left = yield* store.undelivered.pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(left, (entry) => quietly(deliverDeparture(entry)), { discard: true });
    const view = yield* membership.view;
    if (view === null) return;
    if (view.selfStatus === "active")
      yield* quietly(Effect.flatMap(profile, membership.updateProfile));
    const peers = FleetMembership.activeComputers(view);
    // One that answers is enough: it has heard from the others, or will.
    for (let tried = 0; tried < peers.length; tried += 1) {
      const peer = peers[(turn += 1) % peers.length]!;
      const reached = yield* syncWith(peer.enrollmentId).pipe(
        Effect.as(true),
        Effect.catchIf(isFleetError, () => Effect.succeed(false)),
      );
      if (reached) return;
    }
  }).pipe(Effect.withSpan("FleetSync.reconcile"));

  yield* relay.status.pipe(
    Stream.drop(1),
    Stream.runForEach(() =>
      Effect.gen(function* () {
        if ((yield* membership.view)?.selfStatus === "active") {
          yield* quietly(Effect.flatMap(profile, membership.updateProfile));
        }
      }),
    ),
    forkParked,
  );
  yield* membership.changes.pipe(
    Stream.filter((change) => change.added.length > 0),
    // Later changes of a burst carry the earlier ones, since each exchange compares everything.
    Stream.debounce(SETTLE),
    Stream.runForEach(({ source }) => push(source)),
    forkParked,
  );
  yield* reconcile.pipe(
    Effect.repeat(Schedule.spaced(RECONCILE_INTERVAL)),
    Effect.delay(STARTUP_DELAY),
    forkParked,
  );

  return FleetSync.of({ profile, syncWith, deliverDeparture });
});

export const layer = Layer.effect(FleetSync, make);
