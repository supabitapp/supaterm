// @effect-diagnostics nodeBuiltinImport:off - names each thing the helper holds with a random id.
import * as NodeCrypto from "node:crypto";
import { PairingCodeClaimFailure, type PairingCodeStatus } from "@supaterm/contracts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { constant } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Ndjson from "effect/encoding/Ndjson";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { helperEnvironment } from "../process/helperEnvironment.ts";
import * as IrohBinary from "./IrohBinary.ts";
import { IrohRelay } from "./IrohRelay.ts";
import {
  type HelperClaimStatus,
  HelperCommand,
  HelperEvent,
  IROH_PROTOCOL_VERSION,
} from "./protocol.ts";

const RELAY_QUIC_PORT = 7842;
const OPEN_TIMEOUT = Duration.seconds(15);
// The helper gives up on its own first: ten seconds to find the device, thirty to prove the code.
const CLAIM_TIMEOUT = Duration.seconds(60);
const MAX_RESTART_DELAY_MS = 60_000;

export interface IrohHostConfig {
  readonly secret: Uint8Array;
  readonly ingressAddress: string;
  readonly ingressSecret: string;
}

export class IrohGatewayError extends Schema.TaggedError<IrohGatewayError>()(
  "IrohGatewayError",
  {},
) {
  override get message(): string {
    return "iroh is off on this machine.";
  }
}

export class IrohClaimError extends Schema.TaggedError<IrohClaimError>()("IrohClaimError", {
  reason: PairingCodeClaimFailure,
}) {
  override get message(): string {
    return "The pairing code could not be claimed.";
  }
}

class HelperExited extends Schema.TaggedError<HelperExited>()("HelperExited", {
  message: Schema.String,
}) {}

export interface IrohTarget {
  readonly endpointId: string;
  /** The relay the host answers on, which need not be this machine's own. */
  readonly relayUrl: string;
  /** The Host a client names when it connects through the gateway. */
  readonly authority: string;
}

export interface IrohGateway {
  /** The loopback port that reaches the host now, or nothing while the helper is down. */
  readonly port: () => number | undefined;
}

interface Gateway extends IrohTarget {
  forwardTo: number | undefined;
  readonly listening: Deferred.Deferred<void>;
  readonly report: (via: TunnelVia | undefined) => void;
}

interface Offer {
  readonly payload: string;
  readonly statuses: Queue.Queue<PairingCodeStatus>;
  ended: boolean;
}

interface Claim {
  readonly code: string;
  readonly outcome: Deferred.Deferred<HelperClaimStatus>;
}

const UNAVAILABLE: PairingCodeStatus = { state: "ended", reason: "unavailable" };

export class IrohNode extends Context.Service<
  IrohNode,
  {
    /** Whether this machine has the helper. A relay still has to be set before anything connects. */
    readonly available: boolean;
    /** Whether this machine reaches others over iroh now: it has the helper and a relay is set. */
    readonly on: Effect.Effect<boolean>;
    /** Accepts connections for this identity and hands them to the ingress. */
    readonly serve: (host: IrohHostConfig) => Effect.Effect<void>;
    readonly unserve: Effect.Effect<void>;
    /**
     * Listens for connections to carry to `target` until the scope closes, and reports how it is
     * connected. The helper dials when a connection first needs it, and checks each one names
     * `target.authority`, so the caller owns that address.
     */
    readonly open: (
      target: IrohTarget,
      report: (via: TunnelVia | undefined) => void,
    ) => Effect.Effect<IrohGateway, IrohGatewayError, Scope.Scope>;
    /**
     * Puts `payload` behind a one-time code for as long as the stream is read. It reports the
     * code once another device can find it, then how the code ended.
     */
    readonly offer: (payload: string) => Stream.Stream<PairingCodeStatus>;
    /** Fetches what the device showing `code` put on offer. */
    readonly claim: (code: string) => Effect.Effect<string, IrohClaimError>;
  }
>()("supaterm/iroh/IrohNode") {}

const off = IrohNode.of({
  available: false,
  on: Effect.succeed(false),
  serve: constant(Effect.void),
  unserve: Effect.void,
  open: constant(Effect.fail(new IrohGatewayError())),
  offer: constant(Stream.make(UNAVAILABLE)),
  claim: constant(Effect.fail(new IrohClaimError({ reason: "unavailable" }))),
});

