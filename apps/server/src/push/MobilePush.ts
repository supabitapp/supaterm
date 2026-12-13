import {
  AuthOrchestrationReadScope,
  type AuthSessionId,
  type MilestoneEvent,
  MobilePushError,
  type MobilePushInput,
} from "@supaterm/contracts";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import {
  monitorHoldsWakeCompletion,
  WORKING_EXIT_GRACE_MS,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { MilestoneHub } from "../milestones/MilestoneHub.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { type Alert, postAlert, sealAlert } from "./delivery.ts";
import { makeRegistrations, type Registration } from "./registrations.ts";

const bounded = (value: string, size: number) =>
  Array.from(value.slice(0, size * 2))
    .slice(0, size)
    .join("");

export class MobilePush extends Context.Service<
  MobilePush,
  {
    readonly configure: (
      sessionId: AuthSessionId,
      input: MobilePushInput,
    ) => Effect.Effect<
      { publicKey: string; enabled: boolean; onlyWhenNeeded: boolean },
      MobilePushError
    >;
  }
>()("supaterm/push/MobilePush") {}

const make = Effect.gen(function* () {
  const fetch = yield* FetchHttpClient.Fetch;
  const secrets = yield* ServerSecretStore;
  const sessions = yield* SessionStore;
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const hub = yield* MilestoneHub;
  const registrations = yield* makeRegistrations;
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
        yield* registrations.removeIfCurrent(registration);
        return false;
      }
      if (
        alert.kind === "completed" &&
        (yield* registrations.all).get(registration.sessionId)?.onlyWhenNeeded
      )
        return false;
      const status = yield* Effect.tryPromise({
        try: (signal) => postAlert(fetch, registration, keys.sender, envelope, signal),
        catch: () => new MobilePushError({ reason: "delivery_failed" }),
      }).pipe(Effect.orElseSucceed(() => 503));
      if (status === 204) return true;
      yield* Effect.logWarning("Push gateway refused delivery", {
        status,
        kind: alert.kind,
        gateway: registration.gateway,
      });
      if (status === 410 || status === 403) yield* registrations.removeIfCurrent(registration);
      if (![409, 429, 503].includes(status) || alert.kind === "test") break;
    }
    return false;
  });

  const configure: MobilePush["Service"]["configure"] = Effect.fn("MobilePush.configure")(
    function* (sessionId, input) {
      const secret = yield* privateKey;
      const current = (yield* registrations.all).get(sessionId);
      switch (input.action) {
        case "enable": {
          const { gateway, installation, publicKey } = input;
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
          });
          break;
        }
        case "disable":
          yield* registrations.remove(sessionId);
          break;
        case "test":
          if (!current) return yield* new MobilePushError({ reason: "not_enrolled" });
          if (
            !(yield* deliver(
              current,
              { kind: "test" },
              Math.floor((yield* Clock.currentTimeMillis) / 1000) + 120,
            ))
          )
            return yield* new MobilePushError({ reason: "delivery_failed" });
          break;
      }
      const saved = (yield* registrations.all).get(sessionId);
      return {
        publicKey: pushPublicKey(secret),
        enabled: saved !== undefined,
        onlyWhenNeeded: saved?.onlyWhenNeeded === true,
      };
    },
  );

  const notify = Effect.fn("MobilePush.notify")(
    function* (event: MilestoneEvent) {
      const recipients = yield* registrations.all;
      if (!recipients.size || !event.threadId) return;
      const now = yield* Clock.currentTimeMillis;
      const expiresAt = Math.floor(Date.parse(event.occurredAt) / 1000) + 180;
      if (expiresAt * 1000 <= now) return;
      let kind: Alert["kind"];
      if (
        event.type === "thread.run_settled" &&
        !event.isSubagentChild &&
        (event.outcome === "completed" || event.outcome === "failed")
      ) {
        kind = event.outcome;
        if (kind === "completed") {
          if (recipients.values().every((row) => row.onlyWhenNeeded)) return;
          yield* Effect.sleep(WORKING_EXIT_GRACE_MS);
        }
      } else if (event.type === "thread.needs_input") {
        const request = yield* projections.getRuntimeRequest(event.threadId, event.requestId);
        if (request?.status !== "pending") return;
        kind = event.kind;
      } else return;
      const source = yield* projections.getThreadShell(event.threadId);
      if (!source || source.archivedAt || source.deletedAt) return;
      const thread = event.isSubagentChild
        ? yield* projections.getThreadShell(source.lineage.rootThreadId)
        : source;
      if (!thread || thread.archivedAt || thread.deletedAt) return;
      if (
        event.type === "thread.run_settled" &&
        kind === "completed" &&
        ((thread.latestRunId !== null && thread.latestRunId !== event.runId) ||
          thread.activeRunId !== null ||
          monitorHoldsWakeCompletion(thread) ||
          (thread.snoozedUntil && DateTime.toEpochMillis(thread.snoozedUntil) > now))
      )
        return;
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project) || project.value.archivedAt) return;
      const alert = {
        kind,
        threadId: thread.id,
        thread: bounded(thread.title, 128),
        project: bounded(project.value.title, 80),
        model: bounded(thread.modelSelection.model, 64),
      };
      yield* Effect.forEach(
        recipients.values().filter((row) => kind !== "completed" || !row.onlyWhenNeeded),
        (r) =>
          deliver(r, alert, expiresAt).pipe(
            Effect.catchCause(() =>
              Effect.logWarning("Mobile push recipient failed", { gateway: r.gateway, kind }),
            ),
          ),
        {
          concurrency: 4,
          discard: true,
        },
      );
    },
    Effect.catchCause(() => Effect.logWarning("Mobile notification delivery failed")),
  );

  const events = yield* hub.subscribe({
    includeSubagentChildren: true,
    types: ["thread.run_settled", "thread.needs_input"],
  });
  yield* events.pipe(
    Stream.mapEffect(notify, { concurrency: 4, unordered: true }),
    Stream.runDrain,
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

export const layer = Layer.effect(MobilePush, make);
