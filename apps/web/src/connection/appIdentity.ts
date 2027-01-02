import {
  AppIdentity,
  type AppIdentityService,
  makeAppIdentity,
} from "@supaterm/client-runtime/platform";
import type { DesktopAppIdentityBridge, DesktopAppIdentityResult } from "@supaterm/contracts/ipc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ConnectionStorage from "./storage";

const failed = (cause: unknown) => new AppIdentity.AppIdentityError({ reason: "failed", cause });

const textOf = (stored: unknown) => {
  if (stored === undefined) return null;
  if (typeof stored !== "string") throw new TypeError("The saved value is not text.");
  return stored;
};

const makeDesktopIdentity = (bridge: DesktopAppIdentityBridge | undefined): AppIdentityService => {
  const call = Effect.fn("DesktopAppIdentity.call")(function* <A>(
    run: (available: DesktopAppIdentityBridge) => Promise<DesktopAppIdentityResult<A>>,
  ) {
    // A desktop app too old to keep the key must not leave it in the browser's storage.
    if (bridge === undefined) {
      return yield* new AppIdentity.AppIdentityError({ reason: "unavailable" });
    }
    const result = yield* Effect.tryPromise({ try: () => run(bridge), catch: failed });
    if (result._tag === "Failed") {
      return yield* new AppIdentity.AppIdentityError({ reason: result.reason });
    }
    return result.value;
  });
  return {
    existing: call((available) => available.existing()).pipe(Effect.map(Option.fromNullOr)),
    getOrCreate: call((available) => available.getOrCreate()),
    signProfile: (body) => call((available) => available.signProfile(body)),
    prove: (input) => call((available) => available.prove(input)),
    reset: call((available) => available.reset()),
  };
};

export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const entry = yield* ConnectionStorage.makeCatalogStoreEntries();
    const documentEntry = entry("fleet");
    const keyEntry = entry("app-key");
    const readText = (stored: typeof keyEntry.read) =>
      stored.pipe(
        Effect.mapError(failed),
        Effect.flatMap((value) => Effect.try({ try: () => textOf(value), catch: failed })),
      );
    const desktop = window.desktopBridge;
    const identity =
      desktop === undefined
        ? yield* makeAppIdentity({
            read: readText(keyEntry.read),
            readOrSave: (candidate) =>
              keyEntry
                .modify((stored) => textOf(stored) ?? candidate)
                .pipe(
                  Effect.map((saved) => saved ?? candidate),
                  Effect.mapError(failed),
                ),
            remove: keyEntry.modify(() => null).pipe(Effect.asVoid, Effect.mapError(failed)),
          })
        : makeDesktopIdentity(desktop.appIdentity);
    return Context.make(AppIdentity.AppIdentity, identity).pipe(
      Context.add(AppIdentity.FleetDocumentStore, {
        read: readText(documentEntry.read),
        modify: (edit) =>
          documentEntry.modify((stored) => edit(textOf(stored))).pipe(Effect.mapError(failed)),
      }),
    );
  }),
);
