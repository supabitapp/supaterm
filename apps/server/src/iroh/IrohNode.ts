// @effect-diagnostics nodeBuiltinImport:off - holds the loopback listeners clients reach the helper through.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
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

export class IrohGatewayError extends Schema.TaggedError<IrohGatewayError>()("IrohGatewayError", {
  reason: Schema.Literals(["not-configured", "helper-missing", "listen", "timeout"]),
}) {
  override get message(): string {
    return "The iroh gateway could not open.";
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

interface Gateway {
  readonly endpointId: string;
  readonly front: Front;
  readonly ready: Deferred.Deferred<void>;
  readonly report: (via: TunnelVia | undefined) => void;
}

interface Front {
  readonly authority: string;
  /** Where the helper listens now, or nowhere while it is down. */
  forwardTo: number | undefined;
}

/**
 * A loopback listener that hands each connection to the helper's own. Clients keep the address
 * they were given while the helper restarts, so no other program can take it in between, and a
 * connection made while the helper is down is closed instead of reaching one.
 */
const openFront = Effect.acquireRelease(
  Effect.callback<
    {
      readonly front: Front;
      readonly server: NodeNet.Server;
      readonly sockets: Set<NodeNet.Socket>;
    },
    IrohGatewayError
  >((resume) => {
    const sockets = new Set<NodeNet.Socket>();
    const front: Front = { authority: "", forwardTo: undefined };
    const server = NodeNet.createServer({ allowHalfOpen: true, noDelay: true }, (client) => {
      if (front.forwardTo === undefined) return client.destroy();
      const helper = NodeNet.connect({
        port: front.forwardTo,
        host: "127.0.0.1",
        allowHalfOpen: true,
        noDelay: true,
      });
      for (const socket of [client, helper]) {
        sockets.add(socket);
        socket.on("error", () => undefined);
        socket.once("close", () => {
          sockets.delete(socket);
          client.destroy();
          helper.destroy();
        });
      }
      client.pipe(helper);
      helper.pipe(client);
    });
    server.once("error", () => resume(Effect.fail(new IrohGatewayError({ reason: "listen" }))));
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      resume(
        Effect.succeed({
          front: Object.assign(front, { authority: `127.0.0.1:${port}` }),
          server,
          sockets,
        }),
      );
    });
  }),
  ({ server, sockets }) =>
    Effect.sync(() => {
      server.close();
      for (const socket of sockets) socket.destroy();
    }),
).pipe(Effect.map(({ front }) => front));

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

/** Whether this process is set up to reach other machines over iroh. */
export const isConfigured = (environment: {
  readonly SUPATERM_IROH_RELAY_URL?: string | undefined;
}) => Boolean(environment.SUPATERM_IROH_RELAY_URL);

export class IrohNode extends Context.Service<
  IrohNode,
  {
    readonly configured: boolean;
    /** Accepts connections for this identity and hands them to the ingress. */
    readonly serve: (host: IrohHostConfig) => Effect.Effect<void>;
    readonly unserve: Effect.Effect<void>;
    /** Opens a loopback origin that reaches the host with this endpoint id, until the scope closes. */
    readonly open: (
      endpointId: string,
      report: (via: TunnelVia | undefined) => void,
    ) => Effect.Effect<string, IrohGatewayError, Scope.Scope>;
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
  configured: false,
  serve: constant(Effect.void),
  unserve: Effect.void,
  open: constant(Effect.fail(new IrohGatewayError({ reason: "not-configured" }))),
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
  const relayUrl = environment.SUPATERM_IROH_RELAY_URL;
  if (!relayUrl) return off;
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
    relayUrl,
    authority: gateway.front.authority,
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
          gateway.front.forwardTo = undefined;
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
                gateway.front.forwardTo = Number(new URL(origin).port);
                Deferred.doneUnsafe(gateway.ready, Effect.void);
              });
            }
            case "connected": {
              const via = event.gateway.via;
              return Effect.sync(() => gateway.report(via));
            }
            case "disconnected":
              return Effect.sync(() => gateway.report(undefined));
            case "closed":
              gateway.front.forwardTo = undefined;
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

  const supervise = Effect.gen(function* () {
    let attempt = 0;
    while (true) {
      const executable = yield* binary.resolve;
      if (Option.isNone(executable)) {
        yield* Effect.logWarning("The iroh helper is missing, so iroh connections stay off.");
        return yield* Effect.never;
      }
      const current = yield* SubscriptionRef.get(host);
      const reconfigured = SubscriptionRef.changes(host).pipe(
        Stream.filter((next) => !sameHost(next, current)),
        Stream.runHead,
        Effect.as(Option.none<HelperExited>()),
      );
      const failure = yield* Effect.raceFirst(
        runOnce(
          executable.value,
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

  const open = Effect.fn("IrohNode.open")(function* (
    endpointId: string,
    report: (via: TunnelVia | undefined) => void,
  ) {
    if (Option.isNone(yield* binary.resolve)) {
      return yield* new IrohGatewayError({ reason: "helper-missing" });
    }
    const id = NodeCrypto.randomUUID();
    const gateway: Gateway = {
      endpointId,
      front: yield* openFront,
      ready: yield* Deferred.make<void>(),
      report,
    };
    yield* hold(gateways, id, gateway, openCommand);
    yield* ensureStarted;
    yield* Deferred.await(gateway.ready).pipe(
      Effect.timeoutOrElse({
        duration: OPEN_TIMEOUT,
        orElse: () => Effect.fail(new IrohGatewayError({ reason: "timeout" })),
      }),
    );
    return `http://${gateway.front.authority}`;
  });

  const offer = (payload: string) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (Option.isNone(yield* binary.resolve)) return Stream.make(UNAVAILABLE);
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
    if (Option.isNone(yield* binary.resolve)) {
      return yield* new IrohClaimError({ reason: "unavailable" });
    }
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
    configured: true,
    serve,
    unserve: SubscriptionRef.set(host, Option.none()),
    open,
    offer,
    claim,
  });
});

export const layer = Layer.effect(IrohNode, make).pipe(Layer.provide(IrohBinary.layer));

export const layerOff = Layer.succeed(IrohNode, off);
