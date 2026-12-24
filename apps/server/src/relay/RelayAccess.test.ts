import type { ManagedPolicyDocument } from "@supaterm/contracts/managedPolicy";
import {
  DEFAULT_IROH_RELAY_URLS,
  type RelayConnectionInfo,
  type RelayHostStatus,
} from "@supaterm/contracts/relay";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@supaterm/contracts/settings";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as RelayAccess from "./RelayAccess.ts";
import * as RelayIdentity from "./RelayIdentity.ts";

const makeFixture = Effect.fn("RelayAccessTest.fixture")(function* (
  policy?: ManagedPolicyDocument,
) {
  const settings = yield* SubscriptionRef.make(DEFAULT_SERVER_SETTINGS);
  const changes = yield* PubSub.unbounded<ServerSettings>();
  const secrets = new Map<string, Uint8Array>();
  const layerSecrets = Layer.succeed(ServerSecretStore.ServerSecretStore, {
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
    getOrCreateRandom: (name, size) =>
      Effect.sync(() => {
        const secret = secrets.get(name) ?? new Uint8Array(size).fill(1);
        secrets.set(name, secret);
        return secret;
      }),
    set: (name, value) =>
      Effect.sync(() => {
        secrets.set(name, value);
      }),
    create: (name, value) =>
      Effect.sync(() => {
        secrets.set(name, value);
      }),
    remove: (name) =>
      Effect.sync(() => {
        secrets.delete(name);
      }),
  });
  const irohRuns = yield* Queue.unbounded<{
    readonly relayUrls: ReadonlyArray<string>;
    readonly report: (event: IrohHost.IrohHostEvent) => Effect.Effect<void>;
    readonly stopped: Promise<void>;
  }>();
  const layerIroh = Layer.succeed(
    IrohHost.IrohHost,
    IrohHost.IrohHost.of({
      run: ({ relayUrls, report }) =>
        Effect.gen(function* () {
          const stopped = Promise.withResolvers<void>();
          yield* Queue.offer(irohRuns, { relayUrls, report, stopped: stopped.promise });
          return yield* Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(stopped.resolve)));
        }),
      offerPairing: () => Effect.die("unused"),
    }),
  );
  const layer = RelayAccess.layer.pipe(
    Layer.provide(layerIroh),
    Layer.provide(RelayIdentity.layer.pipe(Layer.provide(layerSecrets))),
    Layer.provide(
      Layer.mock(ServerSettingsService.ServerSettingsService, {
        getSettings: SubscriptionRef.get(settings),
        subscribeChanges: PubSub.subscribe(changes).pipe(Effect.map(Stream.fromSubscription)),
      }),
    ),
    Layer.provide(ManagedPolicy.layerTest(policy)),
  );
  const setEnabled = (enabled: boolean) =>
    SubscriptionRef.updateAndGet(settings, (value) => ({
      ...value,
      publicRelayEnabled: enabled,
    })).pipe(Effect.flatMap((value) => PubSub.publish(changes, value)));
  const setIrohRelayUrls = (irohRelayUrls: ReadonlyArray<string>) =>
    SubscriptionRef.updateAndGet(settings, (value) => ({ ...value, irohRelayUrls })).pipe(
      Effect.flatMap((value) => PubSub.publish(changes, value)),
    );
  return { settings, secrets, layer, setEnabled, setIrohRelayUrls, irohRuns };
});
const fixture = makeFixture();
const awaitState = (service: RelayAccess.RelayAccess["Service"], state: RelayHostStatus["state"]) =>
  service.status.pipe(
    Stream.filter((value) => value.state === state),
    Stream.runHead,
  );
const HOME = DEFAULT_IROH_RELAY_URLS[1]!;
const connected = { _tag: "Relay", connected: true, url: HOME } as const;
const disconnected = { ...connected, connected: false } as const;

it.effect("stays idle by default without creating an identity when started or toggled", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      yield* awaitState(service, "idle");
      expect(yield* service.advertisement).toEqual({});
      yield* test.setEnabled(false);
      yield* awaitState(service, "off");
      yield* test.setEnabled(true);
      yield* awaitState(service, "idle");
      expect(test.secrets.size).toBe(0);
      expect(yield* Queue.size(test.irohRuns)).toBe(0);
    }).pipe(Effect.provide(test.layer));
  }),
);

