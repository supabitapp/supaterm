import { AuthSessionId } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const SentAlert = Schema.Struct({
  eventId: Schema.String,
  threads: Schema.Array(Schema.Struct({ threadId: Schema.String, at: Schema.Finite })),
});
export type SentAlert = typeof SentAlert.Type;
const PhoneAlerts = Schema.Struct({
  sessionId: AuthSessionId,
  unread: Schema.Array(SentAlert),
  read: Schema.Array(Schema.String),
});
type PhoneAlerts = typeof PhoneAlerts.Type;
type Rows = ReadonlyMap<AuthSessionId, PhoneAlerts>;

const document = Schema.fromJsonString(Schema.Array(PhoneAlerts));
const encode = Schema.encodeEffect(document);
const decode = Schema.decodeUnknownOption(document);
const name = "mobile-push-alerts-v1";
const retained = 100;

/** The alerts each phone was sent, and which of them its threads have since been read past. */
export const makeSentAlerts = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const state = yield* SynchronizedRef.make<Rows | undefined>(undefined);
  const load = secrets.get(name).pipe(
    Effect.map((stored) => {
      const rows = Option.flatMap(stored, (bytes) => decode(new TextDecoder().decode(bytes)));
      return new Map(Option.getOrElse(rows, () => []).map((row) => [row.sessionId, row]));
    }),
  );
  const persist = Effect.fn("MobilePush.persistSentAlerts")(function* (rows: Rows) {
    yield* secrets.set(name, new TextEncoder().encode(yield* encode([...rows.values()])));
  });
  const access = (change: (rows: Rows) => Rows) =>
    SynchronizedRef.modifyEffect(state, (cached) =>
      Effect.gen(function* () {
        const current: Rows =
          cached ??
          (yield* load.pipe(
            Effect.catch(() =>
              Effect.as(Effect.logWarning("Cannot read sent mobile alerts"), new Map()),
            ),
          ));
        const next = change(current);
        if (next !== current)
          yield* persist(next).pipe(
            Effect.catch(() => Effect.logWarning("Cannot save sent mobile alerts")),
          );
        return [next, next] as const;
      }),
    );
  return {
    all: access((rows) => rows),
    record: (sessionId: AuthSessionId, alert: SentAlert) =>
      access((rows) => {
        const { unread, read } = rows.get(sessionId) ?? { unread: [], read: [] };
        return new Map(rows).set(sessionId, {
          sessionId,
          unread: [...unread, alert].slice(-retained),
          read,
        });
      }),
    /** Moves alerts whose every thread was read to `read`, and forgets phones that left. */
    settle: (
      phones: ReadonlyMap<AuthSessionId, unknown>,
      isRead: (thread: SentAlert["threads"][number]) => boolean,
    ) =>
      access((rows) => {
        const next = new Map<AuthSessionId, PhoneAlerts>();
        let changed = false;
        for (const [sessionId, row] of rows) {
          if (!phones.has(sessionId)) {
            changed = true;
            continue;
          }
          const read = row.unread.filter((alert) => alert.threads.every(isRead));
          if (!read.length) {
            next.set(sessionId, row);
            continue;
          }
          changed = true;
          next.set(sessionId, {
            sessionId,
            unread: row.unread.filter((alert) => !read.includes(alert)),
            read: [...row.read, ...read.map((alert) => alert.eventId)].slice(-retained),
          });
        }
        return changed ? next : rows;
      }),
  };
});
