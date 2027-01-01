import { ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import { threadActivity } from "@supaterm/shared/mobileActivity";
import { isSnoozed } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { AlertItem } from "./delivery.ts";

/** How long a finished turn waits to be read before phones alert, while someone is at a computer. */
export const PHONE_ALERT_HOLD_MS = 2 * 60_000;
// A result a restart left waiting still alerts when it is at most this old.
const restartedMaxAgeMs = 5 * 60_000;

const HeldAlert = Schema.Struct({
  threadId: ThreadId,
  id: Schema.String,
  run: Schema.String,
  /** When the result landed. */
  at: Schema.Finite,
  /** A visit from this time on has seen the result. */
  readFrom: Schema.Finite,
  until: Schema.Finite,
});
type HeldAlert = typeof HeldAlert.Type;

/** Something a phone may be alerted about. A visit from `readFrom` on has seen it. */
export interface AlertEntry {
  readonly id: string;
  readonly item: AlertItem;
  readonly confirming?: boolean;
  readonly readFrom: number;
}

type Threads = ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;

const document = Schema.fromJsonString(Schema.Array(HeldAlert));
const encode = Schema.encodeEffect(document);
const decode = Schema.decodeUnknownOption(document);
const name = "mobile-push-held-v1";

/** What became of a held result its thread no longer shows, or null when it was replaced. */
function hiddenResult(
  thread: OrchestrationV2ThreadShell | undefined,
  listed: boolean,
  now: number,
): "pending" | "quiet" | null {
  if (!thread || thread.archivedAt || thread.deletedAt || isSnoozed(thread, now)) return null;
  const activity = threadActivity(thread);
  if (!activity) return thread.status === "completed" && thread.latestRunQuiet ? "quiet" : null;
  return activity.kind !== "result" || listed ? "pending" : null;
}

/** Finished turns whose alert waits for someone at a computer to read them first. */
export const makeHeldAlerts = Effect.fn("MobilePush.heldAlerts")(function* (
  visitedSince: (threadId: ThreadId, at: number) => boolean,
) {
  const secrets = yield* ServerSecretStore;
  const background = yield* BackgroundPolicy.BackgroundPolicy;
  const settings = yield* ServerSettings.ServerSettingsService;
  const startedAt = yield* Clock.currentTimeMillis;
  const stored = yield* secrets
    .get(name)
    .pipe(
      Effect.catch(() =>
        Effect.as(Effect.logWarning("Cannot read held mobile alerts"), Option.none<Uint8Array>()),
      ),
    );
  const saved = Option.flatMap(stored, (bytes) => decode(new TextDecoder().decode(bytes)));
  let held: ReadonlyMap<ThreadId, HeldAlert> = new Map(
    Option.getOrElse(saved, () => [])
      .filter(({ at }) => startedAt - at <= restartedMaxAgeMs)
      .map((alert) => [alert.threadId, alert]),
  );
  let lastUserMessage: { readonly at: number; readonly fromPhone: boolean } | undefined;
  let persisted = true;

  const replace = Effect.fnUntraced(function* (next: ReadonlyMap<ThreadId, HeldAlert>) {
    const unchanged =
      next.size === held.size && Array.from(next).every(([id, alert]) => held.get(id) === alert);
    if (unchanged && persisted) return;
    held = next;
    persisted = yield* encode([...next.values()]).pipe(
      Effect.flatMap((json) => secrets.set(name, new TextEncoder().encode(json))),
      Effect.tapError(() => Effect.logWarning("Cannot save held mobile alerts")),
      Effect.isSuccess,
    );
  });

  const waitsForComputer = Effect.gen(function* () {
    const enabled = yield* settings.getSettings.pipe(
      Effect.map((current) => current.holdPhoneAlertsAtComputer),
      Effect.orElseSucceed(() => true),
    );
    if (!enabled) return false;
    const { leases } = yield* background.snapshot;
    return BackgroundPolicy.isComputerInUse(
      leases,
      lastUserMessage?.fromPhone ? lastUserMessage.at : null,
    );
  });

  const isRead = ({ threadId, readFrom }: HeldAlert, threads: Threads) => {
    const visited = threads.get(threadId)?.lastVisitedAt;
    return (
      visitedSince(threadId, readFrom) ||
      (visited != null && DateTime.toEpochMillis(visited) >= readFrom)
    );
  };

  /** Splits new alerts into those to send now and those that wait, and returns when to look again. */
  const review = Effect.fn("MobilePush.reviewHeldAlerts")(function* (
    fresh: ReadonlyArray<AlertEntry>,
    threads: Threads,
    listed: ReadonlySet<ThreadId>,
    now: number,
  ) {
    const next = new Map(held);
    const shown = new Set<ThreadId>();
    const send: AlertEntry[] = [];
    const read: string[] = [];
    /** Released results that a run with nothing to say has replaced in the thread. */
    const hidden: HeldAlert[] = [];
    let due = Infinity;
    for (const entry of fresh) {
      const { kind, occurredAt: at, run } = entry.item;
      const threadId = ThreadId.make(entry.item.threadId);
      if (kind === "approval" || kind === "user_input") {
        send.push(entry);
        continue;
      }
      const prior = next.get(threadId);
      next.delete(threadId);
      shown.add(threadId);
      let alert = prior?.id === entry.id ? prior : undefined;
      if (
        !alert &&
        kind === "completed" &&
        run !== undefined &&
        now - at < PHONE_ALERT_HOLD_MS &&
        (yield* waitsForComputer)
      ) {
        // Back-to-back turns nobody reads keep the first deadline, so they cannot postpone it.
        const carried = prior && !isRead(prior, threads) ? prior.until : Infinity;
        const until = Math.min(carried, at + PHONE_ALERT_HOLD_MS);
        alert = { threadId, id: entry.id, run, at, readFrom: entry.readFrom, until };
      }
      if (!alert) {
        if (!entry.confirming) send.push(entry);
      } else if (isRead(alert, threads)) read.push(entry.id);
      else if (entry.confirming || now < alert.until) {
        next.set(threadId, alert);
        if (!entry.confirming) due = Math.min(due, alert.until);
      } else {
        // Android drops an alert older than the thread's last one, so a late one carries its send time.
        send.push({ ...entry, readFrom: alert.readFrom, item: { ...entry.item, occurredAt: now } });
      }
    }
    for (const [threadId, alert] of next) {
      if (shown.has(threadId)) continue;
      const state = isRead(alert, threads)
        ? null
        : hiddenResult(threads.get(threadId), listed.has(threadId), now);
      if (state === "pending") continue;
      if (state === "quiet" && now < alert.until) {
        due = Math.min(due, alert.until);
        continue;
      }
      next.delete(threadId);
      if (state === "quiet") hidden.push(alert);
    }
    yield* replace(next);
    return { send, read, hidden, due };
  });

  return {
    threadIds: () => held.keys(),
    holds: (threadId: ThreadId, id: string) => held.get(threadId)?.id === id,
    clear: Effect.suspend(() => replace(new Map())),
    /** A message from a phone means the user has left the computer, until it is used again. */
    noteMessage: (event: OrchestrationV2DomainEvent) => {
      if (event.type !== "turn-item.updated") return;
      const { payload } = event;
      if (payload.type !== "user_message" || payload.createdBy !== "user") return;
      const at = DateTime.toEpochMillis(payload.startedAt ?? event.occurredAt);
      if (!lastUserMessage || at >= lastUserMessage.at)
        lastUserMessage = { at, fromPhone: payload.creationSource === "mobile" };
    },
    review,
  };
});
