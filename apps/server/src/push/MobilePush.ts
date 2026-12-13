import {
  AuthOrchestrationReadScope,
  type AuthSessionId,
  type MilestoneEvent,
  type ThreadId,
  type OrchestrationV2DomainEvent,
  MobilePushError,
  type MobilePushInput,
} from "@supaterm/contracts";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import {
  threadActivityStatus,
  isSnoozed,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { MilestoneHub } from "../milestones/MilestoneHub.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import {
  changesMobileActivity,
  completionConfirmationMs,
  listedThread,
  makeLiveUpdates,
} from "./liveUpdates.ts";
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

const make = Effect.fn("MobilePush.make")(function* (
  domainEvents: Stream.Stream<OrchestrationV2DomainEvent, unknown>,
) {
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

  const drop = { kind: "drop" } as const;
  const currentAlert = Effect.fn("MobilePush.currentAlert")(function* (event: MilestoneEvent) {
    if (!event.threadId) return drop;
    if (event.type === "thread.needs_input") {
      const request = yield* projections.getRuntimeRequest(event.threadId, event.requestId);
      if (request?.status !== "pending") return drop;
    }
    const source = yield* projections.getThreadShell(event.threadId);
    if (!source || source.archivedAt || source.deletedAt) return drop;
    const thread = yield* listedThread(projections, source);
    if (!thread) return drop;
    const now = yield* Clock.currentTimeMillis;
    if (event.type === "thread.run_settled" && event.outcome === "completed") {
      if (thread.latestRunId !== event.runId || isSnoozed(thread, now)) return drop;
      const state = threadActivityStatus(thread);
      if (state === "waiting") return { kind: "hold" } as const;
      if (state !== "completed") return drop;
    }
    if (
      event.type === "thread.needs_input" &&
      isSnoozed({ ...thread, pendingRuntimeRequest: source.pendingRuntimeRequest }, now)
    )
      return drop;
    const project = yield* projects.get(thread.projectId);
    if (Option.isNone(project) || project.value.archivedAt) return drop;
    return { kind: "send", thread, project: project.value.title } as const;
  });
  const deliver = Effect.fn("MobilePush.deliver")(function* (
    registration: Registration,
    alert: Alert,
    expiresAt: number,
    event?: MilestoneEvent,
  ) {
    const secret = yield* privateKey;
    const keys = pushKeys(secret, registration.publicKey, registration.installation);
    const envelope = sealAlert(keys, alert, expiresAt);
    for (const delay of [0, 2000, 10000, 30000]) {
      if (delay) {
        yield* Effect.sleep(delay);
        if (event) {
          const details = yield* currentAlert(event).pipe(Effect.orElseSucceed(() => drop));
          if (details.kind !== "send") return false;
        }
      }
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

  const wake = yield* makeLiveUpdates(registrations, privateKey, authorized);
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
        case "activity": {
          const { publicKey, channel, activityFormat } = input;
          const rows = yield* registrations.setChannel(
            sessionId,
            publicKey,
            channel ? { channel, ...(activityFormat ? { activityFormat } : {}) } : null,
          );
          if (rows.get(sessionId)?.publicKey !== input.publicKey)
            return yield* new MobilePushError({ reason: "not_enrolled" });
          yield* wake;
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

  type Settled = Extract<MilestoneEvent, { type: "thread.run_settled" }>;
  const pending = new Map<ThreadId, Settled>();
  const timers = yield* FiberMap.make<ThreadId>();
  const completionDeliveries = yield* Semaphore.make(4);
  const notify = Effect.fn("MobilePush.notify")(
    function* (event: MilestoneEvent, kind: Alert["kind"], occurredAt: number) {
      if (!event.threadId) return;
      const details = yield* currentAlert(event).pipe(
        Effect.catch(() => Effect.as(Effect.logWarning("Could not verify mobile alert"), drop)),
      );
      if (details.kind === "hold") return;
      if (kind === "completed") pending.delete(event.threadId);
      if (details.kind === "drop") return;
      const expiresAt = Math.floor(occurredAt / 1000) + 180;
      if (expiresAt * 1000 <= (yield* Clock.currentTimeMillis)) return;
      const recipients = yield* registrations.all;
      const { thread, project } = details;
      const alert = {
        kind,
        occurredAt,
        threadId: thread.id,
        thread: bounded(thread.title, 128),
        project: bounded(project, 80),
        model: bounded(thread.modelSelection.model, 64),
      };
      yield* Effect.forEach(
        recipients.values().filter((row) => kind !== "completed" || !row.onlyWhenNeeded),
        (r) =>
          deliver(r, alert, expiresAt, event).pipe(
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

  const confirm = (id: ThreadId, event: Settled, at: number) =>
    FiberMap.run(
      timers,
      id,
      Effect.sleep(completionConfirmationMs).pipe(
        Effect.andThen(completionDeliveries.withPermits(1)(notify(event, "completed", at))),
      ),
    );

  yield* domainEvents.pipe(
    Stream.filter(changesMobileActivity),
    Stream.tap(() => wake),
    Stream.runForEach((event) => {
      const held = pending.get(event.threadId);
      return held
        ? confirm(event.threadId, held, DateTime.toEpochMillis(event.occurredAt))
        : Effect.void;
    }),
    Effect.catch(() => Effect.logWarning("Mobile activity event stream failed")),
    Effect.forkScoped,
  );

  const events = yield* hub.subscribe({
    includeSubagentChildren: true,
    types: ["thread.run_settled", "thread.needs_input"],
  });
  const handle = Effect.fn("MobilePush.handle")(
    function* (event: MilestoneEvent) {
      if (!event.threadId) return;
      const at = Date.parse(event.occurredAt);
      const recipients = yield* registrations.all;
      if (!recipients.size || at + 180_000 <= (yield* Clock.currentTimeMillis)) return;
      if (event.type === "thread.needs_input") return yield* notify(event, event.kind, at);
      if (event.type !== "thread.run_settled" || event.isSubagentChild) return;
      if (event.outcome === "failed") return yield* notify(event, "failed", at);
      if (event.outcome !== "completed" || recipients.values().every((row) => row.onlyWhenNeeded))
        return;
      pending.set(event.threadId, event);
      yield* confirm(event.threadId, event, at);
    },
    Effect.catch(() => Effect.logWarning("Mobile push registration read failed")),
  );
  yield* events.pipe(
    Stream.mapEffect(handle, { concurrency: 4, unordered: true }),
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

export const layerFromEvents = (events: Stream.Stream<OrchestrationV2DomainEvent, unknown>) =>
  Layer.effect(MobilePush, make(events));
export const layer = Layer.unwrap(
  Effect.map(OrchestratorV2, (engine) => layerFromEvents(engine.streamDomainEvents)),
);