function restartDelayMs(attempt: number): number {
  return Math.min(MAX_RESTART_DELAY_MS, 1_000 * 2 ** attempt);
}

const sameHost = (left: Option.Option<IrohHostConfig>, right: Option.Option<IrohHostConfig>) =>
  Option.isNone(left) || Option.isNone(right)
    ? Option.isNone(left) && Option.isNone(right)
    : left.value.ingressAddress === right.value.ingressAddress &&
      left.value.ingressSecret === right.value.ingressSecret &&
      Buffer.compare(left.value.secret, right.value.secret) === 0;

export const make = Effect.gen(function* () {
  const binary = yield* IrohBinary.IrohBinary;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const environment = yield* HostProcess.Environment;
  const scope = yield* Effect.scope;
  const relay = yield* IrohRelay;
  const executable = yield* binary.resolve;
  if (Option.isNone(executable)) return off;
  const direct = environment.SUPATERM_IROH_DIRECT !== "0";
  const verbose = environment.SUPATERM_IROH_VERBOSE === "1";

  const host = yield* SubscriptionRef.make(Option.none<IrohHostConfig>());
  const gateways = new Map<string, Gateway>();
  const offers = new Map<string, Offer>();
  const claims = new Map<string, Claim>();
  const lock = yield* Semaphore.make(1);
  let write: ((command: HelperCommand) => Effect.Effect<void>) | undefined;
  let started = false;

  const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(HelperCommand));
  const decodeEvent = Schema.decodeUnknownEffect(HelperEvent);

  const openCommand = (id: string, gateway: Gateway): HelperCommand => ({
    version: IROH_PROTOCOL_VERSION,
    type: "open",
    id,
    endpointId: gateway.endpointId,
    relayUrl: gateway.relayUrl,
    authority: gateway.authority,
  });
  const offerCommand = (id: string, offer: Offer): HelperCommand => ({
    version: IROH_PROTOCOL_VERSION,
    type: "offer",
    id,
    payload: offer.payload,
  });
  const claimCommand = (id: string, claim: Claim): HelperCommand => ({
    version: IROH_PROTOCOL_VERSION,
    type: "claim",
    id,
    code: claim.code,
  });

  /** Keeps `entry` alive in the helper until the scope closes, across helper restarts. */
  const hold = <Entry>(
    held: Map<string, Entry>,
    id: string,
    entry: Entry,
    command: (id: string, entry: Entry) => HelperCommand,
  ) =>
    Effect.acquireRelease(
      Effect.gen(function* () {
        held.set(id, entry);
        if (write !== undefined) yield* write(command(id, entry));
      }).pipe(lock.withPermit),
      () =>
        Effect.gen(function* () {
          held.delete(id);
          if (write !== undefined) {
            yield* write({ version: IROH_PROTOCOL_VERSION, type: "close", id });
          }
        }).pipe(lock.withPermit),
    );

  const runOnce = Effect.fn("IrohNode.runOnce")(function* (
    executable: string,
    relayUrl: string,
    hostConfig: Option.Option<IrohHostConfig>,
    onRunning: Effect.Effect<void>,
  ) {
    const handle = yield* Effect.acquireRelease(
      spawner.spawn(
        ChildProcess.make(executable, [], {
          env: helperEnvironment(environment),
          stdin: { stream: "pipe", endOnDone: false },
          stdout: "pipe",
          stderr: "pipe",
          killSignal: "SIGTERM",
          forceKillAfter: Duration.seconds(3),
        }),
      ),
      (child) => child.kill().pipe(Effect.ignore),
    ).pipe(
      Effect.mapError(() => new HelperExited({ message: "The iroh helper could not start." })),
    );
    const writeLock = yield* Semaphore.make(1);
    const send = (command: HelperCommand) =>
      encodeCommand(command).pipe(
        Effect.flatMap((line) =>
          Stream.run(Stream.encodeText(Stream.make(`${line}\n`)), handle.stdin),
        ),
        Effect.ignore,
        writeLock.withPermit,
      );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        write = undefined;
        for (const gateway of gateways.values()) {
          gateway.forwardTo = undefined;
          gateway.report(undefined);
        }
      }).pipe(lock.withPermit),
    );
    yield* handle.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) =>
        verbose ? Effect.logDebug("iroh helper", { line }) : Effect.void,
      ),
      Effect.ignore,
      Effect.forkScoped,
    );

    let relayConnected = false;
    const handleEvent = (event: HelperEvent) => {
      switch (event.type) {
        case "hello":
          return Effect.gen(function* () {
            yield* send({
              version: IROH_PROTOCOL_VERSION,
              type: "start",
              relays: [{ url: relayUrl, quicPort: RELAY_QUIC_PORT }],
              direct,
              host: Option.match(hostConfig, {
                onNone: () => null,
                onSome: (config) => ({
                  secretKey: Buffer.from(config.secret).toString("base64url"),
                  ingressAddress: config.ingressAddress,
                  ingressSecret: config.ingressSecret,
                }),
              }),
              verbose,
            });
            for (const [id, gateway] of gateways) yield* send(openCommand(id, gateway));
            for (const [id, offer] of offers) {
              if (!offer.ended) yield* send(offerCommand(id, offer));
            }
            for (const [id, claim] of claims) yield* send(claimCommand(id, claim));
            write = send;
          }).pipe(lock.withPermit);
        case "status": {
          if (event.status.state !== "running") return Effect.void;
          const connected = event.status.relays.some((relay) => relay.connected);
          const changed = connected !== relayConnected;
          relayConnected = connected;
          return onRunning.pipe(
            Effect.andThen(
              changed
                ? Effect.logInfo(connected ? "iroh relay connected" : "iroh relay disconnected", {
                    endpointId: event.status.endpointId,
                  })
                : Effect.void,
            ),
          );
        }
        case "gateway": {
          const gateway = gateways.get(event.id);
          if (gateway === undefined) return Effect.void;
          switch (event.gateway.state) {
            case "listening": {
              const origin = event.gateway.origin;
              return Effect.sync(() => {
                gateway.forwardTo = Number(new URL(origin).port);
                Deferred.doneUnsafe(gateway.listening, Effect.void);
              });
            }
            case "connected": {
              const via = event.gateway.via;
              return Effect.sync(() => gateway.report(via));
            }
            case "disconnected":
              return Effect.sync(() => gateway.report(undefined));
            case "closed":
              gateway.forwardTo = undefined;
              return Effect.logWarning("iroh gateway closed while it was still in use");
          }
        }
        case "offer": {
          const offer = offers.get(event.id);
          if (offer === undefined) return Effect.void;
          offer.ended = event.offer.state !== "waiting";
          return Queue.offer(offer.statuses, event.offer).pipe(Effect.asVoid);
        }
        case "claim": {
          const claim = claims.get(event.id);
          return claim === undefined
            ? Effect.void
            : Deferred.succeed(claim.outcome, event.claim).pipe(Effect.asVoid);
        }
        case "error":
          return Effect.logWarning("iroh helper reported a problem", {
            code: event.code,
            message: event.message,
          });
      }
    };

    const events = handle.stdout.pipe(
      Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
      Stream.mapEffect((value) => decodeEvent(value)),
      Stream.runForEach(handleEvent),
      Effect.mapError(
        () => new HelperExited({ message: "The iroh helper sent an unreadable message." }),
      ),
      Effect.andThen(Effect.fail(new HelperExited({ message: "The iroh helper stopped." }))),
    );
    const exited = handle.exitCode.pipe(
      Effect.mapError(() => new HelperExited({ message: "The iroh helper stopped." })),
      Effect.flatMap((code) =>
        Effect.fail(
          new HelperExited({ message: `The iroh helper exited with code ${Number(code)}.` }),
        ),
      ),
    );
    return yield* Effect.raceFirst(events, exited);
  }, Effect.scoped);

  const endOffers = Effect.gen(function* () {
    for (const offer of offers.values()) {
      if (offer.ended) continue;
      offer.ended = true;
      yield* Queue.offer(offer.statuses, UNAVAILABLE);
    }
  }).pipe(lock.withPermit);

  const supervise = Effect.gen(function* () {
    let attempt = 0;
    while (true) {
      const home = yield* SubscriptionRef.get(relay.url);
      if (Option.isNone(home)) {
        yield* endOffers;
        yield* SubscriptionRef.changes(relay.url).pipe(
          Stream.filter(Option.isSome),
          Stream.runHead,
        );
        continue;
      }
      const current = yield* SubscriptionRef.get(host);
      const reconfigured = Stream.merge(
        SubscriptionRef.changes(host).pipe(Stream.filter((next) => !sameHost(next, current))),
        SubscriptionRef.changes(relay.url).pipe(
          Stream.filter((next) => Option.getOrNull(next) !== home.value),
        ),
      ).pipe(Stream.runHead, Effect.as(Option.none<HelperExited>()));
      const failure = yield* Effect.raceFirst(
        runOnce(
          executable.value,
          home.value,
          current,
          Effect.sync(() => {
            attempt = 0;
          }),
        ).pipe(Effect.flip, Effect.asSome),
        reconfigured,
      );
      if (Option.isNone(failure)) continue;
      const delay = restartDelayMs(attempt);
      attempt += 1;
      yield* Effect.logWarning("iroh helper stopped; restarting", {
        message: failure.value.message,
        delayMs: delay,
      });
      yield* Effect.sleep(Duration.millis(delay));
    }
  });

  const ensureStarted = Effect.suspend(() => {
    if (started) return Effect.void;
    started = true;
    return supervise.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logError("iroh helper supervisor failed", { cause }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const serve = Effect.fn("IrohNode.serve")(function* (config: IrohHostConfig) {
    yield* SubscriptionRef.set(host, Option.some(config));
    yield* ensureStarted;
  });

  const isOff = SubscriptionRef.get(relay.url).pipe(Effect.map(Option.isNone));

  const open = Effect.fn("IrohNode.open")(function* (
    target: IrohTarget,
    report: (via: TunnelVia | undefined) => void,
  ) {
    if (yield* isOff) return yield* new IrohGatewayError();
    const gateway: Gateway = {
      ...target,
      forwardTo: undefined,
      listening: yield* Deferred.make<void>(),
      report,
    };
    yield* hold(gateways, NodeCrypto.randomUUID(), gateway, openCommand);
    yield* ensureStarted;
    yield* Deferred.await(gateway.listening).pipe(
      Effect.timeoutOrElse({
        duration: OPEN_TIMEOUT,
        orElse: () => Effect.fail(new IrohGatewayError()),
      }),
    );
    return { port: () => gateway.forwardTo } satisfies IrohGateway;
  });

  const offer = (payload: string) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (yield* isOff) return Stream.make(UNAVAILABLE);
        const entry: Offer = {
          payload,
          statuses: yield* Queue.unbounded<PairingCodeStatus>(),
          ended: false,
        };
        yield* hold(offers, NodeCrypto.randomUUID(), entry, offerCommand);
        yield* ensureStarted;
        return Stream.fromQueue(entry.statuses);
      }),
    );

  const claim = Effect.fn("IrohNode.claim")(function* (code: string) {
    if (yield* isOff) return yield* new IrohClaimError({ reason: "unavailable" });
    const entry: Claim = { code, outcome: yield* Deferred.make<HelperClaimStatus>() };
    yield* hold(claims, NodeCrypto.randomUUID(), entry, claimCommand);
    yield* ensureStarted;
    const status = yield* Deferred.await(entry.outcome).pipe(
      Effect.timeoutOrElse({
        duration: CLAIM_TIMEOUT,
        orElse: () => Effect.fail(new IrohClaimError({ reason: "unavailable" })),
      }),
    );
    return status.state === "received"
      ? status.payload
      : yield* new IrohClaimError({ reason: status.reason });
  }, Effect.scoped);

  return IrohNode.of({
    available: true,
    on: Effect.map(isOff, (off) => !off),
    serve,
    unserve: SubscriptionRef.set(host, Option.none()),
    open,
    offer,
    claim,
  });
});

export const layer = Layer.effect(IrohNode, make).pipe(Layer.provide(IrohBinary.layer));

export const layerOff = Layer.succeed(IrohNode, off);
