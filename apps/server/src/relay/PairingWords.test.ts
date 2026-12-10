import { EnvironmentId } from "@supaterm/contracts";
import type { IrohOfferOutcome } from "@supaterm/shared/iroh/protocol";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as PairingWords from "./PairingWords.ts";
import * as RelayAccess from "./RelayAccess.ts";

const relayEndpoint = `https://${"ab".repeat(16)}.${"cd".repeat(16)}.relay.supaterm.alt/`;
const environmentId = EnvironmentId.make("5ac8b8ea-d13c-4aff-9fe3-19fec293989d");

const makeFixture = Effect.fn("PairingWordsTest.fixture")(function* (offerFails = false) {
  const offered: Array<{ readonly payload: string; readonly ttlMs: number }> = [];
  const revoked = yield* Deferred.make<string>();
  const outcome = Promise.withResolvers<IrohOfferOutcome>();
  const now = yield* DateTime.now;
  const layer = PairingWords.layer.pipe(
    Layer.provide(
      Layer.mock(RelayAccess.RelayAccess, {
        prepareIroh: Effect.succeed({
          relayEndpoint,
          relayUrl: "wss://relay.supaterm.com",
          irohRelayUrl: "https://iroh.supaterm.com/",
        }),
      }),
    ),
    Layer.provide(
      Layer.mock(EnvironmentAuth.EnvironmentAuth, {
        issuePairingCredential: () =>
          Effect.succeed({
            id: "link-1",
            credential: "3FQYDZX6DL98",
            subject: "one-time-token:link-1",
            expiresAt: DateTime.add(now, { minutes: 5 }),
          }),
        revokePairingLink: (id) => Deferred.succeed(revoked, id),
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
          offerFails
            ? Effect.fail(new IrohHelper.IrohUnavailableError({ reason: "helper-failed" }))
            : Effect.sync(() => {
                offered.push(input);
                return {
                  words: "violin-garden-tiger-lamp",
                  expiresInMs: input.ttlMs,
                  outcome: outcome.promise,
                  cancel: () => {},
                };
              }),
      }),
    ),
  );
  return { layer, offered, revoked, outcome };
});

it.effect("offers the pairing link behind the words and keeps it when they pair", () =>
  Effect.gen(function* () {
    const test = yield* makeFixture();
    const created = yield* PairingWords.PairingWords.pipe(
      Effect.flatMap((service) => service.create({})),
      Effect.provide(test.layer),
    );
    expect(created).toMatchObject({
      id: "link-1",
      words: "violin-garden-tiger-lamp",
      subject: "one-time-token:link-1",
    });
    expect(test.offered).toHaveLength(1);
    expect(test.offered[0]!.ttlMs).toBe(5 * 60_000);
    expect(resolveRemotePairingTarget({ pairingUrl: test.offered[0]!.payload })).toMatchObject({
      credential: "3FQYDZX6DL98",
      httpBaseUrl: relayEndpoint,
      environmentId,
      irohRelayUrl: "https://iroh.supaterm.com/",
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
        Effect.flatMap((service) => service.create({})),
        Effect.provide(test.layer),
      );
      test.outcome.resolve(ended);
      expect(yield* Deferred.await(test.revoked)).toBe("link-1");
    }),
);

it.effect("revokes the pairing link when the words cannot be published", () =>
  Effect.gen(function* () {
    const test = yield* makeFixture(true);
    const failure = yield* PairingWords.PairingWords.pipe(
      Effect.flatMap((service) => service.create({})),
      Effect.provide(test.layer),
      Effect.flip,
    );
    expect(failure._tag).toBe("PairingWordsOfferError");
    expect(yield* Deferred.await(test.revoked)).toBe("link-1");
  }),
);
