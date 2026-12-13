import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type MilestoneEvent,
  MobilePushError,
  type MobilePushInput,
  MobilePushRegistration,
} from "@supaterm/contracts";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { MilestoneHub } from "../milestones/MilestoneHub.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { type Alert, postAlert, sealAlert } from "./delivery.ts";

const Registration = Schema.Struct({ sessionId: AuthSessionId, ...MobilePushRegistration.fields });
type Registration = typeof Registration.Type;
const registrationsJson = Schema.fromJsonString(Schema.Array(Registration));
const encode = Schema.encodeEffect(registrationsJson);
const decode = Schema.decodeUnknownEffect(registrationsJson);
const storeName = "mobile-push-v1";
const failure = () => new MobilePushError({ message: "Mobile notifications are unavailable." });

export class MobilePush extends Context.Service<
  MobilePush,
  {
    readonly configure: (
      sessionId: AuthSessionId,
      input: MobilePushInput,
    ) => Effect.Effect<{ publicKey: string; enabled: boolean }, MobilePushError>;
  }
>()("supaterm/push/MobilePush") {}

const make = Effect.gen(function* () {
  const fetch = yield* FetchHttpClient.Fetch;
  const secrets = yield* ServerSecretStore;
  const sessions = yield* SessionStore;
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const hub = yield* MilestoneHub;
  const lock = yield* Semaphore.make(1);
  const load = Effect.gen(function* () {
    const stored = yield* secrets.get(storeName);
    return Option.isSome(stored) ? yield* decode(new TextDecoder().decode(stored.value)) : [];
  });
  let registrations = yield* load.pipe(
    Effect.catch(() =>
      Effect.logWarning("Could not load push registrations").pipe(Effect.as(null)),
    ),
  );

  const change = Effect.fn("MobilePush.change")(function* (
    id: AuthSessionId,
    next?: Registration,
    expected?: Registration,
  ) {
    if (!registrations) return yield* failure();
    if (expected && !registrations.includes(expected)) return;
    if (
      next &&
      registrations.some(
        (r) =>
          r.sessionId === id &&
          r.publicKey === next.publicKey &&
          r.gateway === next.gateway &&
          r.installation === next.installation,
      )
    )
      return;
    const updated = registrations.filter((r) => r.sessionId !== id);
    if (next) updated.push(next);
    else if (updated.length === registrations.length) return;
    yield* secrets.set(storeName, new TextEncoder().encode(yield* encode(updated)));
    registrations = updated;
  }, lock.withPermits(1));

  const privateKey = yield* Effect.cached(secrets.getOrCreateRandom("mobile-push-x25519-v1", 32));
  const authorized = Effect.fn("MobilePush.authorized")(function* (registration: Registration) {
    const active = yield* sessions.listActive();
    return (
      registrations?.includes(registration) &&
      active.some(
        (s) =>
          s.sessionId === registration.sessionId && s.scopes.includes(AuthOrchestrationReadScope),
      )
    );
  });

  const deliver = Effect.fn("MobilePush.deliver")(function* (
    registration: Registration,
    alert: Alert,
    expiresAt: number,
  ) {
    const secret = yield* privateKey;
    const keys = pushKeys(secret, registration.publicKey, registration.installation);
    const envelope = sealAlert(keys, alert, expiresAt);
    for (const delay of [0, 2000, 10000, 30000]) {
      if (delay) yield* Effect.sleep(delay);
      if ((yield* Clock.currentTimeMillis) >= expiresAt * 1000) return false;
      if (!(yield* authorized(registration))) {
        yield* change(registration.sessionId, undefined, registration);
        return false;
      }
      const status = yield* Effect.tryPromise({
        try: (signal) => postAlert(fetch, registration, keys.sender, envelope, signal),
        catch: failure,
      }).pipe(Effect.orElseSucceed(() => 503));
      if (status === 204) return true;
      if (status === 410 || status === 403)
        yield* change(registration.sessionId, undefined, registration);
      if (![409, 429, 503].includes(status) || alert.kind === "test") break;
    }
    return false;
  });

  const configure: MobilePush["Service"]["configure"] = Effect.fn("MobilePush.configure")(
    function* (sessionId, input) {
      if (!registrations) return yield* failure();
      const secret = yield* privateKey;
      const current = registrations.find((r) => r.sessionId === sessionId);
      switch (input.action) {
        case "enable": {
          const { gateway, installation, publicKey } = input;
          yield* Effect.try({
            try: () => pushKeys(secret, publicKey, installation),
            catch: failure,
          });
          yield* change(sessionId, { sessionId, gateway, installation, publicKey });
          break;
        }
        case "disable":
          yield* change(sessionId);
          break;
        case "test":
          if (
            !current ||
            !(yield* deliver(
              current,
              { kind: "test" },
              Math.floor((yield* Clock.currentTimeMillis) / 1000) + 120,
            ))
          )
            return yield* failure();
          break;
      }
      return {
        publicKey: pushPublicKey(secret),
        enabled: registrations.some((r) => r.sessionId === sessionId),
      };
    },
    Effect.mapError(failure),
  );

  const notify = Effect.fn("MobilePush.notify")(
    function* (event: MilestoneEvent) {
      if (!registrations?.length || event.isSubagentChild || !event.threadId) return;
      const now = yield* Clock.currentTimeMillis;
      const expiresAt = Math.floor(Date.parse(event.occurredAt) / 1000) + 180;
      if (expiresAt * 1000 <= now) return;
      let kind: Alert["kind"];
      if (
        event.type === "thread.run_settled" &&
        (event.outcome === "completed" || event.outcome === "failed")
      ) {
        kind = event.outcome;
      } else if (event.type === "thread.needs_input") {
        const request = yield* projections.getRuntimeRequest(event.threadId, event.requestId);
        if (request?.status !== "pending") return;
        kind = event.kind;
      } else return;
      const thread = yield* projections.findThread(event.threadId);
      if (
        !thread ||
        thread.archivedAt ||
        thread.deletedAt ||
        (thread.snoozedUntil && DateTime.toEpochMillis(thread.snoozedUntil) > now)
      )
        return;
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project) || project.value.archivedAt) return;
      const alert = {
        kind,
        threadId: thread.id,
        thread: thread.title.slice(0, 128),
        project: project.value.title.slice(0, 80),
        model: thread.modelSelection.model.slice(0, 64),
      };
      yield* Effect.forEach(registrations, (r) => deliver(r, alert, expiresAt), {
        concurrency: 4,
        discard: true,
      });
    },
    Effect.catchCause(() => Effect.logWarning("Mobile notification delivery failed")),
  );

  const events = yield* hub.subscribe();
  yield* events.pipe(
    Stream.mapEffect(notify, { concurrency: 4, unordered: true }),
    Stream.runDrain,
    Effect.forkScoped,
  );
  yield* sessions.streamChanges.pipe(
    Stream.runForEach((event) =>
      event.type === "clientRemoved"
        ? change(event.sessionId).pipe(
            Effect.catch(() => Effect.logWarning("Could not remove push registration")),
          )
        : Effect.void,
    ),
    Effect.forkScoped,
  );
  return MobilePush.of({ configure });
});

export const layer = Layer.effect(MobilePush, make);
