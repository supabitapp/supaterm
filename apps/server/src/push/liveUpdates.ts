import type { AuthSessionId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  isOrchestrationV2RunSettled,
} from "@supaterm/contracts/orchestrationV2";
import { MobilePushError } from "@supaterm/contracts/rpc";
import {
  type ActivityRow,
  type ActivityWait,
  activityCounts,
  activityRows,
  compareActivity,
  isActivityResult,
} from "@supaterm/shared/mobileActivity";
import {
  activityResultRetentionMs,
  batchedPushRevision,
  clearingPushRevision,
  completionPushRevision,
  pushKeys,
} from "@supaterm/shared/mobilePush";
import { turnItemUpdateCanEndBackgroundWork } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { makeClearAlerts } from "./clearAlerts.ts";
import {
  type Alert,
  type AlertItem,
  type LiveRow,
  type LiveSnapshot,
  makePostPush,
  sealActivity,
  sealAlert,
  sealCompletion,
} from "./delivery.ts";
import { type AlertEntry, makeHeldAlerts } from "./heldAlerts.ts";
import { type makeRegistrations, type Registration, sameActivity } from "./registrations.ts";
import type { AlertThread, makeSentAlerts } from "./sentAlerts.ts";

const completionConfirmationMs = 5_000;
const heartbeatMs = 300_000;
const resultFreshnessMs = 120_000;
const waitFreshnessMs = 180_000;
const emptyConfirmationMs = 5_000;
const routineSpacingMs = 5_000;
const cosmeticSpacingMs = 15_000;
const slowLaneMs = 5_000;
const readRetentionMs = 600_000;
const alertLifetimeMs = 180_000;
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
/** A completion background work held: when it was released, and from when a visit has seen it. */
interface Hold {
  readonly updatedAt: number;
  readonly released: { readonly at: number; readonly readFrom: number } | null;
}
type Holds = ReadonlyMap<string, Hold>;

function trackHolds(holds: Holds, rows: ReadonlyArray<ActivityRow>, now: number) {
  const next = new Map<string, Hold>();
  for (const { held, result, thread } of rows) {
    const updatedAt = DateTime.toEpochMillis(thread.updatedAt);
    if (held) next.set(held.id, { updatedAt, released: holds.get(held.id)?.released ?? null });
    const hold = result && holds.get(result.id);
    if (!hold) continue;
    // Clients report a visit with the thread's update time, which precedes this pass.
    const readFrom = updatedAt > hold.updatedAt ? Math.min(updatedAt, now) : now;
    next.set(result.id, { ...hold, released: hold.released ?? { at: now, readFrom } });
  }
  return next;
}

function resultTimes(row: ActivityRow, holds: Holds) {
  const { result } = row;
  if (!result) return null;
  const { at: effective, readFrom } = holds.get(result.id)?.released ?? {
    at: result.at,
    readFrom: result.at,
  };
  const confirmAt = result.status === "failed" ? effective : effective + completionConfirmationMs;
  return { result, effective, readFrom, confirmAt, until: confirmAt + activityResultRetentionMs };
}

const alertThread = ({ item, readFrom }: AlertEntry): AlertThread => ({
  threadId: item.threadId,
  at: readFrom,
});

const alertItem = (
  row: Pick<ListedRow, "thread" | "project">,
  kind: AlertItem["kind"],
  at: number,
) => ({
  kind,
  occurredAt: at,
  threadId: row.thread.id,
  thread: bounded(row.thread.title, 128),
  project: bounded(row.project, 80),
  model: bounded(row.thread.modelSelection.model, 64),
});

const waitAlertId = (wait: ActivityWait) => `wait|${wait.source}|${wait.id}`;

