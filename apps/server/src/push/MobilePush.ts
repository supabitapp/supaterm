import { AuthOrchestrationReadScope } from "@supaterm/contracts/auth";
import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@supaterm/contracts/orchestrationV2";
import { MobilePushError, type MobilePushInput } from "@supaterm/contracts/rpc";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { changesMobileActivity, makeActivityTracker } from "./liveUpdates.ts";
import { makeRegistrations, type Registration } from "./registrations.ts";
import { makeSentAlerts } from "./sentAlerts.ts";

export class MobilePush extends Context.Service<
  MobilePush,
  {
    readonly configure: (
      sessionId: AuthSessionId,
      input: MobilePushInput,
    ) => Effect.Effect<
      {
        publicKey: string;
        enabled: boolean;
        onlyWhenNeeded: boolean;
        alerts: boolean;
        clientRevision?: number;
        readAlerts?: ReadonlyArray<string>;
      },
      MobilePushError
    >;
  }
>()("supaterm/push/MobilePush") {}

const make = Effect.fn("MobilePush.make")(function* (
  domainEvents: Stream.Stream<OrchestrationV2DomainEvent, unknown>,
) {
  const secrets = yield* ServerSecretStore;
  const sessions = yield* SessionStore;
  const registrations = yield* makeRegistrations;
  const sentAlerts = yield* makeSentAlerts;
  const privateKey = yield* Effect.cached(
    secrets.getOrCreateRandom("mobile-push-x25519-v1", 32).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Cannot verify mobile push credentials", { reason: cause._tag }),
      ),
      Effect.mapError(() => new MobilePushError({ reason: "unavailable" })),
    ),
  );
  const authorized = Effect.fn("MobilePush.authorized")(function* (registration: Registration) {
    const active = yield* sessions.listActive().pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Cannot verify mobile push credentials", { reason: cause._tag }),
      ),
      Effect.mapError(() => new MobilePushError({ reason: "unavailable" })),
    );
    return (
      (yield* registrations.isCurrent(registration)) &&
      active.some(
        (s) =>
          s.sessionId === registration.sessionId && s.scopes.includes(AuthOrchestrationReadScope),
      )
    );
  });

  const tracker = yield* makeActivityTracker(registrations, sentAlerts, privateKey, authorized);

  const configure: MobilePush["Service"]["configure"] = Effect.fn("MobilePush.configure")(
    function* (sessionId, input) {
      const secret = yield* privateKey;
      const current = (yield* registrations.all).get(sessionId);
      switch (input.action) {
        case "enable": {
          const { gateway, installation, publicKey, alerts, clientRevision } = input;
          yield* Effect.try({
            try: () => pushKeys(secret, publicKey, installation),
            catch: () => new MobilePushError({ reason: "invalid_key" }),
          });
          yield* registrations.put({
            sessionId,
            gateway,
            installation,
            publicKey,
            onlyWhenNeeded: input.onlyWhenNeeded === true,
            ...(alerts === undefined ? {} : { alerts }),
            ...(clientRevision === undefined ? {} : { clientRevision }),
          });
          yield* tracker.wake(false);
          break;
        }
        case "activity": {
          const { publicKey, channel, activityFormat } = input;
          const rows = yield* registrations.setChannel(
            sessionId,
            publicKey,
            channel ? { channel, ...(activityFormat ? { activityFormat } : {}) } : null,
          );
          if (rows.get(sessionId)?.publicKey !== input.publicKey)
            return yield* new MobilePushError({ reason: "not_enrolled" });
          if (!channel) yield* tracker.forgetCard(sessionId);
          yield* tracker.wake();
          break;
        }
        case "disable":
          yield* registrations.remove(sessionId);
          break;
        case "test":
          if (!current) return yield* new MobilePushError({ reason: "not_enrolled" });
          if (
            !(yield* tracker.deliver(
              current,
              { kind: "test" },
              Math.floor((yield* Clock.currentTimeMillis) / 1000) + 120,
            ))
          )
            return yield* new MobilePushError({ reason: "delivery_failed" });
          break;
      }
      const saved = (yield* registrations.all).get(sessionId);
      const readAlerts = saved ? (yield* sentAlerts.all).get(sessionId)?.read : undefined;
      return {
        publicKey: pushPublicKey(secret),
        enabled: saved !== undefined,
        onlyWhenNeeded: saved?.onlyWhenNeeded === true,
        alerts: saved?.alerts !== false,
        ...(saved?.clientRevision === undefined ? {} : { clientRevision: saved.clientRevision }),
        ...(readAlerts?.length ? { readAlerts } : {}),
      };
    },
  );

  yield* domainEvents.pipe(
    Stream.filter(changesMobileActivity),
    Stream.runForEach(tracker.observe),
    Effect.catch(() => Effect.logWarning("Mobile activity event stream failed")),
    Effect.forkScoped,
  );
  yield* sessions.streamChanges.pipe(
    Stream.runForEach((event) =>
      event.type === "clientRemoved"
        ? registrations
            .remove(event.sessionId)
            .pipe(Effect.catch(() => Effect.logWarning("Could not remove push registration")))
        : Effect.void,
    ),
    Effect.forkScoped,
  );
  return MobilePush.of({ configure });
});

export const layerFromEvents = (events: Stream.Stream<OrchestrationV2DomainEvent, unknown>) =>
  Layer.effect(MobilePush, make(events));
export const layer = Layer.unwrap(
  Effect.map(OrchestratorV2, (engine) =>
    layerFromEvents(engine.streamReactorEvents("withTurnItems")),
  ),
);
