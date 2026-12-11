import {
  effectiveIrohRelayUrl,
  normalizeRelayServerUrl,
  relayAdvertisementFrom,
  RelayPreparationError,
  type RelayConnectionInfo,
  type RelayHostStatus,
  type ServerIrohEndpoints,
  type ServerSettings,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as RelayIdentity from "./RelayIdentity.ts";
import { RelayIngress } from "./RelayIngress.ts";
import { type RelayHostState as TransportState, startRelayTransport } from "./transport.ts";

const isRelayPreparationError = Schema.is(RelayPreparationError);

export type IrohConnectionInfo = RelayConnectionInfo & { readonly irohRelayUrl: string };

const withoutIroh = ({ irohRelayUrl: _iroh, ...status }: RelayHostStatus): RelayHostStatus =>
  status;

export class RelayAccess extends Context.Service<
  RelayAccess,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly prepare: Effect.Effect<RelayConnectionInfo, RelayPreparationError>;
    /** Like `prepare`, and also waits until the host answers on the new transport. */
    readonly prepareIroh: Effect.Effect<IrohConnectionInfo, RelayPreparationError>;
    readonly status: Stream.Stream<RelayHostStatus>;
    readonly advertisements: Stream.Stream<RelayConnectionInfo | null>;
    readonly advertisement: Effect.Effect<
      Pick<RelayHostStatus, "relayEndpoint" | "relayUrl" | "irohRelayUrl">
    >;
    /** Addresses a paired client may try directly, once the host answers on the new transport. */
    readonly irohEndpoints: Stream.Stream<ServerIrohEndpoints | null>;
    readonly irohEndpoint: Effect.Effect<ServerIrohEndpoints | null>;
  }
>()("supaterm/relay/RelayAccess") {}

