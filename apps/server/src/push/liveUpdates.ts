import {
  type AuthSessionId,
  type ThreadId,
  MobilePushError,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts";
import { pushKeys } from "@supaterm/shared/mobilePush";
import * as Clock from "effect/Clock";
import { hasLiveActivity, isSnoozed } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Equal from "effect/Equal";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { type LiveSnapshot, postAlert, sealActivity } from "./delivery.ts";
import type { makeRegistrations, Registration } from "./registrations.ts";

const heartbeat = 300_000;
const changes = new Set([
  "run.created",
  "run.updated",
  "runtime-request.updated",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.snoozed",
  "thread.unsnoozed",
  "thread.metadata-updated",
]);
const clip = (s: string) => Array.from(s.slice(0, 192)).slice(0, 96).join("");

export const listedThread = Effect.fn("MobilePush.listedThread")(function* (
  store: ProjectionStoreV2["Service"],
  source: OrchestrationV2ThreadShell,
  known = new Map<ThreadId, OrchestrationV2ThreadShell>(),
) {
  let thread = source;
  const seen = new Set<ThreadId>();
  while (thread.lineage.relationshipToParent === "subagent") {
    const id = thread.lineage.parentThreadId;
    if (!id || seen.has(id)) return null;
    seen.add(id);
    const parent = known.get(id) ?? (yield* store.getThreadShell(id));
    if (!parent || parent.archivedAt || parent.deletedAt) return null;
    known.set(id, parent);
    thread = parent;
  }
  return thread;
});

export const makeLiveUpdates = Effect.fn("MobilePush.liveUpdates")(function* (
  events: Stream.Stream<OrchestrationV2DomainEvent, unknown>,
  registrations: Effect.Success<typeof makeRegistrations>,
  privateKey: Effect.Effect<Uint8Array, MobilePushError>,
  authorized: (r: Registration) => Effect.Effect<boolean, MobilePushError>,
) {
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const fetch = yield* FetchHttpClient.Fetch;
  const queue = yield* Queue.sliding<void>(1);
  const wake = Queue.offer(queue, undefined);
  const last = new Map<AuthSessionId, { channel: string; state: LiveSnapshot; sentAt: number }>();
  const snapshot = Effect.fn("MobilePush.liveSnapshot")(function* (now: number) {
    const { threads } = yield* yield* projections.readShellSnapshot({
      location: "active",
      activityOnly: true,
    });
    const roots = new Map<
      string,
      { thread: OrchestrationV2ThreadShell; waiting: boolean; run: string; project: string }
    >();
    const known = new Map(threads.map((thread) => [thread.id, thread]));
    const titles = new Map<string, string>();
    for (const source of threads) {
      const request = source.pendingRuntimeRequest;
      if (!hasLiveActivity(source, now)) continue;
      const thread = yield* listedThread(projections, source, known);
      if (
        !thread ||
        isSnoozed({ ...thread, pendingRuntimeRequest: request }, now) ||
        roots.get(thread.id)?.waiting
      )
        continue;
      let title = titles.get(thread.projectId);
      if (title === undefined) {
        const project = yield* projects.get(thread.projectId);
        if (Option.isNone(project) || project.value.archivedAt) continue;
        title = clip(project.value.title);
        titles.set(thread.projectId, title);
      }
      roots.set(thread.id, {
        thread,
        project: title,
        waiting: !!request,
        run: thread.activeRunId ?? source.activeRunId ?? request?.id ?? thread.id,
      });
    }
    const entries = Array.from(roots.values());
    const waiting = entries.filter((entry) => entry.waiting);
    const hero = waiting[0] ?? entries[0];
    if (!hero) return { kind: "end" } as const;
    const { thread, run, project } = hero;
    return {
      kind: "update",
      working: entries.length - waiting.length,
      waiting: waiting.length,
      thread: clip(thread.title),
      threadId: thread.id,
      project,
      model: clip(thread.modelSelection.model),
      run,
    } satisfies LiveSnapshot;
  });
  let retryDelay = 0;
  const sync = Effect.fn("MobilePush.syncLive")(function* () {
    const rows = yield* registrations.all;
    for (const id of last.keys()) if (!rows.get(id)?.channel) last.delete(id);
    if (!rows.values().some((row) => row.channel)) return;
    const now = yield* Clock.currentTimeMillis;
    const state = yield* snapshot(now);
    const secret = yield* privateKey;
    const failures = yield* Effect.forEach(
      rows.values(),
      (row) =>
        Effect.gen(function* () {
          const { channel, sessionId } = row;
          if (!channel) return;
          const prior = last.get(sessionId);
          if (
            prior?.channel === channel &&
            Equal.equals(prior.state, state) &&
            (state.kind === "end" || now - prior.sentAt < heartbeat)
          )
            return;
          if (
            !(yield* authorized(row)) ||
            (yield* registrations.all).get(sessionId)?.channel !== channel
          )
            return;
          const keys = pushKeys(secret, row.publicKey, row.installation);
          const envelope = sealActivity(keys, state, channel, now);
          const status = yield* Effect.tryPromise({
            try: (signal) => postAlert(fetch, row, keys.sender, envelope, signal),
            catch: () => new MobilePushError({ reason: "delivery_failed" }),
          });
          if (status === 204) last.set(sessionId, { channel, state, sentAt: now });
          else if (status === 410 || status === 403)
            yield* registrations.setChannel(sessionId, row.publicKey, null, channel);
          else {
            yield* Effect.logWarning("Live activity delivery failed", {
              status,
              gateway: row.gateway,
            });
            return status === 409 || status === 429 || status >= 500;
          }
        }).pipe(Effect.catchCause(() => Effect.succeed(true))),
      { concurrency: 4 },
    );
    retryDelay = failures.some(Boolean) ? Math.min(heartbeat, Math.max(10_000, retryDelay * 2)) : 0;
  });
  yield* events.pipe(
    Stream.filter(
      (event) =>
        changes.has(event.type) ||
        (event.type === "turn-item.updated" &&
          ["secret_request", "link_request", "user_message"].includes(event.payload.type)),
    ),
    Stream.runForEach(() => wake),
    Effect.forkScoped,
  );
  yield* wake;
  yield* Effect.gen(function* () {
    yield* Queue.take(queue).pipe(Effect.timeoutOption(retryDelay || heartbeat));
    yield* Effect.sleep("2 seconds");
    yield* sync().pipe(Effect.catchCause(() => Effect.logWarning("Live activity sync failed")));
    yield* Effect.sleep("5 seconds");
  }).pipe(Effect.forever, Effect.forkScoped);
  return wake;
});
