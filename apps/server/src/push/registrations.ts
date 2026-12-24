import { AuthSessionId, NonNegativeInt } from "@supaterm/contracts/baseSchemas";
import { MobilePushError } from "@supaterm/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const StoredRegistration = Schema.Struct({
  sessionId: AuthSessionId,
  channel: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))),
  activityFormat: Schema.optionalKey(Schema.Literal("grouped-v2")),
  onlyWhenNeeded: Schema.optionalKey(Schema.Boolean),
  alerts: Schema.optionalKey(Schema.Boolean),
  clientRevision: Schema.optionalKey(NonNegativeInt),
  gateway: Schema.Literals(["production", "preview"]),
  installation: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  publicKey: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
});
export type Registration = typeof StoredRegistration.Type;
const document = Schema.fromJsonString(Schema.Array(StoredRegistration));
const encode = Schema.encodeEffect(document);
const decodeRows = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const decodeRow = Schema.decodeUnknownOption(StoredRegistration);
const name = "mobile-push-v1";

function same(a: Registration | undefined, b: Registration) {
  return (
    a?.installation === b.installation && a.gateway === b.gateway && a.publicKey === b.publicKey
  );
}

export function sameActivity(a: Registration | undefined, b: Registration) {
  return same(a, b) && a?.channel === b.channel && a?.activityFormat === b.activityFormat;
}

export const makeRegistrations = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  type Rows = ReadonlyMap<AuthSessionId, Registration>;
  const state = yield* SynchronizedRef.make<Rows | undefined>(undefined);
  const persist = Effect.fn("MobilePush.persist")(function* (rows: Rows) {
    const json = yield* encode([...rows.values()]);
    yield* secrets.set(name, new TextEncoder().encode(json));
  });
  const load = Effect.gen(function* () {
    const stored = yield* secrets.get(name);
    if (Option.isNone(stored)) return new Map<AuthSessionId, Registration>();
    const entries = Option.getOrUndefined(decodeRows(new TextDecoder().decode(stored.value)));
    const rows = new Map<AuthSessionId, Registration>();
    for (const entry of entries ?? []) {
      const row = decodeRow(entry);
      if (Option.isSome(row)) rows.set(row.value.sessionId, row.value);
    }
    if (entries?.length !== rows.size) {
      yield* secrets.set(`${name}-corrupt`, stored.value);
      yield* persist(rows);
      yield* Effect.logWarning("Recovered mobile push registrations from corrupt data", {
        recovered: rows.size,
      });
    }
    return rows;
  });
  const access = (change: (rows: Rows) => Rows) =>
    SynchronizedRef.modifyEffect(state, (cached) =>
      Effect.gen(function* () {
        const current = cached ?? (yield* load);
        const next = change(current);
        if (next !== current) yield* persist(next);
        return [next, next] as const;
      }),
    ).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Cannot access mobile push registrations", { reason: cause._tag }),
      ),
      Effect.mapError(() => new MobilePushError({ reason: "unavailable" })),
    );
  const all = access((current) => current);
  const put = (row: Registration) =>
    access((current) => {
      const existingRow = current.get(row.sessionId);
      if (
        same(existingRow, row) &&
        existingRow?.onlyWhenNeeded === row.onlyWhenNeeded &&
        existingRow?.alerts === row.alerts &&
        existingRow?.clientRevision === row.clientRevision
      )
        return current;
      const next = new Map(current);
      for (const [id, existing] of current) {
        if (same(existing, row)) next.delete(id);
      }
      if (!same(existingRow, row) || !existingRow?.channel) return next.set(row.sessionId, row);
      const { clientRevision: _replaced, alerts: _alerts, ...kept } = existingRow;
      return next.set(row.sessionId, { ...kept, ...row });
    });
  const remove = (id: AuthSessionId, expected?: Registration) =>
    access((current) => {
      if (!current.has(id) || (expected && !same(current.get(id), expected))) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  return {
    all,
    put,
    remove,
    setChannel: (
      id: AuthSessionId,
      publicKey: string,
      binding: Pick<Registration, "channel" | "activityFormat"> | null,
      expected?: Registration,
    ) =>
      access((rows) => {
        const current = rows.get(id);
        const { channel, activityFormat } = binding ?? {};
        if (
          !current ||
          current.publicKey !== publicKey ||
          (expected && !sameActivity(current, expected)) ||
          (current.channel === channel && current.activityFormat === activityFormat)
        )
          return rows;
        const { channel: _old, activityFormat: _activityFormat, ...registration } = current;
        return new Map(rows).set(
          id,
          channel
            ? { ...registration, channel, ...(activityFormat ? { activityFormat } : {}) }
            : registration,
        );
      }),
    removeIfCurrent: (row: Registration) => remove(row.sessionId, row),
    isCurrent: (row: Registration) => Effect.map(all, (rows) => same(rows.get(row.sessionId), row)),
  };
});
