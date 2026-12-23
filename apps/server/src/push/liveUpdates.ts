import {
  type AuthSessionId,
  type OrchestrationV2DomainEvent,
  type ThreadId,
  isOrchestrationV2RunSettled,
  MobilePushError,
} from "@supaterm/contracts";
import {
  type ActivityRow,
  activityCounts,
  activityRows,
  compareActivity,
  isActivityResult,
} from "@supaterm/shared/mobileActivity";
import {
  activityResultRetentionMs,
  batchedPushRevision,
  clearingPushRevision,
  pushKeys,
} from "@supaterm/shared/mobilePush";
import { turnItemUpdateCanEndBackgroundWork } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import {
  type Alert,
  type AlertItem,
  type LiveRow,
  type LiveSnapshot,
  postAlert,
  sealActivity,
  sealAlert,
} from "./delivery.ts";
import { type makeRegistrations, type Registration, sameActivity } from "./registrations.ts";
import type { makeSentAlerts, SentAlert } from "./sentAlerts.ts";

const completionConfirmationMs = 5_000;
const heartbeatMs = 300_000;
const resultFreshnessMs = 120_000;
const waitFreshnessMs = 180_000;
const emptyConfirmationMs = 5_000;
const routineSpacingMs = 5_000;
const cosmeticSpacingMs = 15_000;
const slowLaneMs = 5_000;
const readRetentionMs = 600_000;
const clearLifetime = 86_400;
const clearRetryMs = 60_000;
const clearedPerPush = 40;
// Apple throttles background pushes past two or three an hour, so three may go at once and then
// one every 20 minutes. Each carries the recent list, so a dropped one is made up by the next.
const clearSpacingMs = 20 * 60_000;
const clearBurstMs = 2 * clearSpacingMs;
const changes = new Set([
  "run.created",
  "run.updated",
  "runtime-request.updated",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.marked-done",
  "thread.reopened",
  "thread.visit-recorded",
  "thread.marked-unread",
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
const fastChanges = new Set(["run.created", "run.updated", "runtime-request.updated"]);
const userCards = ["secret_request", "link_request"];

export const changesMobileActivity = (event: OrchestrationV2DomainEvent) =>
  changes.has(event.type) ||
  (event.type === "turn-item.updated" &&
    (turnItemUpdateCanEndBackgroundWork(event.payload) ||
      [...userCards, "user_message"].includes(event.payload.type)));

const changesQuickly = (event: OrchestrationV2DomainEvent) =>
  fastChanges.has(event.type) ||
  (event.type === "turn-item.updated" && userCards.includes(event.payload.type));

const bounded = (value: string, size: number) =>
  Array.from(value.slice(0, size * 2))
    .slice(0, size)
    .join("");
const clip = (value: string) => bounded(value, 80);

interface Accepted {
  readonly snapshot: LiveSnapshot;
  readonly identities: ReadonlySet<string>;
}

/** What the gateway last confirmed for one phone, and when it may hear again. */
export type LiveDelivery =
  | { readonly _tag: "Accepted"; readonly accepted: Accepted; readonly sentAt: number }
  | {
      readonly _tag: "Backoff";
      readonly accepted: Accepted | null;
      readonly attempted: LiveSnapshot;
      readonly retryAt: number;
      readonly delay: number;
      readonly sentAt: number;
    }
  | {
      readonly _tag: "RateLimited";
      readonly accepted: Accepted | null;
      readonly retryAt: number;
      readonly delay: number;
      readonly sentAt: number;
    };

export type LivePlan =
  | { readonly _tag: "Send"; readonly urgent: boolean }
  | { readonly _tag: "Wait"; readonly until: number };

const shape = (snapshot: LiveSnapshot) =>
  snapshot.kind === "end"
    ? "end"
    : JSON.stringify([
        snapshot.working,
        snapshot.waiting,
        snapshot.completed,
        snapshot.failed,
        [snapshot, ...snapshot.others].map((row) => [row.threadId, row.status]),
      ]);

/** Decides whether one phone's card should be sent now or when to look again. */
export function planLive(
  delivery: LiveDelivery | undefined,
  snapshot: LiveSnapshot,
  identities: ReadonlySet<string>,
  emptySince: number | undefined,
  now: number,
): LivePlan {
  if (delivery?._tag === "RateLimited" && now < delivery.retryAt)
    return { _tag: "Wait", until: delivery.retryAt };
  const accepted = delivery?.accepted ?? null;
  const repeat =
    delivery?._tag === "Accepted" && Equal.equals(accepted?.snapshot, snapshot)
      ? snapshot.kind === "end"
        ? Infinity
        : delivery.sentAt + heartbeatMs
      : delivery?._tag === "Backoff" && Equal.equals(delivery.attempted, snapshot)
        ? delivery.retryAt
        : undefined;
  const urgent = Array.from(identities).some((id) => !accepted?.identities.has(id));
  if (repeat !== undefined)
    return now < repeat ? { _tag: "Wait", until: repeat } : { _tag: "Send", urgent };
  if (snapshot.kind === "end" && accepted?.snapshot.kind === "update") {
    const until = (emptySince ?? now) + emptyConfirmationMs;
    if (now < until) return { _tag: "Wait", until };
  }
  if (urgent || !delivery) return { _tag: "Send", urgent };
  const previous = delivery._tag === "Backoff" ? delivery.attempted : accepted?.snapshot;
  const spacing =
    previous && shape(previous) === shape(snapshot) ? cosmeticSpacingMs : routineSpacingMs;
  const until = delivery.sentAt + spacing;
  return now < until ? { _tag: "Wait", until } : { _tag: "Send", urgent: false };
}

type ListedRow = ActivityRow & { readonly project: string };
type Identity = { readonly id: string; readonly item: AlertItem };
/** Result ids whose completion background work held, with when it was released. */
type Holds = ReadonlyMap<string, number | null>;

function trackHolds(holds: Holds, rows: ReadonlyArray<ActivityRow>, now: number) {
  const next = new Map<string, number | null>();
  for (const { held, result } of rows) {
    if (held) next.set(held.id, holds.get(held.id) ?? null);
    if (result && holds.has(result.id)) next.set(result.id, holds.get(result.id) ?? now);
  }
  return next;
}

function resultTimes(row: ActivityRow, holds: Holds) {
  const { result } = row;
  if (!result) return null;
  const effective = holds.get(result.id) ?? result.at;
  const confirmAt = result.status === "failed" ? effective : effective + completionConfirmationMs;
  return { result, effective, confirmAt, until: confirmAt + activityResultRetentionMs };
}

const alertItem = (row: ListedRow, kind: AlertItem["kind"], at: number) => ({
  kind,
  occurredAt: at,
  threadId: row.thread.id,
  thread: bounded(row.thread.title, 128),
  project: bounded(row.project, 80),
  model: bounded(row.thread.modelSelection.model, 64),
});

/** Every wait and confirmed result on the rows, and which of them are fresh enough to alert. */
function alertCandidates(
  rows: ReadonlyArray<ListedRow>,
  holds: Holds,
  serviceStart: number,
  now: number,
) {
  const present = new Set<string>();
  const fresh: Identity[] = [];
  let due = Infinity;
  for (const row of rows) {
    for (const wait of row.waits) {
      const id = `wait|${wait.source}|${wait.id}`;
      present.add(id);
      if (wait.at >= serviceStart && now - wait.at <= waitFreshnessMs)
        fresh.push({ id, item: alertItem(row, wait.status, wait.at) });
    }
    const times = resultTimes(row, holds);
    if (!times || row.waits.length) continue;
    const id = `result|${row.thread.id}|${times.result.id}`;
    present.add(id);
    if (times.effective < serviceStart) continue;
    if (now < times.confirmAt) due = Math.min(due, times.confirmAt);
    else if (now - times.effective <= resultFreshnessMs + completionConfirmationMs)
      fresh.push({
        id,
        item: { ...alertItem(row, times.result.status, times.effective), run: times.result.runId },
      });
  }
  return { present, fresh, due };
}

/** The card every phone should show, with completions confirming as working first. */
function cardSnapshot(
  rows: ReadonlyArray<ListedRow>,
  holds: Holds,
  serviceStart: number,
  now: number,
) {
  const shown: Array<LiveRow & { model: string; runId: string }> = [];
  let resultUntil = Infinity;
  let due = Infinity;
  for (const row of rows) {
    if (row.dismissed) continue;
    const times = resultTimes(row, holds);
    let status = row.status;
    if (times && isActivityResult(row.status)) {
      if (times.effective < serviceStart || now >= times.until) continue;
      if (now < times.confirmAt) {
        status = "working";
        due = Math.min(due, times.confirmAt);
      } else resultUntil = Math.min(resultUntil, times.until);
      due = Math.min(due, times.until);
    }
    shown.push({
      thread: clip(row.thread.title),
      threadId: row.thread.id,
      project: clip(row.project),
      status,
      at: row.at,
      model: clip(row.thread.modelSelection.model),
      runId: row.thread.activeRunId ?? row.waits[0]?.id ?? row.thread.latestRunId ?? row.thread.id,
      ...(times ? { run: times.result.runId } : {}),
    });
  }
  shown.sort((a, b) => compareActivity({ ...a, id: a.threadId }, { ...b, id: b.threadId }));
  const counts = activityCounts(shown);
  const [hero, ...others] = shown;
  const liveRow = ({ model: _model, runId: _runId, ...row }: (typeof shown)[number]): LiveRow =>
    row;
  const snapshot: LiveSnapshot = hero
    ? {
        kind: "update",
        ...liveRow(hero),
        ...counts,
        model: hero.model,
        // Android keeps a dismissed card hidden until `run` changes, so a finished run must not mask a new one.
        run: (shown.find((row) => row.status !== "completed") ?? hero).runId,
        others: others.slice(0, 4).map(liveRow),
        ...(!counts.working && !counts.waiting && Number.isFinite(resultUntil)
          ? { resultUntil }
          : {}),
      }
    : { kind: "end" };
  return { snapshot, shown: new Set(shown.slice(0, 5).map((row) => row.threadId)), due };
}

/** What the gateway's answer to a send means for that phone's delivery state. */
function nextLiveDelivery(
  prior: LiveDelivery | undefined,
  snapshot: LiveSnapshot,
  identities: ReadonlySet<string>,
  response: { readonly status: number; readonly retryAfter?: number | undefined },
  now: number,
): LiveDelivery {
  const accepted = prior?.accepted ?? null;
  const delay = Math.min(
    heartbeatMs,
    Math.max(10_000, (prior && prior._tag !== "Accepted" ? prior.delay : 0) * 2),
  );
  if (response.status === 204)
    return { _tag: "Accepted", accepted: { snapshot, identities }, sentAt: now };
  if (response.status === 429)
    return {
      _tag: "RateLimited",
      accepted,
      retryAt: now + (response.retryAfter ?? delay),
      delay,
      sentAt: now,
    };
  return {
    _tag: "Backoff",
    accepted,
    attempted: snapshot,
    retryAt: now + (response.status === 400 ? heartbeatMs : delay),
    delay,
    sentAt: now,
  };
}

export const makeActivityTracker = Effect.fn("MobilePush.activityTracker")(function* (
  registrations: Effect.Success<typeof makeRegistrations>,
  sentAlerts: Effect.Success<typeof makeSentAlerts>,
  privateKey: Effect.Effect<Uint8Array, MobilePushError>,
  authorized: (r: Registration) => Effect.Effect<boolean, MobilePushError>,
) {
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const fetch = yield* FetchHttpClient.Fetch;
  const serviceStart = yield* Clock.currentTimeMillis;
  const queue = yield* Queue.sliding<void>(1);
  const alertDeliveries = yield* Semaphore.make(4);
  let quick = false;
  let lastPass = 0;
  let due = Infinity;
  let emptySince: number | undefined;
  let present = new Set<string>();
  let holds: Holds = new Map();
  const recent = new Map<ThreadId, number>();
  const announced = new Set<string>();
  const reads = new Map<string, { readonly through: number; readonly seenAt: number }>();
  const clears = new Map<
    AuthSessionId,
    { readonly latest: string | undefined; readonly budget: number; readonly retryAt: number }
  >();
  const isRead = ({ threadId, at }: SentAlert["threads"][number]) =>
    (reads.get(threadId)?.through ?? 0) >= at;
  const live = new Map<AuthSessionId, { registration: Registration; delivery: LiveDelivery }>();

  const wake = (fast = true) =>
    Effect.suspend(() => {
      quick ||= fast;
      return Queue.offer(queue, undefined);
    });
  const observe = (event: OrchestrationV2DomainEvent) =>
    Effect.suspend(() => {
      if (event.type === "run.updated" && isOrchestrationV2RunSettled(event.payload.status))
        recent.set(event.threadId, DateTime.toEpochMillis(event.occurredAt));
      if (event.type === "thread.marked-unread") reads.delete(event.threadId);
      if (event.type === "thread.visit-recorded") {
        const { lastVisitedAt, opens } = event.payload;
        reads.set(event.threadId, {
          through: Math.max(
            reads.get(event.threadId)?.through ?? 0,
            lastVisitedAt ? DateTime.toEpochMillis(lastVisitedAt) : 0,
            opens?.openedAt ?? 0,
          ),
          seenAt: DateTime.toEpochMillis(event.occurredAt),
        });
      }
      return wake(changesQuickly(event));
    });

  const deliver = Effect.fn("MobilePush.deliver")(function* (
    registration: Registration,
    alert: Alert,
    expiresAt: number,
    current: (registration: Registration) => boolean = () => true,
  ) {
    const secret = yield* privateKey;
    const keys = pushKeys(secret, registration.publicKey, registration.installation);
    const envelope = sealAlert(keys, alert, expiresAt);
    for (const delay of [0, 2000, 10000, 30000]) {
      if (delay) {
        yield* Effect.sleep(delay);
        if (!current(registration)) return;
      }
      if ((yield* Clock.currentTimeMillis) >= expiresAt * 1000) return;
      if (!(yield* authorized(registration))) {
        yield* registrations.removeIfCurrent(registration);
        return;
      }
      const { status } = yield* Effect.tryPromise({
        try: (signal) => postAlert(fetch, registration, keys.sender, envelope, signal),
        catch: () => new MobilePushError({ reason: "delivery_failed" }),
      }).pipe(Effect.orElseSucceed(() => ({ status: 503 })));
      if (status === 204) return envelope.eventId;
      yield* Effect.logWarning("Push gateway refused delivery", {
        status,
        kind: alert.kind,
        gateway: registration.gateway,
      });
      if (status === 410 || status === 403) yield* registrations.removeIfCurrent(registration);
      if (![409, 429, 503].includes(status) || alert.kind === "test") return;
    }
  });

  const readThreads = Effect.fn("MobilePush.readActivityThreads")(function* (now: number) {
    for (const [id, at] of recent)
      if (now - at > activityResultRetentionMs + completionConfirmationMs + 60_000)
        recent.delete(id);
    const { threads } = yield* yield* projections.readShellSnapshot({
      location: "active",
      activityOnly: true,
    });
    const known = new Map(threads.map((thread) => [thread.id, thread]));
    const missing = Array.from(recent.keys()).filter((id) => !known.has(id));
    for (let depth = 0; missing.length && depth < 8; depth++) {
      const { threads: found } = yield* yield* projections.readShellSnapshot({
        threadIds: missing.splice(0),
      });
      for (const thread of found) known.set(thread.id, thread);
      for (const thread of found) {
        const parent = thread.lineage.parentThreadId;
        if (parent && !known.has(parent)) missing.push(parent);
      }
    }
    for (const thread of threads) {
      const parent = thread.lineage.parentThreadId;
      if (parent && !known.has(parent)) {
        const shell = yield* projections.getThreadShell(parent);
        if (shell) known.set(parent, shell);
      }
    }
    return known;
  });

  // Untraced: one lookup per listed row on every pass would flood traces with project reads.
  const listedRows = Effect.fnUntraced(function* (now: number) {
    const known = yield* readThreads(now);
    const titles = new Map<string, string | null>();
    const rows: ListedRow[] = [];
    for (const row of activityRows(known.values(), (id) => known.get(id), now)) {
      if (!titles.has(row.thread.projectId)) {
        const project = yield* projects.get(row.thread.projectId);
        titles.set(
          row.thread.projectId,
          Option.isNone(project) || project.value.archivedAt ? null : project.value.title,
        );
      }
      const project = titles.get(row.thread.projectId);
      if (project != null) rows.push({ ...row, project });
    }
    return rows;
  });

  const sendAlerts = Effect.fn("MobilePush.sendAlerts")(function* (
    recipients: Iterable<Registration>,
    fresh: ReadonlyArray<Identity>,
  ) {
    for (const registration of recipients) {
      if (registration.alerts === false) continue;
      const items = fresh
        .filter(({ item }) => item.kind !== "completed" || !registration.onlyWhenNeeded)
        .sort((a, b) =>
          compareActivity(
            { status: a.item.kind, at: a.item.occurredAt, id: a.id },
            { status: b.item.kind, at: b.item.occurredAt, id: b.id },
          ),
        );
      const groups =
        items.length > 1 && (registration.clientRevision ?? 1) >= batchedPushRevision
          ? [items]
          : items.map((entry) => [entry]);
      for (const group of groups) {
        const alert: Alert =
          group.length > 1
            ? { kind: "batch", items: group.map(({ item }) => item) }
            : group[0]!.item;
        const occurredAt = Math.max(...group.map(({ item }) => item.occurredAt));
        const threads = group.map(({ item }) => ({ threadId: item.threadId, at: item.occurredAt }));
        const current = () => group.every(({ id }) => present.has(id)) && !threads.every(isRead);
        yield* alertDeliveries
          .withPermits(1)(
            deliver(registration, alert, Math.floor(occurredAt / 1000) + 180, current),
          )
          .pipe(
            Effect.tap((eventId) =>
              eventId === undefined || (registration.clientRevision ?? 1) < clearingPushRevision
                ? Effect.void
                : sentAlerts
                    .record(registration.sessionId, { eventId, threads })
                    .pipe(Effect.andThen(threads.every(isRead) ? wake(false) : Effect.void)),
            ),
            Effect.catchCause(() =>
              Effect.logWarning("Mobile push recipient failed", {
                gateway: registration.gateway,
                kind: alert.kind,
              }),
            ),
            Effect.forkScoped,
          );
      }
    }
  });

  const sendClear = Effect.fn("MobilePush.sendClear")(function* (
    registration: Registration,
    read: ReadonlyArray<string>,
    now: number,
  ) {
    const { sessionId } = registration;
    const latest = read.at(-1);
    const prior = clears.get(sessionId) ?? { latest: undefined, budget: 0, retryAt: 0 };
    if (latest === undefined || latest === prior.latest) return Infinity;
    const openAt = Math.max(prior.retryAt, prior.budget - clearBurstMs);
    if (now < openAt) return openAt;
    if (!(yield* authorized(registration))) return Infinity;
    const keys = pushKeys(yield* privateKey, registration.publicKey, registration.installation);
    const envelope = sealAlert(
      keys,
      { kind: "clear", events: read.slice(-clearedPerPush) },
      Math.floor(now / 1000) + clearLifetime,
    );
    const { status } = yield* Effect.tryPromise({
      try: (signal) => postAlert(fetch, registration, keys.sender, envelope, signal, "clear"),
      catch: () => new MobilePushError({ reason: "delivery_failed" }),
    }).pipe(Effect.orElseSucceed(() => ({ status: 503 })));
    if (status !== 204)
      yield* Effect.logWarning("Clearing read mobile alerts failed", {
        status,
        gateway: registration.gateway,
      });
    if (status === 410 || status === 403) {
      yield* registrations.removeIfCurrent(registration);
      return Infinity;
    }
    if ([409, 429, 503].includes(status)) {
      clears.set(sessionId, { ...prior, retryAt: now + clearRetryMs });
      return now + clearRetryMs;
    }
    const budget = status === 204 ? Math.max(prior.budget, now) + clearSpacingMs : prior.budget;
    clears.set(sessionId, { latest, budget, retryAt: 0 });
    return Infinity;
  });

  const clearRead = Effect.fn("MobilePush.clearRead")(function* (
    recipients: ReadonlyMap<AuthSessionId, Registration>,
    now: number,
  ) {
    for (const id of clears.keys()) if (!recipients.has(id)) clears.delete(id);
    const phones = yield* sentAlerts.settle(recipients, isRead);
    for (const [id, { seenAt }] of reads) if (now - seenAt > readRetentionMs) reads.delete(id);
    const waits = yield* Effect.forEach(
      Array.from(recipients.values()).filter(
        ({ alerts, clientRevision = 1 }) =>
          alerts !== false && clientRevision >= clearingPushRevision,
      ),
      (registration) =>
        sendClear(registration, phones.get(registration.sessionId)?.read ?? [], now).pipe(
          Effect.catchCause(() =>
            Effect.as(Effect.logWarning("Clearing read mobile alerts failed"), Infinity),
          ),
        ),
      { concurrency: 4 },
    );
    return Math.min(Infinity, ...waits);
  });

  const sendCard = Effect.fn("MobilePush.sendCard")(function* (
    registration: Registration & { channel: string },
    snapshot: LiveSnapshot,
    identities: ReadonlySet<string>,
    now: number,
  ) {
    const { sessionId, channel } = registration;
    const prior = live.get(sessionId)?.delivery;
    const plan = planLive(prior, snapshot, identities, emptySince, now);
    if (plan._tag === "Wait") return plan.until;
    if (
      !(yield* authorized(registration)) ||
      !sameActivity((yield* registrations.all).get(sessionId), registration)
    )
      return Infinity;
    const keys = pushKeys(yield* privateKey, registration.publicKey, registration.installation);
    const envelope = {
      ...sealActivity(
        keys,
        snapshot,
        channel,
        now,
        registration.activityFormat,
        registration.clientRevision,
      ),
      ...(plan.urgent ? { urgent: true } : {}),
    };
    const response = yield* Effect.tryPromise({
      try: (signal) => postAlert(fetch, registration, keys.sender, envelope, signal, "live"),
      catch: () => new MobilePushError({ reason: "delivery_failed" }),
    }).pipe(Effect.orElseSucceed(() => ({ status: 503 })));
    if (response.status === 410 || response.status === 403) {
      yield* registrations.setChannel(sessionId, registration.publicKey, null, registration);
      live.delete(sessionId);
      return Infinity;
    }
    if (response.status !== 204)
      yield* Effect.logWarning("Live activity delivery failed", {
        status: response.status,
        gateway: registration.gateway,
      });
    const delivery = nextLiveDelivery(prior, snapshot, identities, response, now);
    live.set(sessionId, { registration, delivery });
    const next = planLive(delivery, snapshot, identities, emptySince, now);
    return next._tag === "Wait" ? next.until : now;
  });

  const pass = Effect.fn("MobilePush.activityPass")(function* () {
    const recipients = yield* registrations.all;
    const now = yield* Clock.currentTimeMillis;
    lastPass = now;
    if (!recipients.size) {
      live.clear();
      due = Infinity;
      return;
    }
    for (const [id, sent] of live)
      if (!sameActivity(recipients.get(id), sent.registration)) live.delete(id);
    const rows = yield* listedRows(now);
    holds = trackHolds(holds, rows, now);
    const alerts = alertCandidates(rows, holds, serviceStart, now);
    present = alerts.present;
    for (const id of announced) if (!present.has(id)) announced.delete(id);
    const fresh = alerts.fresh.filter(({ id }) => !announced.has(id));
    for (const { id } of fresh) announced.add(id);
    yield* sendAlerts(
      recipients.values(),
      fresh.filter(({ item }) => !isRead({ threadId: item.threadId, at: item.occurredAt })),
    );
    const clearDue = yield* clearRead(recipients, now);
    const bound = Array.from(recipients.values()).flatMap((row) =>
      row.channel ? [{ ...row, channel: row.channel }] : [],
    );
    if (!bound.length) {
      due = Math.min(alerts.due, clearDue);
      return;
    }
    const card = cardSnapshot(rows, holds, serviceStart, now);
    if (card.snapshot.kind === "end") emptySince ??= now;
    else emptySince = undefined;
    const identitiesFor = (registration: Registration) =>
      new Set(
        alerts.fresh.flatMap(({ id, item }) =>
          card.shown.has(item.threadId) &&
          (item.kind !== "completed" || !registration.onlyWhenNeeded)
            ? [id]
            : [],
        ),
      );
    const waits = yield* Effect.forEach(
      bound,
      (registration) =>
        sendCard(registration, card.snapshot, identitiesFor(registration), now).pipe(
          Effect.catchCause(() =>
            Effect.as(Effect.logWarning("Live activity recipient failed"), Infinity),
          ),
        ),
      { concurrency: 4 },
    );
    due = Math.min(alerts.due, card.due, clearDue, ...waits);
  });

  yield* wake();
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const woken =
      due > now
        ? yield* Queue.take(queue).pipe(
            Effect.timeoutOption(Math.min(due, now + heartbeatMs) - now),
          )
        : Option.none();
    if (Option.isSome(woken)) {
      const fast = quick;
      quick = false;
      const settle = fast ? 1_000 : Math.max(1_000, lastPass + slowLaneMs - now);
      yield* Effect.sleep(settle);
    }
    yield* pass().pipe(
      Effect.catchCause(() =>
        Effect.logWarning("Live activity sync failed").pipe(
          Effect.andThen(Effect.sleep("10 seconds")),
        ),
      ),
    );
  }).pipe(Effect.forever, Effect.forkScoped);
  return { wake, observe, deliver };
});
