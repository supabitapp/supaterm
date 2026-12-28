import { AuthAccessWriteScope, type AuthEnvironmentScope } from "@supaterm/contracts/auth";
import { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import {
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  EnvironmentVoiceBodyLimit,
} from "@supaterm/contracts/environmentHttp";
import { RelayPreparationError } from "@supaterm/contracts/relay";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApiTest from "effect/http-api/HttpApiTest";
import * as DateTime from "effect/DateTime";
import * as PairingWords from "./PairingWords.ts";
import * as RelayAccess from "./RelayAccess.ts";
import * as RelayHttp from "./RelayHttp.ts";

const relayInfo = {
  relayEndpoint: "https://relay.invalid/",
  irohRelayUrls: ["https://relay.invalid/"] as const,
};
const layerScoped = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
  Layer.merge(
    Layer.succeed(EnvironmentAuthenticatedAuth, (next) =>
      Effect.provideService(next, EnvironmentAuthenticatedPrincipal, {
        sessionId: AuthSessionId.make("relay-test-session"),
        subject: "relay-test",
        method: "bearer-access-token",
        scopes: new Set(scopes),
      }),
    ),
    Layer.succeed(EnvironmentVoiceBodyLimit, (effect) => effect),
  );
const layerAuth = (allowed: boolean) => layerScoped(allowed ? [AuthAccessWriteScope] : []);
const noWords = Layer.mock(PairingWords.PairingWords, {});
const makeClient = HttpApiTest.groups(EnvironmentHttpApi, ["relay"]);

it.effect("authorizes preparation before activating and returns the ready relay address", () =>
  Effect.gen(function* () {
    let activations = 0;
    const relay = Layer.mock(RelayAccess.RelayAccess, {
      prepare: Effect.sync(() => {
        activations++;
        return relayInfo;
      }),
    });
    const run = (allowed: boolean) =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        return yield* client.relay.prepare({ headers: {} }).pipe(Effect.result);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            RelayHttp.layer.pipe(
              Layer.provide(relay),
              Layer.provide(noWords),
              Layer.provideMerge(layerAuth(allowed)),
            ),
            HttpServer.layerServices,
          ),
        ),
      );
    const denied = yield* run(false);
    expect(denied).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "EnvironmentScopeRequiredError", requiredScope: AuthAccessWriteScope },
    });
    expect(activations).toBe(0);
    const allowed = yield* run(true);
    expect(allowed).toMatchObject({ _tag: "Success", success: relayInfo });
    expect(activations).toBe(1);
  }),
);

it.effect("returns a typed preparation failure for an unavailable relay", () =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const failure = yield* client.relay.prepare({ headers: {} }).pipe(Effect.flip);
    expect(failure).toMatchObject({ _tag: "RelayPreparationError", reason: "timeout" });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        RelayHttp.layer.pipe(
          Layer.provide(
            Layer.mock(RelayAccess.RelayAccess, {
              prepare: Effect.fail(new RelayPreparationError({ reason: "timeout" })),
            }),
          ),
          Layer.provide(noWords),
          Layer.provideMerge(layerAuth(true)),
        ),
        HttpServer.layerServices,
      ),
    ),
  ),
);

it.effect("hands out pairing words only for access the session itself holds", () =>
  Effect.gen(function* () {
    let created = 0;
    const words = Layer.mock(PairingWords.PairingWords, {
      create: () =>
        Effect.sync(() => {
          created++;
          return {
            id: "link-1",
            words: "violin-garden-tiger-lamp",
            expiresAt: DateTime.makeUnsafe("2026-01-01T00:05:00.000Z"),
          };
        }),
    });
    const run = (
      scopes: ReadonlyArray<AuthEnvironmentScope>,
      delegated: ReadonlyArray<AuthEnvironmentScope>,
    ) =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        return yield* client.relay
          .pairingWords({ headers: {}, query: {}, payload: { scopes: delegated } })
          .pipe(Effect.result);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            RelayHttp.layer.pipe(
              Layer.provide(Layer.mock(RelayAccess.RelayAccess, {})),
              Layer.provide(words),
              Layer.provideMerge(layerScoped(scopes)),
            ),
            HttpServer.layerServices,
          ),
        ),
      );
    expect(yield* run(["orchestration:read"], ["orchestration:read"])).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "EnvironmentScopeRequiredError", requiredScope: AuthAccessWriteScope },
    });
    expect(yield* run([AuthAccessWriteScope], ["orchestration:read"])).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "EnvironmentScopeRequiredError", requiredScope: "orchestration:read" },
    });
    expect(created).toBe(0);
    expect(
      yield* run([AuthAccessWriteScope, "orchestration:read"], ["orchestration:read"]),
    ).toMatchObject({ _tag: "Success", success: { words: "violin-garden-tiger-lamp" } });
    expect(created).toBe(1);
  }),
);