it.effect("shares one activation and waits for the relay before returning an address", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    const run = yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      const first = yield* service.prepare.pipe(Effect.forkChild);
      const run = yield* Queue.take(test.irohRuns);
      const second = yield* service.prepare.pipe(Effect.forkChild);
      expect(first.pollUnsafe()).toBeUndefined();
      expect(test.secrets.has("relay-identity")).toBe(true);
      yield* run.report(connected);
      const result = yield* Fiber.join(first);
      expect(yield* Fiber.join(second)).toEqual(result);
      expect(result.irohRelayUrls).toEqual(DEFAULT_IROH_RELAY_URLS);
      expect(yield* service.prepare).toEqual(result);
      expect(yield* Queue.size(test.irohRuns)).toBe(0);
      return run;
    }).pipe(Effect.provide(test.layer), Effect.scoped);
    yield* Effect.promise(() => run.stopped);
  }),
);

it.effect("reconnects an activated host after restart and disable/re-enable", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    test.secrets.set("relay-identity", new Uint8Array(32).fill(2));
    const run = Effect.scoped(
      Effect.gen(function* () {
        const service = yield* RelayAccess.RelayAccess;
        yield* service.start;
        yield* awaitState(service, "connecting");
        expect(yield* service.advertisement).toHaveProperty("relayEndpoint");
        const first = yield* Queue.take(test.irohRuns);
        yield* test.setEnabled(false);
        yield* awaitState(service, "off");
        yield* Effect.promise(() => first.stopped);
        expect(yield* service.advertisement).toEqual({});
        yield* test.setEnabled(true);
        yield* Queue.take(test.irohRuns);
      }).pipe(Effect.provide(test.layer)),
    );
    yield* run;
    yield* run;
  }),
);

it.effect("stays advertised at its last home relay while it reconnects or changes relay", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    test.secrets.set("relay-identity", new Uint8Array(32).fill(2));
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      const run = yield* Queue.take(test.irohRuns);
      const advertised = yield* service.advertisement;
      expect(advertised.irohRelayUrls).toEqual(DEFAULT_IROH_RELAY_URLS);
      yield* run.report(connected);
      yield* run.report({ _tag: "DirectAddrs", addrs: ["192.168.1.20:3773"] });
      const endpoints = {
        address: advertised.relayEndpoint,
        addrs: ["192.168.1.20:3773"],
        homeRelayUrl: HOME,
      };
      expect(yield* service.irohEndpoint).toEqual(endpoints);
      yield* run.report(disconnected);
      yield* awaitState(service, "connecting");
      expect(yield* service.irohEndpoint).toEqual(endpoints);
      const waiting = yield* service.prepare.pipe(Effect.forkChild);
      const homeRelayUrl = DEFAULT_IROH_RELAY_URLS[0]!;
      yield* run.report({ ...connected, url: homeRelayUrl });
      yield* Fiber.join(waiting);
      expect(yield* service.irohEndpoint).toEqual({ ...endpoints, homeRelayUrl });
      yield* run.report({ ...connected, url: "https://elsewhere.example/" });
      expect(yield* service.irohEndpoint).toEqual({ ...endpoints, homeRelayUrl });
      yield* run.report({ _tag: "Stopped" });
      expect(yield* service.advertisement).toEqual(advertised);
    }).pipe(Effect.provide(test.layer), Effect.scoped);
  }),
);

it.effect("stops for another host with its key until the relay is turned off and on", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    test.secrets.set("relay-identity", new Uint8Array(32).fill(3));
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      const ended = yield* Queue.take(test.irohRuns);
      yield* ended.report(connected);
      yield* ended.report({ _tag: "Duplicate" });
      yield* awaitState(service, "superseded");
      expect(yield* service.irohEndpoint).toBeNull();
      yield* ended.report(connected);
      expect((yield* service.prepare.pipe(Effect.flip)).reason).toBe("superseded");
      yield* test.setEnabled(false);
      yield* test.setEnabled(true);
      const run = yield* Queue.take(test.irohRuns);
      yield* ended.report(connected);
      yield* awaitState(service, "connecting");
      yield* run.report(connected);
      expect(yield* service.prepare).toHaveProperty("relayEndpoint");
    }).pipe(Effect.provide(test.layer), Effect.scoped);
  }),
);

