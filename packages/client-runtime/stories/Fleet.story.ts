import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { buildPairingUrl } from "@supaterm/shared/remote";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  BearerConnectionCredential,
  type ConnectionCatalogEntry,
} from "../src/connection/catalog.ts";
import { connectionRoutes, fleetConnectionId, routeHttpBaseUrl } from "../src/connection/routes.ts";
import { FleetApps } from "../src/fleet/apps.ts";
import { fleetEnrollmentOfEntry } from "../src/fleet/plan.ts";
import { FleetRecords } from "../src/fleet/records.ts";
import { AppIdentity, AppIdentityError, FleetDocumentStore } from "../src/platform/appIdentity.ts";
import { type AppKeyStore, makeAppIdentity } from "../src/platform/appKeyStore.ts";
import { yieldToHostTimer } from "../src/platform/hostYield.ts";
import { createEnvironmentCatalogAtoms } from "../src/state/connections.ts";
import { createAppFleetAtoms, pairingFleetText } from "../src/state/fleet.ts";
import { v2ShellSnapshot } from "../src/state/orchestrationV2TestFixtures.ts";
import { FakeFleetComputer } from "../testkit/FakeFleet.ts";
import {
  awaitAtom,
  awaitRef,
  type ClientStoryState,
  makeAtomRuntime,
} from "../testkit/story/Runner.ts";
import * as Story from "../testkit/story/Story.ts";

/** What one installation keeps across restarts, beside its saved connections. */
const makeDevice = () => {
  const device = {
    key: null as string | null,
    document: null as string | null,
    keyAvailable: true,
    /** Runs between a read and its write, where another tab can get in. */
    beforeModify: undefined as (() => void) | undefined,
  };
  const unavailable = Effect.fail(new AppIdentityError({ reason: "unavailable" }));
  const keys: AppKeyStore = {
    read: Effect.suspend(() => (device.keyAvailable ? Effect.succeed(device.key) : unavailable)),
    readOrSave: (candidate) =>
      Effect.suspend(() =>
        device.keyAvailable ? Effect.sync(() => (device.key ??= candidate)) : unavailable,
      ),
    remove: Effect.sync(() => {
      device.key = null;
    }),
  };
  const layer = Layer.merge(
    Layer.effect(AppIdentity, makeAppIdentity(keys)).pipe(
      Layer.provide(SecureRandom.layerWebCrypto),
    ),
    Layer.succeed(FleetDocumentStore, {
      read: Effect.sync(() => device.document),
      modify: Effect.fn("FleetDocumentStore.modify")((edit) =>
        Effect.sync(() => {
          device.beforeModify?.();
          return (device.document = edit(device.document));
        }),
      ),
    }),
  );
  return { device, layer };
};

interface World {
  readonly state: ClientStoryState;
  readonly device: ReturnType<typeof makeDevice>["device"];
  readonly computers: ReadonlyArray<FakeFleetComputer>;
}

const originOf = (index: number) => `https://computer-${index}.example.test`;

/** A story over `count` computers, none of them in a fleet yet. */
const world = <E>(
  name: string,
  count: number,
  run: (world: World) => Effect.Effect<void, E, Scope.Scope>,
  options: { readonly capabilities?: { readonly fleetApps?: boolean } } = {},
) => {
  const { device, layer } = makeDevice();
  const hosts = Array.from({ length: count }, (_, index) =>
    Story.Host.define(`env-${index}`, {
      label: `Computer ${index}`,
      httpBaseUrl: originOf(index),
      aliasOrigins: [`http://192.168.1.${index + 10}:3773`, `https://new-${index}.example.test`],
      capabilities: options.capabilities ?? { fleetApps: true },
    }),
  );
  return Story.make({ name, hosts, extraLayer: layer })(
    Story.do(name, (state) =>
      run({
        state,
        device,
        computers: hosts.map(
          (ref, index) =>
            new FakeFleetComputer(state.host(ref), index + 1, [`${originOf(index)}/`]),
        ),
      }),
    ),
  );
};

const invitationTo = (computer: FakeFleetComputer, credential = "invite-app-1") => {
  computer.invite("app", credential);
  return buildPairingUrl(computer.host.httpBaseUrl, credential, {
    environmentId: computer.environmentId,
    fleet: { kind: "app", fleetId: computer.fleetId! },
  });
};

const pair = ({ state }: World, pairingUrl: string) => state.onboarding().pair({ pairingUrl });

const entriesOf = (state: ClientStoryState) => SubscriptionRef.get(state.registry().entries);

const awaitEntry = (
  state: ClientStoryState,
  environmentId: EnvironmentId,
  matches: (entry: ConnectionCatalogEntry | undefined) => boolean,
) =>
  awaitRef(state.registry().entries, (entries) => matches(entries.get(environmentId))).pipe(
    Effect.map((entries) => entries.get(environmentId)),
  );

