import {
  type AuthSessionId,
  type ThreadId,
  MobilePushError,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts";
import { activityResultRetentionMs, pushKeys } from "@supaterm/shared/mobilePush";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import {
  liveActivityStatus,
  isSnoozed,
  threadActivityStatus,
  turnItemUpdateCanEndBackgroundWork,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Equal from "effect/Equal";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { type LiveRow, type LiveSnapshot, postAlert, sealActivity } from "./delivery.ts";
import { type makeRegistrations, type Registration, sameActivity } from "./registrations.ts";

export const completionConfirmationMs = 5_000;
const heartbeat = 300_000;
const resultFreshnessMs = 120_000;
const changes = new Set([
  "run.created",
  "run.updated",
  "runtime-request.updated",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.marked-done",
  "thread.reopened",
  "thread.snoozed",
  "thread.unsnoozed",
  "thread.metadata-updated",
  "thread.pull-request-link-updated",
  "thread.pull-request-synced",
  "provider-thread.updated",
  "provider-session.detached",
  "subagent.updated",
  "run.background-work-cancelled",
]);
export const changesMobileActivity = (event: OrchestrationV2DomainEvent) =>
  changes.has(event.type) ||
  (event.type === "turn-item.updated" &&
    (turnItemUpdateCanEndBackgroundWork(event.payload) ||
      ["secret_request", "link_request", "user_message"].includes(event.payload.type)));

const clip = (s: string) => Array.from(s.slice(0, 160)).slice(0, 80).join("");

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

function needsAttention(status: LiveRow["status"] | undefined) {
  return status === "approval" || status === "user_input";
}

export function isUrgentActivity(
  previous: LiveSnapshot | undefined,
  current: LiveSnapshot,
  onlyWhenNeeded: boolean,
  freshResults: ReadonlySet<string>,
) {
  if (previous?.kind !== "update" || current.kind !== "update") return false;
  const before = [previous, ...previous.others];
  return [current, ...current.others].some(({ threadId, status }) => {
    if (status === "working" || (onlyWhenNeeded && status === "completed")) return false;
    const prior = before.find((row) => row.threadId === threadId)?.status;
    if (needsAttention(status)) return !needsAttention(prior);
    return prior !== "completed" && prior !== "failed" && freshResults.has(threadId);
  });
}

export const makeLiveUpdates = Effect.fn("MobilePush.liveUpdates")(function* (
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
      registration: Registration;
      state: LiveSnapshot;
      accepted: LiveSnapshot | undefined;
      nextAt: number;
      retryDelay: number;
    }
  >();
  const tracked = new Map<ThreadId, { run: string; resultAt: "waiting" | number | undefined }>();
  const snapshot = Effect.fn("MobilePush.liveSnapshot")(function* (now: number) {
    const { threads } = yield* yield* projections.readShellSnapshot({
      location: "active",
      activityOnly: true,
    });
    const roots = new Map<
      string,
      {
        thread: OrchestrationV2ThreadShell;
        status: LiveRow["status"];
        run: string;
        project: string;
        resultAt?: "waiting" | number;
      }
    >();
    const known = new Map(threads.map((thread) => [thread.id, thread]));
    const titles = new Map<string, string>();
    for (const source of threads) {
      const request = source.pendingRuntimeRequest;
      const activity = liveActivityStatus(source, now);
      if (!activity) continue;
      const status = activity === "waiting" ? "working" : activity;
      const thread = yield* listedThread(projections, source, known);
      if (!thread || isSnoozed({ ...thread, pendingRuntimeRequest: request }, now)) continue;
      const existing = roots.get(thread.id);
      if (existing) {
        if (activity === "waiting" && source.id === thread.id) existing.resultAt = "waiting";
        if (status !== "working") existing.status = status;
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
        ...(activity === "waiting" ? { resultAt: "waiting" as const } : {}),
        status,
        run:
          thread.activeRunId ??
          source.activeRunId ??
          request?.id ??
          thread.latestRunId ??
          thread.id,
      });
    }
    const active = Array.from(roots.values());
    const waiting = active.filter((entry) => entry.status !== "working");
    const entries = [...waiting, ...active.filter((entry) => entry.status === "working")];
    let resultUntil = Infinity;
    for (const [id, prior] of tracked) {
      if (roots.has(id) || entries.length >= 5) continue;
      const thread = yield* projections.getThreadShell(id);
      if (!thread) continue;
      const status = threadActivityStatus(thread);
      if (
        (status !== "completed" && status !== "failed") ||
        thread.archivedAt ||
        thread.deletedAt ||
        isSnoozed(thread, now) ||
        thread.latestRunId !== prior.run ||
        !thread.latestRunCompletedAt
      )
        continue;
      const completedAt = DateTime.toEpochMillis(thread.latestRunCompletedAt);
      const resultAt =
        status === "failed"
          ? completedAt
          : prior.resultAt === "waiting"
            ? now + completionConfirmationMs
            : (prior.resultAt ?? completedAt + completionConfirmationMs);
      const confirming = now < resultAt;
      const until = resultAt + activityResultRetentionMs;
      if (until - now < 3000) continue;
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project) || project.value.archivedAt) continue;
      if (confirming) yield* wake;
      else resultUntil = Math.min(resultUntil, until);
      entries.push({
        thread,
        run: prior.run,
        resultAt,
        project: clip(project.value.title),
        status: confirming ? "working" : status,
      });
    }
    tracked.clear();
    for (const entry of entries.slice(0, 5)) {
      tracked.set(entry.thread.id, {
        run: entry.run,
        resultAt: entry.resultAt,
      });
    }
    const hero = entries[0];
    if (!hero) return { kind: "end" } as const;
    const row = ({ thread, project, status }: typeof hero): LiveRow => ({
      thread: clip(thread.title),
      threadId: thread.id,
      project,
      status,
    });
    return {
      kind: "update",
      working: entries.filter((entry) => entry.status === "working").length,
      waiting: waiting.length,
      ...row(hero),
      model: clip(hero.thread.modelSelection.model),
      run: hero.run,
      others: entries.slice(1, 5).map(row),
      ...(Number.isFinite(resultUntil) ? { resultUntil } : {}),
    } satisfies LiveSnapshot;
  });
  const sync = Effect.fn("MobilePush.syncLive")(function* () {
    const rows = yield* registrations.all;
    for (const [id, sent] of last)
      if (!sameActivity(rows.get(id), sent.registration)) last.delete(id);
    if (!rows.values().some((row) => row.channel)) {
      tracked.clear();
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    const current = yield* snapshot(now);
    const freshResults = new Set<string>();
    for (const [id, { resultAt }] of tracked) {
      if (typeof resultAt === "number" && now - resultAt <= resultFreshnessMs) freshResults.add(id);
    }
    const secret = yield* privateKey;
    yield* Effect.forEach(
      rows.values(),
      (row) =>
        Effect.gen(function* () {
          const { channel, sessionId } = row;
          if (!channel) return;
          const prior = last.get(sessionId);
          const state: LiveSnapshot =
            current.kind === "update" &&
            !current.working &&
            !current.waiting &&
            prior?.state.kind !== "update"
              ? { kind: "end" }
              : current;
          if (
            prior &&
            now < prior.nextAt &&
            (Equal.equals(prior.state, state) || (prior.retryDelay > 0 && state.kind !== "end"))
          )
            return;
          last.delete(sessionId);
          if (
            !(yield* authorized(row)) ||
            !sameActivity((yield* registrations.all).get(sessionId), row)
          )
            return;
          const keys = pushKeys(secret, row.publicKey, row.installation);
          const urgent =
            row.activityFormat === "grouped-v2" &&
            isUrgentActivity(prior?.accepted, state, row.onlyWhenNeeded === true, freshResults);
          const envelope = {
            ...sealActivity(keys, state, channel, now, row.activityFormat),
            ...(urgent ? { urgent } : {}),
          };
          const status = yield* Effect.tryPromise({
            try: (signal) => postAlert(fetch, row, keys.sender, envelope, signal),
            catch: () => new MobilePushError({ reason: "delivery_failed" }),
          }).pipe(Effect.orElseSucceed(() => 503));
          if (status === 410 || status === 403) {
            yield* registrations.setChannel(sessionId, row.publicKey, null, row);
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
          const repeat =
            status === 204 && state.kind === "update"
              ? Math.min(heartbeat, (state.resultUntil ?? Infinity) - now)
              : Infinity;
          last.set(sessionId, {
            registration: row,
            state,
            accepted: status === 204 ? state : prior?.accepted,
            nextAt: now + (retryDelay || repeat),
            retryDelay,
          });
        }).pipe(Effect.catchCause(() => Effect.logWarning("Live activity recipient failed"))),
      { concurrency: 4, discard: true },
    );
  });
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
