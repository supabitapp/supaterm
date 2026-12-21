import { AuthSessionId, EnvironmentId, RelayPreparationError } from "@supaterm/contracts";
import type { IrohOfferOutcome } from "@supaterm/shared/iroh/protocol";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "../auth/PairingGrantStore.ts";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as PairingWords from "./PairingWords.ts";
import * as RelayAccess from "./RelayAccess.ts";

const relayEndpoint = `https://${"ab".repeat(16)}.${"cd".repeat(16)}.relay.supaterm.alt/`;
const environmentId = EnvironmentId.make("5ac8b8ea-d13c-4aff-9fe3-19fec293989d");

const callerSessionId = AuthSessionId.make("session-caller");

const makeFixture = Effect.fn("PairingWordsTest.fixture")(function* (
  failure?: "offer" | "disconnected" | "revoked",
) {
  const callers: Array<AuthSessionId | undefined> = [];
  const offered: Array<{ readonly payload: string; readonly ttlMs: number }> = [];
  const revoked = yield* Deferred.make<string>();
  const cancelled = yield* Deferred.make<void>();
  const links = yield* PubSub.unbounded<PairingGrantStore.BootstrapCredentialChange>();
  const watching = yield* Deferred.make<void>();
  const outcome = Promise.withResolvers<IrohOfferOutcome>();
  const now = yield* DateTime.now;
  const resolve = () =>
    Effect.succeed([{ kind: "lan" as const, httpBaseUrl: "http://192.168.0.5:3773/" }]);
  const layer = PairingWords.layer.pipe(
    Layer.provide(
      Layer.succeed(DirectEndpoints.DirectEndpoints, { resolve, resolveAvailable: resolve }),
    ),
    Layer.provide(
      Layer.mock(RelayAccess.RelayAccess, {
        prepareIroh: Effect.void,
        irohConnection:
          failure === "disconnected"
            ? Effect.fail(new RelayPreparationError({ reason: "unavailable" }))
            : Effect.succeed({
                relayEndpoint,
                relayUrl: "wss://relay.supaterm.com",
                irohRelayUrls: ["https://iroh.supaterm.com/"] as const,
              }),
      }),
    ),
    Layer.provide(
      Layer.mock(EnvironmentAuth.EnvironmentAuth, {
        issuePairingCredential: (_input, caller?: AuthSessionId) =>
          Effect.sync(() => {
            callers.push(caller);
            return {
              id: "link-1",
              credential: "3FQYDZX6DL98",
              subject: "one-time-token:link-1",
              expiresAt: DateTime.add(now, { minutes: 5 }),
            };
          }),
        listPairingLinks: () =>
          Effect.succeed(
            failure === "revoked"
              ? []
              : [
                  {
                    id: "link-1",
                    subject: "one-time-token:link-1",
                    scopes: [],
                    createdAt: now,
                    expiresAt: DateTime.add(now, { minutes: 5 }),
                  },
                ],
          ),
        revokePairingLink: (id) => Deferred.succeed(revoked, id),
      }),
    ),
    Layer.provide(
      Layer.mock(PairingGrantStore.PairingGrantStore, {
        streamChanges: Stream.unwrap(
          PubSub.subscribe(links).pipe(
            Effect.tap(() => Deferred.succeed(watching, undefined)),
            Effect.map(Stream.fromSubscription),
          ),
        ),
      }),
    ),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(environmentId),
      }),
    ),
    Layer.provide(
      Layer.mock(IrohHost.IrohHost, {
        offerPairing: (input) =>
          failure === "offer"
            ? Effect.fail(new IrohHelper.IrohUnavailableError({ reason: "helper-failed" }))
            : Effect.sync(() => {
                offered.push(input);
                return {
                  words: "violin-garden-tiger-lamp",
                  outcome: outcome.promise,
                  cancel: () => Deferred.doneUnsafe(cancelled, Effect.void),
                };
              }),
      }),
    ),
  );
  return { layer, callers, offered, revoked, cancelled, links, watching, outcome };
});

it.effect("returns the same one-time link for scanning and for proving the words", () =>
  Effect.gen(function* () {
    const test = yield* makeFixture();
    const created = yield* PairingWords.PairingWords.pipe(
      Effect.flatMap((service) => service.create({}, callerSessionId)),
      Effect.provide(test.layer),
    );
    expect(created).toMatchObject({
      id: "link-1",
      words: "violin-garden-tiger-lamp",
      subject: "one-time-token:link-1",
    });
    expect(test.callers).toEqual([callerSessionId]);
    expect(test.offered).toHaveLength(1);
    expect(created.pairingUrl).toBe(test.offered[0]!.payload);
    expect(test.offered[0]!.ttlMs).toBe(5 * 60_000);
    expect(resolveRemotePairingTarget({ pairingUrl: test.offered[0]!.payload })).toMatchObject({
      credential: "3FQYDZX6DL98",
      httpBaseUrl: relayEndpoint,
      routes: ["http://192.168.0.5:3773/"],
      environmentId,
      irohRelayUrls: ["https://iroh.supaterm.com/"],
    });
    test.outcome.resolve("paired");
    yield* Effect.promise(() => test.outcome.promise);
    yield* Effect.yieldNow;
    expect(yield* Deferred.isDone(test.revoked)).toBe(false);
  }),
);

it.effect.each(["burned", "expired", "cancelled"] as const)(
  "revokes the pairing link when the words end as %s",
  (ended) =>
    Effect.gen(function* () {
      const test = yield* makeFixture();
      yield* PairingWords.PairingWords.pipe(
        Effect.flatMap((service) => service.create({}, callerSessionId)),
        Effect.provide(test.layer),
      );
      test.outcome.resolve(ended);
      expect(yield* Deferred.await(test.revoked)).toBe("link-1");
    }),
);

it.effect("stops the words when their pairing link is revoked", () =>
  Effect.gen(function* () {
    const test = yield* makeFixture();
    yield* PairingWords.PairingWords.pipe(
      Effect.flatMap((service) => service.create({}, callerSessionId)),
      Effect.provide(test.layer),
    );
    yield* Deferred.await(test.watching);
    yield* PubSub.publish(test.links, { type: "pairingLinkRemoved", id: "another-link" });
    expect(yield* Deferred.isDone(test.cancelled)).toBe(false);
    yield* PubSub.publish(test.links, { type: "pairingLinkRemoved", id: "link-1" });
    yield* Deferred.await(test.cancelled);
  }),
);

it.effect.each(["offer", "disconnected"] as const)(
  "revokes the pairing link when the words cannot be published (%s)",
  (reason) =>
    Effect.gen(function* () {
      const test = yield* makeFixture(reason);
      const failure = yield* PairingWords.PairingWords.pipe(
        Effect.flatMap((service) => service.create({}, callerSessionId)),
        Effect.provide(test.layer),
        Effect.flip,
      );
      expect(failure._tag).toBe(
        reason === "offer" ? "PairingWordsOfferError" : "RelayPreparationError",
      );
      expect(yield* Deferred.await(test.revoked)).toBe("link-1");
    }),
);

it.effect("cancels an offer if its grant was revoked during publication", () =>
  Effect.gen(function* () {
    const test = yield* makeFixture("revoked");
    const result = yield* PairingWords.PairingWords.pipe(
      Effect.flatMap((service) => service.create({}, callerSessionId)),
      Effect.provide(test.layer),
      Effect.result,
    );
    expect(result._tag).toBe("Failure");
    expect(yield* Deferred.isDone(test.cancelled)).toBe(true);
  }),
);
