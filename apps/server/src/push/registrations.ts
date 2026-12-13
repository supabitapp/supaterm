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
  const read = Effect.gen(function* () {
    const stored = yield* secrets.get(name);
    if (Option.isNone(stored)) return [];
    return yield* decode(new TextDecoder().decode(stored.value)).pipe(
      Effect.catch(() =>
        Effect.logWarning("Invalid mobile push registration file. Phones must renew.").pipe(
          Effect.as([]),
        ),
      ),
    );
  });
  const initial = yield* read.pipe(
    Effect.catch(() =>
      Effect.logWarning("Push registration storage unavailable").pipe(Effect.as([])),
    ),
  );
  const state = yield* SynchronizedRef.make(new Map(initial.map((row) => [row.sessionId, row])));
  const all = SynchronizedRef.get(state);
  const persist = Effect.fn("MobilePush.persist")(
    function* (rows: Map<AuthSessionId, Registration>) {
      const json = yield* encode([...rows.values()]);
      yield* secrets.set(name, new TextEncoder().encode(json));
      return rows;
    },
    (effect) =>
      effect.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Cannot store mobile registrations", { reason: cause._tag }),
        ),
        Effect.mapError(() => new MobilePushError({ reason: "unavailable" })),
      ),
  );
  const put = (row: Registration) =>
    SynchronizedRef.updateEffect(state, (current) => {
      if (same(current.get(row.sessionId), row)) return Effect.succeed(current);
      const next = new Map(current);
      for (const [id, existing] of current) {
        if (same(existing, row)) next.delete(id);
      }
      return persist(next.set(row.sessionId, row));
    });
  const remove = (id: AuthSessionId, expected?: Registration) =>
    SynchronizedRef.updateEffect(state, (current) => {
      if (!current.has(id) || (expected && !same(current.get(id), expected)))
        return Effect.succeed(current);
      const next = new Map(current);
      next.delete(id);
      return persist(next);
    });
  return {
    all,
    put,
    remove,
    removeIfCurrent: (row: Registration) => remove(row.sessionId, row),
    isCurrent: (row: Registration) => Effect.map(all, (rows) => same(rows.get(row.sessionId), row)),
  };
});
