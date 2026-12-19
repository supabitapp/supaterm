import { makeConnectionCatalogStore } from "@supaterm/client-runtime/platform";
import { ConnectionTransientError } from "@supaterm/client-runtime/connection";
import * as Effect from "effect/Effect";

import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

const CONNECTION_CATALOG_KEY =
  process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1"
    ? "supaterm.behavior.connection-catalog.v1"
    : "supaterm.connection-catalog.v1";

function catalogError(operation: string, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: `Could not ${operation} the local connection catalog: ${String(cause)}`,
  });
}

export const make = Effect.fn("mobile.connectionStorage.makeCatalogStore")(function* () {
  const storage = yield* MobileSecureStorage.MobileSecureStorage;
  const save = (key: string, raw: string) =>
    storage.setItem(key, raw).pipe(Effect.mapError((cause) => catalogError("save", cause)));
  return yield* makeConnectionCatalogStore(
    {
      read: storage
        .getItem(CONNECTION_CATALOG_KEY)
        .pipe(Effect.mapError((cause) => catalogError("load", cause))),
      write: (raw) => save(CONNECTION_CATALOG_KEY, raw),
      quarantine: (raw) => save(`${CONNECTION_CATALOG_KEY}.unreadable`, raw),
    },
    { reloadBeforeUpdate: false, encodeError: (cause) => catalogError("encode", cause) },
  );
});
