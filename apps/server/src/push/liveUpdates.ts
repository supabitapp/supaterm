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
  const last = new Map<
    AuthSessionId,
    {
      channel: string;
      state: LiveSnapshot;
      nextAt: number;
      retryDelay: number;
    }
  >();
  const snapshot = Effect.fn("MobilePush.liveSnapshot")(function* (now: number) {
    const { threads } = yield* yield* projections.readShellSnapshot({
      location: "active",
      activityOnly: true,
    });
    const roots = new Map<
      string,
      {
        thread: OrchestrationV2ThreadShell;
        working: boolean;
        waiting: boolean;
        run: string;
        project: string;
      }
    >();
    const known = new Map(threads.map((thread) => [thread.id, thread]));
    const titles = new Map<string, string>();
    for (const source of threads) {
      const request = source.pendingRuntimeRequest;
      if (!hasLiveActivity(source, now)) continue;
      const thread = yield* listedThread(projections, source, known);
      if (!thread || isSnoozed({ ...thread, pendingRuntimeRequest: request }, now)) continue;
      const existing = roots.get(thread.id);
      if (existing) {
        if (request) existing.waiting = true;
        else existing.working = true;
        continue;
      }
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
        working: !request,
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
      working: entries.filter((entry) => entry.working).length,
      waiting: waiting.length,
      thread: clip(thread.title),
      threadId: thread.id,
      project,
      model: clip(thread.modelSelection.model),
      run,
    } satisfies LiveSnapshot;
  });
  const sync = Effect.fn("MobilePush.syncLive")(function* () {
    const rows = yield* registrations.all;
    for (const [id, sent] of last) if (rows.get(id)?.channel !== sent.channel) last.delete(id);
    if (!rows.values().some((row) => row.channel)) return;
    const now = yield* Clock.currentTimeMillis;
    const state = yield* snapshot(now);
    const secret = yield* privateKey;
    yield* Effect.forEach(
      rows.values(),
      (row) =>
        Effect.gen(function* () {
          const { channel, sessionId } = row;
          if (!channel) return;
          const prior = last.get(sessionId);
          if (
            prior &&
            now < prior.nextAt &&
            (Equal.equals(prior.state, state) || (prior.retryDelay > 0 && state.kind !== "end"))
          )
            return;
          last.delete(sessionId);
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
          }).pipe(Effect.orElseSucceed(() => 503));
          if (status === 410 || status === 403) {
            yield* registrations.setChannel(sessionId, row.publicKey, null, channel);
            return;
          }
          if (status !== 204)
            yield* Effect.logWarning("Live activity delivery failed", {
              status,
              gateway: row.gateway,
            });
          const retryDelay =
            status === 409 || status === 429 || status >= 500
              ? Math.min(heartbeat, Math.max(10_000, (prior?.retryDelay ?? 0) * 2))
              : 0;
          const repeat = status === 204 && state.kind === "update" ? heartbeat : Infinity;
          last.set(sessionId, { channel, state, nextAt: now + (retryDelay || repeat), retryDelay });
        }).pipe(Effect.catchCause(() => Effect.logWarning("Live activity recipient failed"))),
      { concurrency: 4, discard: true },
    );
  });
  yield* events.pipe(
    Stream.filter(
      (event) =>
        changes.has(event.type) ||
        (event.type === "turn-item.updated" &&
          ["secret_request", "link_request", "user_message"].includes(event.payload.type)),
    ),
    Stream.runForEach(() => wake),
    Effect.catch(() => Effect.logWarning("Live activity event stream failed")),
    Effect.forkScoped,
  );
  yield* wake;
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    let due = now + heartbeat;
    for (const sent of last.values()) due = Math.min(due, sent.nextAt);
    if (due > now) yield* Queue.take(queue).pipe(Effect.timeoutOption(due - now));
    yield* Effect.sleep("2 seconds");
    yield* sync().pipe(
      Effect.catchCause(() =>
        Effect.logWarning("Live activity sync failed").pipe(
          Effect.andThen(Effect.sleep("10 seconds")),
        ),
      ),
    );
    yield* Effect.sleep("5 seconds");
  }).pipe(Effect.forever, Effect.forkScoped);
  return wake;
});
