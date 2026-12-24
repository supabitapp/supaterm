import { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const AlertThread = Schema.Struct({ threadId: Schema.String, at: Schema.Finite });
export type AlertThread = typeof AlertThread.Type;
const PhoneAlerts = Schema.Struct({
  sessionId: AuthSessionId,
  /** Alerts still waiting on the threads they list. */
  unread: Schema.Array(
    Schema.Struct({ eventId: Schema.String, threads: Schema.Array(AlertThread) }),
  ),
  read: Schema.Array(Schema.String),
  cleared: Schema.optionalKey(Schema.Struct({ through: Schema.String, spentUntil: Schema.Finite })),
});
type PhoneAlerts = typeof PhoneAlerts.Type;
type Rows = ReadonlyMap<AuthSessionId, PhoneAlerts>;

const document = Schema.fromJsonString(Schema.Array(PhoneAlerts));
const encode = Schema.encodeEffect(document);
const decode = Schema.decodeUnknownOption(document);
const name = "mobile-push-alerts-v1";
const retained = 100;

/** The alerts each phone was sent, and which of them have since been read. */
export const makeSentAlerts = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore;
  const stored = yield* secrets
    .get(name)
    .pipe(
      Effect.catch(() =>
        Effect.as(Effect.logWarning("Cannot read sent mobile alerts"), Option.none<Uint8Array>()),
      ),
    );
  const saved = Option.flatMap(stored, (bytes) => decode(new TextDecoder().decode(bytes)));
  const state = yield* SynchronizedRef.make<Rows>(
    new Map(Option.getOrElse(saved, () => []).map((row) => [row.sessionId, row])),
  );
  const persist = Effect.fn("MobilePush.persistSentAlerts")(function* (rows: Rows) {
    yield* secrets.set(name, new TextEncoder().encode(yield* encode([...rows.values()])));
  });
  const update = (change: (rows: Rows) => Rows) =>
    SynchronizedRef.updateAndGetEffect(state, (current) => {
      const next = change(current);
      return next === current
        ? Effect.succeed(current)
        : persist(next).pipe(
            Effect.catch(() => Effect.logWarning("Cannot save sent mobile alerts")),
            Effect.as(next),
          );
    });
  return {
    all: SynchronizedRef.get(state),
    record: (sessionId: AuthSessionId, eventId: string, threads: ReadonlyArray<AlertThread>) =>
      update((rows) => {
        const row = rows.get(sessionId) ?? { sessionId, unread: [], read: [] };
        const unread = [...row.unread, { eventId, threads }].slice(-retained);
        return new Map(rows).set(sessionId, { ...row, unread });
      }),
    /** Saved per thread, since a combined alert's threads can be read hours and restarts apart. */
    settle: (isRead: (thread: AlertThread) => boolean) =>
      update((rows) => {
        const next = new Map(rows);
        for (const row of rows.values()) {
          if (!row.unread.some((alert) => alert.threads.some(isRead))) continue;
          const alerts = row.unread.map((alert) => ({
            ...alert,
            threads: alert.threads.filter((thread) => !isRead(thread)),
          }));
          const read = alerts.flatMap((alert) => (alert.threads.length ? [] : [alert.eventId]));
          next.set(row.sessionId, {
            ...row,
            unread: alerts.filter((alert) => alert.threads.length),
            read: [...row.read, ...read].slice(-retained),
          });
        }
        return Array.from(next).every(([id, row]) => rows.get(id) === row) ? rows : next;
      }),
    retain: (phones: ReadonlyMap<AuthSessionId, unknown>) =>
      update((rows) =>
        Array.from(rows.keys()).every((id) => phones.has(id))
          ? rows
          : new Map(Array.from(rows).filter(([id]) => phones.has(id))),
      ),
    noteCleared: (sessionId: AuthSessionId, cleared: NonNullable<PhoneAlerts["cleared"]>) =>
      update((rows) => {
        const row = rows.get(sessionId);
        return row ? new Map(rows).set(sessionId, { ...row, cleared }) : rows;
      }),
  };
});