it.effect("moves to the relays its settings name", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    test.secrets.set("relay-identity", new Uint8Array(32).fill(2));
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      const advertisements = yield* Queue.unbounded<RelayConnectionInfo | null>();
      yield* service.advertisements.pipe(
        Stream.runForEach((value) => Queue.offer(advertisements, value)),
        Effect.forkChild,
      );
      expect(yield* Queue.take(advertisements)).toBeNull();
      yield* service.start;
      const first = yield* Queue.take(advertisements);
      expect(first?.irohRelayUrls).toEqual(DEFAULT_IROH_RELAY_URLS);
      const shared = yield* Queue.take(test.irohRuns);
      const own = ["https://iroh.example/", "https://other.example/"];
      yield* test.setIrohRelayUrls(["https://iroh.example", "https://other.example"]);
      yield* Effect.promise(() => shared.stopped);
      expect((yield* Queue.take(test.irohRuns)).relayUrls).toEqual(own);
      expect(yield* Queue.take(advertisements)).toEqual({ ...first, irohRelayUrls: own });
      yield* test.setIrohRelayUrls(own);
      yield* test.setEnabled(false);
      expect(yield* Queue.take(advertisements)).toBeNull();
      expect(yield* Queue.size(test.irohRuns)).toBe(0);
    }).pipe(Effect.provide(test.layer), Effect.scoped);
  }),
);

it.effect("fails a waiting preparation when the relay is turned off or cannot run", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      const off = yield* service.prepare.pipe(Effect.flip, Effect.forkChild);
      yield* Queue.take(test.irohRuns);
      yield* test.setEnabled(false);
      expect((yield* Fiber.join(off)).reason).toBe("off");
      yield* test.setEnabled(true);
      const unavailable = yield* service.prepare.pipe(Effect.flip, Effect.forkChild);
      yield* (yield* Queue.take(test.irohRuns)).report({ _tag: "Unavailable" });
      expect((yield* Fiber.join(unavailable)).reason).toBe("unavailable");
    }).pipe(Effect.provide(test.layer), Effect.scoped);
  }),
);

it.effect("times out and permits a later retry", () =>
  Effect.gen(function* () {
    const test = yield* fixture;
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      const pending = yield* service.prepare.pipe(Effect.flip, Effect.forkChild);
      const run = yield* Queue.take(test.irohRuns);
      yield* TestClock.adjust("20 seconds");
      expect((yield* Fiber.join(pending)).reason).toBe("timeout");
      yield* run.report(connected);
      expect(yield* service.prepare).toHaveProperty("relayEndpoint");
    }).pipe(Effect.provide(test.layer), Effect.scoped);
  }),
);

it.effect.each([
  { settings: { publicRelayEnabled: false }, reason: "off" },
  { settings: { irohRelayUrls: ["wss://relay.invalid"] }, reason: "invalid-url" },
])("rejects unavailable settings without activating (%#)", ({ settings, reason }) =>
  Effect.gen(function* () {
    const test = yield* fixture;
    yield* SubscriptionRef.update(test.settings, (value) => ({ ...value, ...settings }));
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      expect((yield* service.prepare.pipe(Effect.flip)).reason).toBe(reason);
      expect(test.secrets.size).toBe(0);
      expect(yield* Queue.size(test.irohRuns)).toBe(0);
    }).pipe(Effect.provide(test.layer));
  }),
);

it.effect.each([
  { relay: false } satisfies NonNullable<ManagedPolicyDocument["limits"]>,
  { clients: ["desktop", "local-browser"] } satisfies NonNullable<ManagedPolicyDocument["limits"]>,
])("stays off and refuses relay pairing when the policy does not allow it (%#)", (limits) =>
  Effect.gen(function* () {
    const test = yield* makeFixture({ schemaVersion: 1, organization: "Example Corp", limits });
    test.secrets.set("relay-identity", new Uint8Array(32).fill(4));
    yield* Effect.gen(function* () {
      const service = yield* RelayAccess.RelayAccess;
      yield* service.start;
      yield* test.setEnabled(true);
      yield* awaitState(service, "off");
      const refused = yield* service.prepare.pipe(Effect.flip);
      expect(refused.reason).toBe("managed-policy");
      expect(refused.message).toBe(
        "Example Corp's policy does not allow the Encrypted Relay, so this server cannot create relay pairing links.",
      );
      expect(yield* service.advertisement).toEqual({});
      expect(yield* Queue.size(test.irohRuns)).toBe(0);
    }).pipe(Effect.provide(test.layer));
  }),
);
