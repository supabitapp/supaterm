import { AuthSessionId, MobilePushError } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const StoredRegistration = Schema.Struct({
  sessionId: AuthSessionId,
  gateway: Schema.Literals(["production", "preview"]),
  installation: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  publicKey: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
});
export type Registration = typeof StoredRegistration.Type;
const document = Schema.fromJsonString(Schema.Array(StoredRegistration));
const encode = Schema.encodeEffect(document);
const decode = Schema.decodeUnknownEffect(document);
const name = "mobile-push-v1";

function same(a: Registration | undefined, b: Registration) {
  return (
    a?.installation === b.installation && a.gateway === b.gateway && a.publicKey === b.publicKey
  );
}

export const makeRegistrations = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  type Rows = ReadonlyMap<AuthSessionId, Registration>;
  const state = yield* SynchronizedRef.make<Rows | undefined>(undefined);
  const load = Effect.gen(function* () {
    const stored = yield* secrets.get(name);
    if (Option.isNone(stored)) return new Map<AuthSessionId, Registration>();
    const rows = yield* decode(new TextDecoder().decode(stored.value));
    return new Map(rows.map((row) => [row.sessionId, row]));
  });
  const access = (change: (rows: Rows) => Rows) =>
    SynchronizedRef.modifyEffect(state, (cached) =>
      Effect.gen(function* () {
        const current = cached ?? (yield* load);
        const next = change(current);
        if (next !== current) {
          const json = yield* encode([...next.values()]);
          yield* secrets.set(name, new TextEncoder().encode(json));
        }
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
      if (same(current.get(row.sessionId), row)) return current;
      const next = new Map(current);
      for (const [id, existing] of current) {
        if (same(existing, row)) next.delete(id);
      }
      return next.set(row.sessionId, row);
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
    removeIfCurrent: (row: Registration) => remove(row.sessionId, row),
    isCurrent: (row: Registration) => Effect.map(all, (rows) => same(rows.get(row.sessionId), row)),
  };
});
