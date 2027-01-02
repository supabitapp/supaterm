import {
  type ConnectionCatalogDocument,
  makeConnectionCatalogStore,
} from "@supaterm/client-runtime/platform";
import { ConnectionTransientError, Wakeups } from "@supaterm/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import { CONNECTION_CATALOG_KEY } from "../lib/launchReads";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

// Each save writes the whole catalog, and a launch can connect to every machine at once.
const SAVE_DELAY = "1 second";
const SAVE_RETRY_DELAY = "30 seconds";

function catalogError(operation: string, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: `Could not ${operation} the local connection catalog: ${String(cause)}`,
  });
}

export const make = Effect.fn("mobile.connectionStorage.makeCatalogStore")(function* (
  appState?: Wakeups.AppStateSource,
) {
  const storage = yield* MobileSecureStorage.MobileSecureStorage;
  const save = (key: string, raw: string) =>
    storage.setItem(key, raw).pipe(Effect.mapError((cause) => catalogError("save", cause)));
  const { read, update, updateUnsaved, flush } = yield* makeConnectionCatalogStore(
    {
      read: storage
        .getItem(CONNECTION_CATALOG_KEY)
        .pipe(Effect.mapError((cause) => catalogError("load", cause))),
      write: (raw) => save(CONNECTION_CATALOG_KEY, raw),
      quarantine: (raw) => save(`${CONNECTION_CATALOG_KEY}.unreadable`, raw),
    },
    { reloadBeforeUpdate: false, encodeError: (cause) => catalogError("encode", cause) },
  );

  const saveRequests = yield* Queue.sliding<void>(1);
  /**
   * Ends once readers see the change, and saves it soon after together with others. Only for the
   * route that connected last, which the app finds again: a crash before the save loses it.
   */
  const updateSoon = (
    transform: (catalog: ConnectionCatalogDocument) => ConnectionCatalogDocument,
  ) =>
    updateUnsaved(transform).pipe(
      Effect.map((changed) => {
        if (changed) Queue.offerUnsafe(saveRequests, undefined);
      }),
    );

  const trySave = flush.pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.logWarning("Could not save the connection catalog.", error).pipe(Effect.as(false)),
    ),
  );
  const appMoves = Effect.callback<void>((resume) => {
    const stop = appState?.onChange(() => {
      stop?.();
      resume(Effect.void);
    });
    return Effect.sync(() => stop?.());
  });
  // A Keychain that was locked opens when the user comes back.
  const retrySave = Effect.raceFirst(appMoves, Queue.take(saveRequests)).pipe(
    Effect.timeoutOption(SAVE_RETRY_DELAY),
    Effect.andThen(trySave),
  );
  yield* Effect.addFinalizer(() => trySave);
  yield* Queue.take(saveRequests).pipe(
    // A closed app may never come back, and Android stops its timers.
    Effect.andThen(Wakeups.awaitAppClosed(appState).pipe(Effect.timeoutOption(SAVE_DELAY))),
    Effect.andThen(trySave),
    Effect.flatMap((saved) =>
      saved ? Effect.void : Effect.repeat(retrySave, { until: (retried) => retried }),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  return { read, update, updateSoon };
});