/** Every wait and result on the rows, and which of them are fresh enough to alert. */
function alertCandidates(
  rows: ReadonlyArray<ListedRow>,
  holds: Holds,
  isHeld: (threadId: ThreadId, id: string) => boolean,
  serviceStart: number,
  now: number,
) {
  const present = new Set<string>();
  const fresh: AlertEntry[] = [];
  let due = Infinity;
  for (const row of rows) {
    for (const wait of row.waits) {
      const id = waitAlertId(wait);
      present.add(id);
      if (wait.at >= serviceStart && now - wait.at <= waitFreshnessMs)
        fresh.push({ id, item: alertItem(row, wait.status, wait.at), readFrom: wait.at });
    }
    const times = resultTimes(row, holds);
    if (!times || row.waits.length) continue;
    const id = `result|${row.thread.id}|${times.result.id}`;
    present.add(id);
    const held = isHeld(row.thread.id, id);
    if (times.effective < serviceStart && !held) continue;
    // Record computer holds before confirmation so a restart during the wait cannot lose one.
    const confirming = now < times.confirmAt;
    if (confirming) due = Math.min(due, times.confirmAt);
    if (held || now - times.effective <= resultFreshnessMs + completionConfirmationMs)
      fresh.push({
        id,
        confirming,
        readFrom: times.readFrom,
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
  const post = makePostPush(yield* FetchHttpClient.Fetch);
  const clearAlerts = makeClearAlerts(registrations, sentAlerts, privateKey, authorized, post);
  const serviceStart = yield* Clock.currentTimeMillis;
  const queue = yield* Queue.sliding<void>(1);
  const completion = yield* Latch.make();
  const alertDeliveries = yield* Semaphore.make(4);
  // The gateway holds completions open to group them, which must not delay other alerts.
  const completionDeliveries = yield* Semaphore.make(4);
  let quick = false;
  let lastPass = 0;
  let due = Infinity;
  let emptySince: number | undefined;
  let present = new Set<string>();
  let holds: Holds = new Map();
  const recent = new Map<ThreadId, number>();
  const announced = new Set<string>();
  /** How far each thread was read lately, for alerts not recorded as sent yet. */
  const reads = new Map<string, number>();
  const isRead = ({ threadId, at }: AlertThread) => (reads.get(threadId) ?? 0) >= at;
  const heldAlerts = yield* makeHeldAlerts((threadId, at) => isRead({ threadId, at }));
  /** Alerts for results their thread no longer shows, until delivery stops retrying them. */
  const hiddenAlerts = new Map<string, number>();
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
      // A completion must persist its hold even if a restart interrupts the usual event debounce.
      if (event.type === "run.updated" && event.payload.status === "completed")
        completion.openUnsafe();
      heldAlerts.noteMessage(event);
      const woken = wake(changesQuickly(event));
      if (event.type === "thread.marked-unread") reads.delete(event.threadId);
      if (event.type !== "thread.visit-recorded") return woken;
      const { lastVisitedAt, opens } = event.payload;
      reads.set(
        event.threadId,
        Math.max(
          reads.get(event.threadId) ?? 0,
          lastVisitedAt ? DateTime.toEpochMillis(lastVisitedAt) : 0,
          opens?.openedAt ?? 0,
        ),
      );
      return Effect.andThen(sentAlerts.settle(isRead), woken);
    });

  const deliver = Effect.fn("MobilePush.deliver")(function* (
    registration: Registration,
    alert: Alert,
    expiresAt: number,
    entries: ReadonlyArray<AlertEntry> = [],
  ) {
    const secret = yield* privateKey;
    const keys = pushKeys(secret, registration.publicKey, registration.installation);
    const clientRevision = registration.clientRevision ?? 1;
    const compact =
      clientRevision >= completionPushRevision ? sealCompletion(keys, alert, expiresAt) : undefined;
    const envelope = compact ?? sealAlert(keys, alert, expiresAt);
    const deliveries = compact ? completionDeliveries : alertDeliveries;
    const threads = entries.map(alertThread);
    const stale = () =>
      threads.length > 0 && (threads.every(isRead) || !entries.every(({ id }) => present.has(id)));
    const attempt = Effect.fnUntraced(function* (first: boolean) {
      if (stale() || (yield* Clock.currentTimeMillis) >= expiresAt * 1000) return null;
      if (!(yield* authorized(registration))) {
        yield* registrations.removeIfCurrent(registration);
        return null;
      }
      // Recorded before sending: a phone can show an alert whose acknowledgement never arrives.
      if (first && threads.length && clientRevision >= clearingPushRevision) {
        yield* sentAlerts.record(registration.sessionId, envelope.eventId, threads);
        yield* sentAlerts.settle(isRead);
      }
      return yield* post(compact ? "completion" : "send", registration, keys.sender, envelope);
    });
    let retryAfter = 0;
    for (const backoff of [0, 2000, 10000, 30000]) {
      if (backoff) {
        const delay = Math.max(backoff, retryAfter);
        if ((yield* Clock.currentTimeMillis) + delay >= expiresAt * 1000) return false;
        yield* Effect.sleep(delay);
      }
      const response = yield* deliveries.withPermits(1)(attempt(!backoff));
      if (!response) return false;
      const { status } = response;
      if (status === 204) return true;
      yield* Effect.logWarning("Push gateway refused delivery", {
        status,
        kind: alert.kind,
        gateway: registration.gateway,
      });
      if (status === 410 || status === 403) yield* registrations.removeIfCurrent(registration);
      if (![409, 429, 503].includes(status) || alert.kind === "test") break;
      retryAfter = response.retryAfter ?? 0;
    }
    return false;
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
    const missing = Array.from(new Set([...recent.keys(), ...heldAlerts.threadIds()])).filter(
      (id) => !known.has(id),
    );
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

  const projectTitle = Effect.fnUntraced(function* (id: ProjectId) {
    const project = yield* projects.get(id);
    return Option.isNone(project) || project.value.archivedAt ? null : project.value.title;
  });

  // Untraced: one lookup per listed row on every pass would flood traces with project reads.
  const listedRows = Effect.fnUntraced(function* (
    known: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
    now: number,
  ) {
    const titles = new Map<ProjectId, string | null>();
    const rows: ListedRow[] = [];
    const wasAnnounced = (wait: ActivityWait) => announced.has(waitAlertId(wait));
    for (const row of activityRows(known.values(), (id) => known.get(id), now, wasAnnounced)) {
      const { projectId } = row.thread;
      if (!titles.has(projectId)) titles.set(projectId, yield* projectTitle(projectId));
      const project = titles.get(projectId);
      if (project != null) rows.push({ ...row, project });
    }
    return rows;
  });

  const sendAlerts = Effect.fn("MobilePush.sendAlerts")(function* (
    recipients: Iterable<Registration>,
    fresh: ReadonlyArray<AlertEntry>,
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
        const expiresAt = Math.floor((occurredAt + alertLifetimeMs) / 1000);
        yield* deliver(registration, alert, expiresAt, group).pipe(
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

  /** Sends what is new, apart from finished turns someone at a computer may still read. */
  const announce = Effect.fn("MobilePush.announce")(function* (
    recipients: Iterable<Registration>,
    fresh: ReadonlyArray<AlertEntry>,
    known: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
    rows: ReadonlyArray<ListedRow>,
    now: number,
  ) {
    const listed = new Set(rows.map((row) => row.thread.id));
    const reviewed = yield* heldAlerts.review(
      fresh.filter(({ id }) => !announced.has(id)),
      known,
      listed,
      now,
    );
    for (const id of reviewed.read) announced.add(id);
    const send = [...reviewed.send];
    for (const { id } of send) announced.add(id);
    for (const { id, threadId, run, readFrom } of reviewed.hidden) {
      const thread = known.get(threadId);
      const project = thread && (yield* projectTitle(thread.projectId));
      if (!thread || project == null) continue;
      hiddenAlerts.set(id, now + alertLifetimeMs);
      send.push({
        id,
        readFrom,
        item: { ...alertItem({ thread, project }, "completed", now), run },
      });
    }
    for (const [id, until] of hiddenAlerts)
      if (now < until) present.add(id);
      else hiddenAlerts.delete(id);
    yield* sendAlerts(
      recipients,
      send.filter((entry) => !isRead(alertThread(entry))),
    );
    return reviewed.due;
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
    const response = yield* post("live", registration, keys.sender, envelope);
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
    yield* sentAlerts.retain(recipients);
    for (const [id, through] of reads) if (now - through > readRetentionMs) reads.delete(id);
    if (!recipients.size) {
      live.clear();
      yield* heldAlerts.clear;
      due = Infinity;
      return;
    }
    for (const [id, sent] of live)
      if (!sameActivity(recipients.get(id), sent.registration)) live.delete(id);
    const known = yield* readThreads(now);
    const rows = yield* listedRows(known, now);
    holds = trackHolds(holds, rows, now);
    const alerts = alertCandidates(rows, holds, heldAlerts.holds, serviceStart, now);
    present = alerts.present;
    for (const id of announced) if (!present.has(id)) announced.delete(id);
    const heldDue = yield* announce(recipients.values(), alerts.fresh, known, rows, now);
    const clearDue = yield* clearAlerts(recipients.values(), now);
    const bound = Array.from(recipients.values()).flatMap((row) =>
      row.channel ? [{ ...row, channel: row.channel }] : [],
    );
    if (!bound.length) {
      due = Math.min(alerts.due, heldDue, clearDue);
      return;
    }
    const card = cardSnapshot(rows, holds, serviceStart, now);
    if (card.snapshot.kind === "end") emptySince ??= now;
    else emptySince = undefined;
    const identitiesFor = (registration: Registration) =>
      new Set(
        alerts.fresh.flatMap(({ id, item, confirming }) =>
          !confirming &&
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
    due = Math.min(alerts.due, heldDue, card.due, clearDue, ...waits);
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
      yield* completion.await.pipe(Effect.timeoutOption(settle));
      yield* completion.close;
    }
    yield* pass().pipe(
      Effect.catchCause(() =>
        Effect.logWarning("Live activity sync failed").pipe(
          Effect.andThen(Effect.sleep("10 seconds")),
        ),
      ),
    );
  }).pipe(Effect.forever, Effect.forkScoped);
  /** The phone dropped this host from its card, so binding the same card again must resend it. */
  const forgetCard = (sessionId: AuthSessionId) => Effect.sync(() => void live.delete(sessionId));
  return { wake, observe, deliver, forgetCard };
});