const connected = (state: ClientStoryState, environmentId: EnvironmentId) =>
  state.awaitState(environmentId, ({ phase }) => phase === "connected", "connected");

const records = (state: ClientStoryState) => Context.get(state.runtimeContext(), FleetRecords);

const awaitDigest = (state: ClientStoryState, computer: FakeFleetComputer) =>
  awaitRef(
    records(state).fleets,
    (fleets) => fleets.get(computer.fleetId!)?.digest === computer.digest,
  );

/** Lets every timer and fiber that is ready run, to show that nothing more happens. */
const quiet = Effect.forEach(
  Array.from({ length: 40 }),
  () => yieldToHostTimer.pipe(Effect.andThen(Effect.yieldNow)),
  { discard: true },
);

const appSubject = (state: ClientStoryState) =>
  Effect.map(SubscriptionRef.get(records(state).fleets), (fleets) => [...fleets.values()][0]!.app);

describe("Spec: Fleet", () => {
  describe("pairing", () => {
    it.effect("joins once, lists every computer, and connects only to the one it paired with", () =>
      world("pair-once", 3, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second, third] = fleet.computers;
          inviter!.create().admit(second!).admit(third!);
          const outcome = yield* pair(fleet, invitationTo(inviter!));
          expect(outcome).toEqual({
            environmentId: inviter!.environmentId,
            fleet: { _tag: "joined", fleetId: inviter!.fleetId },
          });
          yield* connected(fleet.state, inviter!.environmentId);
          yield* awaitEntry(fleet.state, third!.environmentId, (entry) => entry !== undefined);
          yield* awaitDigest(fleet.state, inviter!);
          yield* quiet;
          const entries = yield* entriesOf(fleet.state);
          expect([...entries.values()].map(({ enabled }) => enabled)).toEqual([true, false, false]);
          for (const computer of [second!, third!]) {
            expect(computer.host.sockets).toHaveLength(0);
            expect(computer.host.httpRequests).toHaveLength(0);
          }
          expect(inviter!.host.sockets).toHaveLength(1);
          expect(inviter!.requestCount("/api/fleet/session")).toBe(0);
          expect(inviter!.requestCount("/api/fleet/invitation")).toBe(0);
        }),
      ),
    );

    it.effect("repeats one enrollment when the first answer is lost, by link and by code", () =>
      world("lost-enroll", 1, (fleet) =>
        Effect.gen(function* () {
          const [inviter] = fleet.computers;
          inviter!.create();
          const apps = () =>
            [...inviter!.members.values()].filter(({ subject }) => subject.kind === "app");
          const link = invitationTo(inviter!, "link-code");
          inviter!.loseNextEnrollAnswer = true;
          yield* Effect.flip(pair(fleet, link));
          yield* pair(fleet, link);
          expect(apps()).toHaveLength(1);

          inviter!.invite("app", "typed-code");
          const typed = { host: inviter!.host.httpBaseUrl, pairingCode: "typed-code" };
          inviter!.loseNextEnrollAnswer = true;
          yield* Effect.flip(fleet.state.onboarding().pair(typed));
          const outcome = yield* fleet.state.onboarding().pair(typed);
          expect(outcome.fleet?._tag).toBe("joined");
          expect(apps()).toHaveLength(2);
        }),
      ),
    );

    it.effect("pairs with one computer and says so when this app cannot keep a key", () =>
      world("no-key", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers;
          inviter!.create().admit(second!);
          fleet.device.keyAvailable = false;
          const outcome = yield* pair(fleet, invitationTo(inviter!));
          expect(outcome.fleet).toEqual({ _tag: "single-computer", reason: "app-key-unavailable" });
          yield* connected(fleet.state, inviter!.environmentId);
          expect((yield* entriesOf(fleet.state)).size).toBe(1);
          expect(inviter!.requestCount("/api/fleet/enroll")).toBe(0);
          expect(fleet.device.document).toBeNull();
        }),
      ),
    );

    it.effect("pairs with one computer and says so when its host has no app fleets", () =>
      world(
        "old-host",
        1,
        (fleet) =>
          Effect.gen(function* () {
            const [inviter] = fleet.computers;
            inviter!.create();
            const outcome = yield* pair(fleet, invitationTo(inviter!));
            expect(outcome.fleet).toEqual({ _tag: "single-computer", reason: "computer-too-old" });
            expect(inviter!.fleetRequestCount).toBe(0);
            expect(fleet.device.key).toBeNull();
          }),
        { capabilities: {} },
      ),
    );

    it.effect("leaves limited links alone and refuses a computer's invitation", () =>
      world("other-links", 1, (fleet) =>
        Effect.gen(function* () {
          const [host] = fleet.computers;
          host!.create();
          const ordinary = yield* pair(
            fleet,
            buildPairingUrl(host!.host.httpBaseUrl, "limited", {
              environmentId: host!.environmentId,
            }),
          );
          expect(ordinary).toEqual({ environmentId: host!.environmentId });
          expect(host!.fleetRequestCount).toBe(0);

          const requests = host!.host.httpRequests.length;
          const refused = yield* Effect.flip(
            pair(
              fleet,
              buildPairingUrl(host!.host.httpBaseUrl, "computer-code", {
                fleet: { kind: "computer", fleetId: host!.fleetId! },
              }),
            ),
          );
          expect(refused.message).toContain("adds a computer to a fleet");
          expect(host!.host.httpRequests).toHaveLength(requests);

          host!.invite("computer", "typed-computer");
          const typed = yield* Effect.flip(
            fleet.state
              .onboarding()
              .pair({ host: host!.host.httpBaseUrl, pairingCode: "typed-computer" }),
          );
          expect(typed.message).toContain("adds a computer to a fleet");
        }),
      ),
    );

    it.effect("starts and pairs with an unreadable fleet document", () =>
      world("unreadable", 1, (fleet) =>
        Effect.gen(function* () {
          const [inviter] = fleet.computers;
          inviter!.create();
          fleet.device.document = '{"schemaVersion":99';
          yield* fleet.state.restart();
          yield* pair(fleet, buildPairingUrl(inviter!.host.httpBaseUrl, "limited"));
          yield* connected(fleet.state, inviter!.environmentId);
          expect(fleet.device.document).toBe('{"schemaVersion":99');
        }),
      ),
    );
  });

  describe("sessions", () => {
    /** An app in a fleet of two, with the second computer switched on. */
    const joined = Effect.fn("FleetStory.joined")(function* (fleet: World) {
      const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
      inviter.create().admit(second);
      yield* pair(fleet, invitationTo(inviter));
      yield* awaitEntry(fleet.state, second.environmentId, (entry) => entry !== undefined);
      return { inviter, second };
    });
    const turnOn = (fleet: World, computer: FakeFleetComputer) =>
      fleet.state.registry().setEnabled(computer.environmentId, true);

    it.effect("signs in with its key once, then reconnects with the saved token", () =>
      world("warm-connect", 2, (fleet) =>
        Effect.gen(function* () {
          const { second } = yield* joined(fleet);
          // It has never heard of this app, and learns of it from the evidence.
          yield* turnOn(fleet, second);
          yield* connected(fleet.state, second.environmentId);
          expect(second.requestCount("/api/fleet/session")).toBe(1);
          const requests = second.fleetRequestCount;
          yield* fleet.state.restart();
          yield* connected(fleet.state, second.environmentId);
          yield* quiet;
          expect(second.fleetRequestCount).toBe(requests);
        }),
      ),
    );

    it.effect("replaces an expired token with one exchange", () =>
      world("expired", 2, (fleet) =>
        Effect.gen(function* () {
          const { second } = yield* joined(fleet);
          yield* turnOn(fleet, second);
          yield* connected(fleet.state, second.environmentId);
          second.expireSessions();
          yield* fleet.state.restart();
          yield* connected(fleet.state, second.environmentId);
          expect(second.requestCount("/api/fleet/session")).toBe(2);
        }),
      ),
    );

    it.effect(
      "learns of removal when the computer refuses a session before the app can subscribe",
      () =>
        world("removed-before-sign-in", 2, (fleet) =>
          Effect.gen(function* () {
            const { inviter, second } = yield* joined(fleet);
            second.apply(inviter.items);
            second.remove(yield* appSubject(fleet.state));
            yield* turnOn(fleet, second);
            yield* awaitRef(fleet.state.registry().entries, (entries) => entries.size === 0);
            expect(fleet.state.storage.ownedDataCleared).toEqual([]);
            expect(second.requestCount("/api/fleet/session")).toBe(1);
          }),
        ),
    );

    it.effect("asks a host that refuses it once, and says why", () =>
      world("refused", 2, (fleet) =>
        Effect.gen(function* () {
          const { second } = yield* joined(fleet);
          second.denied.add((yield* appSubject(fleet.state)).enrollmentId);
          yield* turnOn(fleet, second);
          const blocked = yield* fleet.state.awaitState(
            second.environmentId,
            ({ phase }) => phase === "blocked",
          );
          expect(blocked.lastFailure?.message).toContain("revoked this app's access");
          yield* quiet;
          expect(second.requestCount("/api/fleet/session")).toBe(1);
        }),
      ),
    );

    it.effect("stops after one exchange when the new token is refused too", () =>
      world("refused-token", 2, (fleet) =>
        Effect.gen(function* () {
          const { second } = yield* joined(fleet);
          second.host.setWebSocketTicketFault({
            status: 401,
            credentialFailureReason: "session_revoked",
          });
          fleet.state.storage.credentials.set(
            fleetConnectionId(second.subject.enrollmentId),
            new BearerConnectionCredential({ token: "old" }),
          );
          yield* turnOn(fleet, second);
          yield* fleet.state.awaitState(second.environmentId, ({ phase }) => phase === "blocked");
          yield* quiet;
          expect(second.requestCount("/api/fleet/session")).toBe(1);
        }),
      ),
    );

    it.effect("keeps trying while evidence is missing, and again once records change", () =>
      world("missing-evidence", 2, (fleet) =>
        Effect.gen(function* () {
          const { inviter, second } = yield* joined(fleet);
          yield* connected(fleet.state, inviter.environmentId);
          yield* awaitDigest(fleet.state, inviter);
          second.refuseSessions = "missing-evidence";
          yield* turnOn(fleet, second);
          const waiting = yield* fleet.state.awaitState(
            second.environmentId,
            ({ phase }) => phase === "backoff",
          );
          expect(waiting.lastFailure).toMatchObject({
            _tag: "ConnectionTransientError",
            failureCause: "fleet_pending",
          });
          second.refuseSessions = undefined;
          // No clock moves here, so only the new record can start the retry.
          inviter.announce("Renamed");
          yield* connected(fleet.state, second.environmentId);
        }),
      ),
    );

    it.effect("sends nothing to a computer that cannot prove who it is", () =>
      world("impostor", 2, (fleet) =>
        Effect.gen(function* () {
          const { second } = yield* joined(fleet);
          second.secret.fill(99);
          yield* turnOn(fleet, second);
          const blocked = yield* fleet.state.awaitState(
            second.environmentId,
            ({ phase }) => phase === "blocked",
          );
          expect(blocked.lastFailure?.message).toContain("could not prove");
          expect(second.requestCount("/api/fleet/session")).toBe(0);
        }),
      ),
    );

    it.effect("keeps an encrypted pairing off plain HTTP", () =>
      world("plain-http", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          second.addresses.push("http://192.168.1.11:3773/");
          inviter.create().admit(second);
          yield* pair(fleet, invitationTo(inviter));
          const entry = yield* awaitEntry(
            fleet.state,
            second.environmentId,
            (saved) => saved !== undefined,
          );
          expect(connectionRoutes(entry!).map(routeHttpBaseUrl)).toEqual([`${originOf(1)}/`]);
        }),
      ),
    );
  });

  describe("discovery", () => {
    it.effect("keeps the user's choices and a live connection when a profile changes", () =>
      world("profile-change", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create().admit(second);
          yield* pair(fleet, invitationTo(inviter));
          yield* connected(fleet.state, inviter.environmentId);
          yield* awaitEntry(fleet.state, second.environmentId, (entry) => entry !== undefined);
          const registry = fleet.state.registry();
          yield* registry.setEnabled(second.environmentId, true);
          yield* registry.setPinned(second.environmentId, true);
          yield* connected(fleet.state, second.environmentId);

          second.addresses.splice(0, 1, "https://new-1.example.test/");
          second.announce();
          inviter.apply(second.items);
          const entry = yield* awaitEntry(
            fleet.state,
            second.environmentId,
            (saved) => saved !== undefined && connectionRoutes(saved).length === 2,
          );
          yield* quiet;
          expect(entry).toMatchObject({ enabled: true, pinned: true });
          expect(connectionRoutes(entry!).map(routeHttpBaseUrl)).toEqual(
            expect.arrayContaining([`${originOf(1)}/`, "https://new-1.example.test/"]),
          );
          expect(second.host.sockets).toHaveLength(1);
          expect(second.host.sockets[0]?.readyState).toBe(1);
        }),
      ),
    );

    it.effect("never adds a fleet route to a machine paired by hand", () =>
      world("manual", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create().admit(second);
          yield* pair(
            fleet,
            buildPairingUrl(second.host.httpBaseUrl, "by-hand", {
              environmentId: second.environmentId,
            }),
          );
          const before = (yield* entriesOf(fleet.state)).get(second.environmentId);
          yield* pair(fleet, invitationTo(inviter));
          yield* connected(fleet.state, inviter.environmentId);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          const manual = (yield* entriesOf(fleet.state)).get(second.environmentId);
          expect(connectionRoutes(manual!)).toEqual(connectionRoutes(before!));

          // Leaving the fleet takes nothing away from it either.
          second.remove(second.subject);
          inviter.apply(second.items);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).get(second.environmentId)?.enabled).toBe(true);
          expect(fleet.state.storage.ownedDataCleared).toEqual([]);
        }),
      ),
    );

    it.effect("leaves the inviter's own pairing alone unless its host refuses it", () =>
      world("manual-inviter", 1, (fleet) =>
        Effect.gen(function* () {
          const [inviter] = fleet.computers as [FakeFleetComputer];
          inviter.create();
          const { storage } = fleet.state;
          yield* pair(
            fleet,
            buildPairingUrl(inviter.host.httpBaseUrl, "by-hand", {
              environmentId: inviter.environmentId,
            }),
          );
          const [route] = [...storage.credentials.keys()];
          const byHand = storage.credentials.get(route!);
          const first = yield* pair(fleet, invitationTo(inviter, "first-invitation"));
          expect(first.fleet?._tag).toBe("joined");
          expect([...storage.credentials]).toEqual([[route, byHand]]);

          inviter.host.setSessionOverride({ authenticated: false });
          yield* pair(fleet, invitationTo(inviter, "second-invitation"));
          expect([...storage.credentials.keys()]).toEqual([route]);
          expect(storage.credentials.get(route!)?.token).toContain("fleet-token");
        }),
      ),
    );

    it.effect("presents the app's computers by what this device does with them", () =>
      world("app-view", 4, (fleet) =>
        Effect.gen(function* () {
          const [inviter, byHand, off, forgotten] = fleet.computers as [
            FakeFleetComputer,
            FakeFleetComputer,
            FakeFleetComputer,
            FakeFleetComputer,
          ];
          inviter.create().admit(byHand).admit(off).admit(forgotten);
          yield* pair(fleet, buildPairingUrl(byHand.host.httpBaseUrl, "by-hand"));
          const outcome = yield* pair(fleet, invitationTo(inviter));
          yield* awaitEntry(fleet.state, forgotten.environmentId, (entry) => entry !== undefined);
          yield* connected(fleet.state, inviter.environmentId);
          const runtime = yield* makeAtomRuntime(fleet.state);
          const catalog = createEnvironmentCatalogAtoms(runtime);
          const { appFleetsAtom, forgetComputer, signOut } = createAppFleetAtoms(runtime, catalog);
          const { atomRegistry } = fleet.state;
          atomRegistry.mount(appFleetsAtom);
          yield* forgetComputer.run(atomRegistry, forgotten.environmentId);
          const [view] = yield* awaitAtom(
            atomRegistry,
            appFleetsAtom,
            ([shown]) =>
              shown?.computers.at(-1)?.access === "forgotten" &&
              shown.computers[0]?.connection === "connected",
          );
          expect(view?.computers.map(({ label, access }) => [label, access])).toEqual([
            ["Computer 0", "on"],
            ["Computer 1", "separate"],
            ["Computer 2", "off"],
            ["Computer 3", "forgotten"],
          ]);
          expect(pairingFleetText(outcome.fleet, [view!])).toBe(
            "This app joined your fleet of 4 computers.",
          );
          yield* signOut.run(atomRegistry, inviter.fleetId!);
          expect(
            yield* awaitAtom(atomRegistry, appFleetsAtom, (shown) => shown.length === 0),
          ).toEqual([]);
          expect([...(yield* entriesOf(fleet.state)).keys()]).toEqual([byHand.environmentId]);
          expect(fleet.device).toMatchObject({ key: null, document: null });
        }),
      ),
    );

    it.effect("keeps what another tab saved in the meantime", () =>
      world("two-tabs", 3, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second, third] = fleet.computers as [
            FakeFleetComputer,
            FakeFleetComputer,
            FakeFleetComputer,
          ];
          inviter.create();
          yield* pair(fleet, invitationTo(inviter));
          yield* connected(fleet.state, inviter.environmentId);
          yield* awaitDigest(fleet.state, inviter);
          const before = fleet.device.document;
          inviter.admit(second);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          const withSecond = fleet.device.document;
          // The other tab turned the second computer on, and this tab never saw the record.
          fleet.device.document = before;
          yield* fleet.state.restart();
          fleet.state.storage.disabledEnvs.delete(second.environmentId);
          fleet.device.beforeModify = () => {
            fleet.device.beforeModify = undefined;
            fleet.device.document = withSecond;
          };
          inviter.admit(third);
          yield* awaitDigest(fleet.state, inviter);
          yield* awaitEntry(fleet.state, third.environmentId, (entry) => entry !== undefined);
          expect(fleet.state.storage.disabledEnvs.has(second.environmentId)).toBe(false);
          expect(fleet.state.storage.disabledEnvs.has(third.environmentId)).toBe(true);
        }),
      ),
    );

    it.effect("deletes nothing while only part of the records has arrived", () =>
      world("partial", 4, (fleet) =>
        Effect.gen(function* () {
          const [inviter, ...others] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create();
          for (const other of others) inviter.admit(other);
          inviter.pageSize = 1;
          yield* pair(fleet, invitationTo(inviter));
          yield* connected(fleet.state, inviter.environmentId);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).size).toBe(4);
          expect(fleet.state.storage.ownedDataCleared).toEqual([]);
          expect(fleet.state.storage.cacheClears).toEqual([]);
        }),
      ),
    );

    it.effect("does not list a computer again after the user removed it here", () =>
      world("forgotten", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create().admit(second);
          yield* pair(fleet, invitationTo(inviter));
          yield* awaitEntry(fleet.state, second.environmentId, (entry) => entry !== undefined);
          yield* fleet.state.registry().remove(second.environmentId);
          expect(fleet.state.storage.ownedDataCleared).toEqual([second.environmentId]);
          yield* fleet.state.restart();
          yield* connected(fleet.state, inviter.environmentId);
          second.announce("Renamed");
          inviter.apply(second.items);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).has(second.environmentId)).toBe(false);

          const apps = Context.get(fleet.state.runtimeContext(), FleetApps);
          yield* apps.restoreComputer(second.environmentId);
          const entry = yield* awaitEntry(
            fleet.state,
            second.environmentId,
            (saved) => saved !== undefined,
          );
          expect(entry?.enabled).toBe(false);
        }),
      ),
    );
  });

  describe("suspension and cleanup", () => {
    /** The app in a fleet of three, connected to all, with a cached thread list for the third. */
    const settled = Effect.fn("FleetStory.settled")(function* (fleet: World) {
      const [inviter, second, third] = fleet.computers as [
        FakeFleetComputer,
        FakeFleetComputer,
        FakeFleetComputer,
      ];
      inviter.create().admit(second).admit(third);
      second.apply(inviter.items);
      yield* pair(fleet, invitationTo(inviter));
      yield* connected(fleet.state, inviter.environmentId);
      yield* awaitEntry(fleet.state, third.environmentId, (entry) => entry !== undefined);
      yield* fleet.state.registry().setEnabled(third.environmentId, true);
      yield* connected(fleet.state, third.environmentId);
      yield* awaitDigest(fleet.state, inviter);
      fleet.state.storage.shellCache.set(third.environmentId, {
        ...v2ShellSnapshot,
        snapshotSequence: 7,
      });
      return { inviter, second, third };
    });

    /**
     * `left` and `right` each let in a computer that removes the other one unseen, so nobody can
     * say which removal counts. Returns how `judge` settles it for `left`.
     */
    const contest = (
      judge: FakeFleetComputer,
      [left, right, leftGuest, rightGuest]: ReadonlyArray<FakeFleetComputer>,
    ) => {
      left!.apply(judge.items);
      right!.apply(judge.items);
      left!.admit(leftGuest!);
      right!.admit(rightGuest!);
      leftGuest!.remove(right!.subject, { unseen: true });
      rightGuest!.remove(left!.subject, { unseen: true });
      judge.apply([...leftGuest!.items, ...rightGuest!.items]);
      expect(judge.statusOf(left!.subject)).toBe("suspended");
      return () => {
        judge.remove(right!.subject, { unseen: true });
        expect(judge.statusOf(left!.subject)).toBe("active");
      };
    };

    it.effect("hides a suspended computer, keeps its data across a restart, and restores it", () =>
      world("suspend-resume", 5, (fleet) =>
        Effect.gen(function* () {
          const { inviter, second, third } = yield* settled(fleet);
          const { storage } = fleet.state;
          const settle = contest(inviter, [
            third,
            second,
            fleet.computers[3]!,
            fleet.computers[4]!,
          ]);
          yield* awaitEntry(fleet.state, third.environmentId, (entry) => entry === undefined);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          expect(third.host.sockets.every(({ readyState }) => readyState === 3)).toBe(true);
          expect(storage.shellCache.has(third.environmentId)).toBe(true);

          const sockets = third.host.sockets.length;
          yield* fleet.state.restart();
          yield* connected(fleet.state, inviter.environmentId);
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).has(third.environmentId)).toBe(false);
          expect(third.host.sockets).toHaveLength(sockets);

          settle();
          const entry = yield* awaitEntry(
            fleet.state,
            third.environmentId,
            (saved) => saved !== undefined,
          );
          expect(entry?.enabled).toBe(true);
          yield* connected(fleet.state, third.environmentId);
          expect(storage.shellCache.get(third.environmentId)?.snapshotSequence).toBe(7);
          expect(storage.ownedDataCleared).toEqual([]);
        }),
      ),
    );

    it.effect("comes back by itself after its own access was on hold", () =>
      world("app-suspended", 5, (fleet) =>
        Effect.gen(function* () {
          const [judge, inviter, other, guest, otherGuest] = fleet.computers;
          judge!.create().admit(inviter!).admit(other!);
          inviter!.apply(judge!.items);
          yield* pair(fleet, invitationTo(inviter!));
          yield* awaitEntry(fleet.state, judge!.environmentId, (entry) => entry !== undefined);
          yield* fleet.state.registry().setEnabled(judge!.environmentId, true);
          yield* connected(fleet.state, judge!.environmentId);
          judge!.apply(inviter!.items);
          const settle = contest(judge!, [inviter!, other!, guest!, otherGuest!]);
          inviter!.apply(judge!.items);
          expect(judge!.statusOf(yield* appSubject(fleet.state))).toBe("suspended");
          yield* awaitRef(fleet.state.registry().entries, (entries) => entries.size === 0);

          settle();
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).size).toBe(0);
          yield* fleet.state.platform.emitWakeup("application-active");
          yield* connected(fleet.state, judge!.environmentId);
          expect(judge!.requestCount("/api/fleet/sync")).toBeGreaterThan(0);
        }),
      ),
    );

    it.effect("clears only the enrollment that signed its departure, and spares a rejoin", () =>
      world("departure", 3, (fleet) =>
        Effect.gen(function* () {
          const { inviter, second, third } = yield* settled(fleet);
          const { storage } = fleet.state;
          const first = third.subject;
          third.remove(first);
          const departure = third.items;
          inviter.apply(departure);
          yield* awaitEntry(fleet.state, third.environmentId, (entry) => entry === undefined);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          expect(storage.ownedDataCleared).toEqual([third.environmentId]);
          expect(storage.targetsByEnv.has(third.environmentId)).toBe(false);
          expect((yield* entriesOf(fleet.state)).has(second.environmentId)).toBe(true);

          inviter.admit(third, "second");
          expect(third.subject.enrollmentId).not.toBe(first.enrollmentId);
          const entry = yield* awaitEntry(
            fleet.state,
            third.environmentId,
            (saved) => saved !== undefined,
          );
          expect(entry?.enabled).toBe(false);
          yield* awaitDigest(fleet.state, inviter);
          storage.shellCache.set(third.environmentId, { ...v2ShellSnapshot, snapshotSequence: 9 });
          yield* records(fleet.state).receive(inviter.fleetId!, departure);
          yield* fleet.state.restart();
          yield* connected(fleet.state, inviter.environmentId);
          yield* quiet;
          expect((yield* entriesOf(fleet.state)).has(third.environmentId)).toBe(true);
          expect(storage.shellCache.has(third.environmentId)).toBe(true);
          expect(storage.ownedDataCleared).toEqual([third.environmentId]);
        }),
      ),
    );

    it.effect("starts a rejoin clean when it arrives together with the departure", () =>
      world("rejoin", 3, (fleet) =>
        Effect.gen(function* () {
          const { inviter, second, third } = yield* settled(fleet);
          const { storage } = fleet.state;
          third.remove(third.subject);
          // The app is not connected to the second computer, so it hears of neither yet.
          second.admit(third, "second");
          yield* records(fleet.state).receive(inviter.fleetId!, third.items);
          yield* quiet;
          expect(storage.ownedDataCleared).toEqual([third.environmentId]);
          const entry = (yield* entriesOf(fleet.state)).get(third.environmentId);
          expect(entry === undefined ? undefined : fleetEnrollmentOfEntry(entry)).toBe(
            third.subject.enrollmentId,
          );
        }),
      ),
    );

    it.effect("hides everything once this app is removed, and deletes nothing", () =>
      world("app-removed", 3, (fleet) =>
        Effect.gen(function* () {
          const { inviter } = yield* settled(fleet);
          inviter.remove(yield* appSubject(fleet.state));
          yield* awaitRef(fleet.state.registry().entries, (entries) => entries.size === 0);
          yield* quiet;
          expect(fleet.state.storage.targetsByEnv.size).toBe(3);
          expect(fleet.state.storage.ownedDataCleared).toEqual([]);
        }),
      ),
    );

    it.effect("signs out on this device alone, and finishes a sign-out that stopped halfway", () =>
      world("sign-out", 3, (fleet) =>
        Effect.gen(function* () {
          const { inviter } = yield* settled(fleet);
          yield* records(fleet.state).beginSignOut(inviter.fleetId!);
          yield* fleet.state.restart();
          yield* awaitRef(fleet.state.registry().entries, (entries) => entries.size === 0);
          yield* awaitRef(records(fleet.state).fleets, (fleets) => fleets.size === 0);
          yield* quiet;
          expect(fleet.device).toMatchObject({ key: null, document: null });
          expect(fleet.state.storage.targetsByEnv.size).toBe(0);
          expect(fleet.state.storage.credentials.size).toBe(0);
        }),
      ),
    );
  });

  describe("carrying records", () => {
    it.effect("follows one computer however many are connected", () =>
      world("ten", 10, (fleet) =>
        Effect.gen(function* () {
          const [inviter, ...others] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create();
          for (const other of others) inviter.admit(other);
          yield* pair(fleet, invitationTo(inviter));
          for (const other of others) {
            yield* awaitEntry(fleet.state, other.environmentId, (entry) => entry !== undefined);
            yield* fleet.state.registry().setEnabled(other.environmentId, true);
            yield* connected(fleet.state, other.environmentId);
          }
          yield* quiet;
          const active = () =>
            fleet.computers.map(({ activeSubscriptions }) => activeSubscriptions);
          expect(active().reduce((sum, count) => sum + count, 0)).toBe(1);
          expect(inviter.activeSubscriptions).toBe(1);

          inviter.host.endpointBehavior().httpNetworkError = true;
          inviter.host.dropSockets();
          yield* quiet;
          expect(active().reduce((sum, count) => sum + count, 0)).toBe(1);
          expect(inviter.activeSubscriptions).toBe(0);
        }),
      ),
    );

    it.effect("compares with another computer on each return, even when the first is fine", () =>
      world("rotation", 2, (fleet) =>
        Effect.gen(function* () {
          const [inviter, second] = fleet.computers as [FakeFleetComputer, FakeFleetComputer];
          inviter.create().admit(second);
          yield* pair(fleet, invitationTo(inviter));
          yield* awaitEntry(fleet.state, second.environmentId, (entry) => entry !== undefined);
          yield* fleet.state.registry().setEnabled(second.environmentId, true);
          yield* connected(fleet.state, second.environmentId);
          yield* awaitDigest(fleet.state, inviter);
          yield* quiet;
          const before = second.exchanges;
          second.announce("Only the second knows");
          yield* fleet.state.platform.emitWakeup("application-active");
          yield* awaitRef(records(fleet.state).fleets, (fleets) =>
            [...(fleets.get(inviter.fleetId!)?.profiles.values() ?? [])].some(
              ({ body }) => body.label === "Only the second knows",
            ),
          );
          yield* quiet;
          expect(second.exchanges).toBeGreaterThan(before);
          expect(second.subscriptions).toBe(0);
          // The first computer got it from the app.
          expect(inviter.digest).toBe(second.digest);
        }),
      ),
    );

    it.effect("carries a join and a removal between two computers that never meet", () =>
      world("carry", 3, (fleet) =>
        Effect.gen(function* () {
          const [laptop, desktop, mini] = fleet.computers as [
            FakeFleetComputer,
            FakeFleetComputer,
            FakeFleetComputer,
          ];
          const sleep = Effect.fn("FleetStory.sleep")(function* (computer: FakeFleetComputer) {
            computer.host.endpointBehavior().httpNetworkError = true;
            computer.host.dropSockets();
            yield* fleet.state.awaitState(
              computer.environmentId,
              ({ phase }) => phase !== "connected",
            );
          });
          const wake = Effect.fn("FleetStory.wake")(function* (computer: FakeFleetComputer) {
            computer.host.endpointBehavior().httpNetworkError = false;
            yield* fleet.state.registry().retryNow(computer.environmentId);
            yield* connected(fleet.state, computer.environmentId);
            yield* awaitDigest(fleet.state, computer);
          });
          laptop.create().admit(desktop);
          yield* pair(fleet, invitationTo(laptop));
          yield* awaitEntry(fleet.state, desktop.environmentId, (entry) => entry !== undefined);
          yield* awaitDigest(fleet.state, laptop);
          // While the desktop sleeps, the laptop lets the mini in.
          laptop.admit(mini);
          yield* awaitDigest(fleet.state, laptop);
          yield* sleep(laptop);

          yield* fleet.state.registry().setEnabled(desktop.environmentId, true);
          yield* wake(desktop);
          expect(desktop.statusOf(mini.subject)).toBe("active");
          // The desktop removes another app while the laptop sleeps.
          desktop.remove(mini.subject);
          yield* awaitDigest(fleet.state, desktop);
          yield* sleep(desktop);

          yield* wake(laptop);
          expect(laptop.statusOf(mini.subject)).toBe("removed");
          expect(laptop.digest).toBe(desktop.digest);
        }),
      ),
    );

    it.effect("asks for nothing at all outside a fleet", () =>
      world("no-fleet", 1, (fleet) =>
        Effect.gen(function* () {
          const [host] = fleet.computers;
          yield* pair(
            fleet,
            buildPairingUrl(host!.host.httpBaseUrl, "limited", {
              environmentId: host!.environmentId,
            }),
          );
          yield* connected(fleet.state, host!.environmentId);
          yield* fleet.state.platform.emitWakeup("application-active");
          yield* quiet;
          expect(host!.fleetRequestCount).toBe(0);
          expect(host!.subscriptions).toBe(0);
          expect(fleet.device).toMatchObject({ key: null, document: null });
        }),
      ),
    );
  });
});