const make = Effect.gen(function* () {
  const identity = yield* RelayIdentity.RelayIdentity;
  const ingress = yield* RelayIngress;
  const irohHost = yield* IrohHost.IrohHost;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  // The policy is fixed for the server's life; without the relay, publicRelayEnabled has no effect.
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const isEnabled = (value: ServerSettings) => relayAllowed && value.publicRelayEnabled;
  const status = yield* SubscriptionRef.make<RelayHostStatus>({ state: "off" });
  const irohEndpoints = yield* SubscriptionRef.make<ServerIrohEndpoints | null>(null);
  const irohState = yield* SubscriptionRef.make<"off" | "starting" | "up" | "down">("off");
  const lock = yield* Semaphore.make(1);
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let running:
    | {
        readonly relayUrl: string;
        readonly irohRelayUrl: string | null;
        readonly generation: object;
        readonly stop: () => void;
      }
    | undefined;
  let started = false;
  let disposed = false;

  const stop = () => {
    const previous = running;
    running = undefined;
    previous?.stop();
  };
  // Another machine holds this identity, whichever transport noticed. Both stop,
  // and nothing the ended run reports afterwards counts.
  const supersede = Effect.fn("RelayAccess.supersede")(function* (
    ended: NonNullable<typeof running>,
    address: string,
    relayUrl: string,
  ) {
    yield* Effect.logWarning(
      "Encrypted Relay identity is active on another host; reconnect is stopped.",
    );
    ended.stop();
    running = { ...ended, generation: {}, stop: () => {} };
    yield* SubscriptionRef.set(irohState, "off");
    yield* SubscriptionRef.set(irohEndpoints, null);
    yield* SubscriptionRef.set(status, { state: "superseded", relayEndpoint: address, relayUrl });
  });
  const report = (state: TransportState, address: string, relayUrl: string, generation: object) => {
    if (state === "stopped") return;
    runFork(
      Effect.gen(function* () {
        if (running?.generation !== generation) return;
        if (state === "superseded") return yield* supersede(running, address, relayUrl);
        if (state === "registered")
          yield* Effect.logInfo("Encrypted Relay registered", { relayUrl });
        yield* SubscriptionRef.update(status, (previous) => ({
          state,
          relayEndpoint: address,
          relayUrl,
          ...(previous.irohRelayUrl === undefined ? {} : { irohRelayUrl: previous.irohRelayUrl }),
        }));
      }).pipe(lock.withPermit),
    );
  };
  // The new transport runs beside the legacy one under the same identity. It
  // shows up in the advertisement only while its relay connection is up, so a
  // client never prefers a transport the host cannot answer on.
  const reportIroh = Effect.fn("RelayAccess.reportIroh")(function* (
    event: IrohHost.IrohHostEvent,
    address: string,
    relayUrl: string,
    irohRelayUrl: string,
    generation: object,
  ) {
    if (running?.generation !== generation) return;
    switch (event._tag) {
      case "Relay":
        yield* SubscriptionRef.set(irohState, event.connected ? "up" : "starting");
        return yield* SubscriptionRef.update(status, (previous) =>
          event.connected ? { ...previous, irohRelayUrl } : withoutIroh(previous),
        );
      case "DirectAddrs":
        return yield* SubscriptionRef.set(irohEndpoints, { address, addrs: event.addrs });
      case "Stopped":
        yield* SubscriptionRef.set(irohState, "down");
        yield* SubscriptionRef.set(irohEndpoints, null);
        return yield* SubscriptionRef.update(status, withoutIroh);
      case "Duplicate":
        return yield* supersede(running, address, relayUrl);
    }
  }, lock.withPermit);
  const reconcile = Effect.fn("RelayAccess.reconcile")(
    function* (activate: boolean) {
      if (disposed) return yield* new RelayPreparationError({ reason: "unavailable" });
      const value = yield* settings.getSettings;
      const relayUrl = isEnabled(value) ? normalizeRelayServerUrl(value.publicRelayUrl) : null;
      const irohRelayUrl = isEnabled(value) ? effectiveIrohRelayUrl(value) : null;
      if (
        running !== undefined &&
        running.relayUrl === relayUrl &&
        running.irohRelayUrl === irohRelayUrl
      )
        return;
      stop();
      yield* SubscriptionRef.set(irohState, "off");
      yield* SubscriptionRef.set(irohEndpoints, null);
      if (!isEnabled(value)) return yield* SubscriptionRef.set(status, { state: "off" });
      if (relayUrl === null) return yield* SubscriptionRef.set(status, { state: "invalid-url" });
      const existing = yield* identity.existing;
      if (!activate && Option.isNone(existing))
        return yield* SubscriptionRef.set(status, { state: "idle" });
      const { secret, address } = Option.isSome(existing) ? existing.value : yield* identity.get;
      const generation = {};
      const stopLegacy = startRelayTransport({
        secret,
        relayUrl,
        acceptStream: (stream) => ingress.accept(stream, { transport: "relay" }),
        onStatus: (state) => report(state, address, relayUrl, generation),
      });
      if (irohRelayUrl !== null) yield* SubscriptionRef.set(irohState, "starting");
      const iroh =
        irohRelayUrl === null
          ? undefined
          : runFork(
              irohHost.run({
                secret,
                relayUrl: irohRelayUrl,
                report: (event) => reportIroh(event, address, relayUrl, irohRelayUrl, generation),
              }),
            );
      running = {
        relayUrl,
        irohRelayUrl,
        generation,
        stop: () => {
          stopLegacy();
          if (iroh !== undefined) runFork(Fiber.interrupt(iroh));
        },
      };
      yield* SubscriptionRef.set(status, { state: "connecting", relayEndpoint: address, relayUrl });
    },
    lock.withPermit,
    Effect.mapError((cause) =>
      isRelayPreparationError(cause)
        ? cause
        : new RelayPreparationError({ reason: "unavailable", cause }),
    ),
  );
  const prepare = Effect.gen(function* () {
    if (!relayAllowed) {
      return yield* new RelayPreparationError({
        reason: "managed-policy",
        detail: ManagedLimits.refuseRelay(
          policy,
          "so this server cannot create relay pairing links",
        ).message,
      });
    }
    yield* reconcile(true);
    return yield* SubscriptionRef.changes(status).pipe(
      Stream.filter((value) => value.state !== "connecting" && value.state !== "idle"),
      Stream.runHead,
      Effect.flatMap((result) => {
        if (Option.isNone(result))
          return Effect.fail(new RelayPreparationError({ reason: "unavailable" }));
        const value = result.value;
        const prepared = value.state === "registered" ? relayAdvertisementFrom(value) : null;
        if (prepared !== null) return Effect.succeed(prepared);
        return Effect.fail(
          new RelayPreparationError({
            reason:
              value.state === "off" || value.state === "invalid-url" || value.state === "superseded"
                ? value.state
                : "unavailable",
          }),
        );
      }),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new RelayPreparationError({ reason: "timeout" })),
      }),
    );
  });
  const prepareIroh = Effect.gen(function* () {
    yield* prepare;
    const state = yield* SubscriptionRef.changes(irohState).pipe(
      Stream.filter((value) => value !== "starting"),
      Stream.runHead,
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new RelayPreparationError({ reason: "timeout" })),
      }),
    );
    const prepared = relayAdvertisementFrom(yield* SubscriptionRef.get(status));
    const irohRelayUrl = prepared?.irohRelayUrl;
    if (!Option.contains(state, "up") || prepared === null || irohRelayUrl === undefined)
      return yield* new RelayPreparationError({ reason: "unavailable" });
    return { ...prepared, irohRelayUrl };
  });
  const start = Effect.gen(function* () {
    if (started) return;
    started = true;
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        disposed = true;
        stop();
        yield* SubscriptionRef.set(status, { state: "off" });
      }).pipe(lock.withPermit),
    );
    const changes = yield* settings.subscribeChanges;
    const recover = Effect.catch((error: RelayPreparationError) =>
      Effect.logWarning("Encrypted Relay could not start", { error }).pipe(
        Effect.andThen(SubscriptionRef.set(status, { state: "off" })),
      ),
    );
    const refresh = Effect.fnUntraced(function* (value: ServerSettings) {
      if (!isEnabled(value))
        yield* Effect.gen(function* () {
          stop();
          yield* SubscriptionRef.set(status, { state: "off" });
        }).pipe(lock.withPermit);
      yield* reconcile(false);
    }, recover);
    yield* reconcile(false).pipe(recover);
    yield* changes.pipe(Stream.runForEach(refresh), Effect.forkScoped);
  });

  return RelayAccess.of({
    start,
    prepare,
    prepareIroh,
    status: SubscriptionRef.changes(status),
    advertisements: SubscriptionRef.changes(status).pipe(
      Stream.map(relayAdvertisementFrom),
      Stream.changesWith<RelayConnectionInfo | null>(Equal.equals),
    ),
    advertisement: SubscriptionRef.get(status).pipe(
      Effect.map((value) => relayAdvertisementFrom(value) ?? {}),
    ),
    irohEndpoints: SubscriptionRef.changes(irohEndpoints).pipe(
      Stream.changesWith<ServerIrohEndpoints | null>(Equal.equals),
    ),
    irohEndpoint: SubscriptionRef.get(irohEndpoints),
  });
});

export const layer = Layer.effect(RelayAccess, make);
