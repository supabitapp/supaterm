import { AppIdentity, makeAppIdentity } from "@supaterm/client-runtime/platform";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import { writeFileAtomically } from "../lib/atomic-file";
import { loadExpoFileSystem } from "../lib/expoFileSystem";

const APP_KEY = "supaterm.fleet.app-key.v1";

type Keychain = Pick<
  typeof import("../persistence/secureStore"),
  "getItemAsync" | "setItemAsync" | "deleteItemAsync" | "WHEN_UNLOCKED_THIS_DEVICE_ONLY"
>;

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new AppIdentity.AppIdentityError({ reason: "failed", cause }),
  });

// Outside the client cache, so clearing cached data keeps the fleet.
async function openFleetFile() {
  const { File, Paths } = await loadExpoFileSystem();
  return new File(Paths.document, "fleet.json");
}

export const fleetFile = {
  read: async () => {
    const file = await openFleetFile();
    return file.exists ? file.text() : null;
  },
  write: async (text: string | null) => {
    const file = await openFleetFile();
    if (text === null) file.delete();
    else await writeFileAtomically(file, text);
  },
};

/** Native calls outlive an interrupted fiber, so the next turn waits for this one to end. */
const makeTurn = Effect.map(
  Semaphore.make(1),
  (access) =>
    <A, E>(step: Effect.Effect<A, E>) =>
      access.withPermits(1)(Effect.uninterruptible(step)),
);

export const layer = (keychain: Keychain, document: typeof fleetFile) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const deviceOnly = { keychainAccessible: keychain.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
      const keyTurn = yield* makeTurn;
      const documentTurn = yield* makeTurn;
      const identity = yield* makeAppIdentity({
        read: keyTurn(attempt(() => keychain.getItemAsync(APP_KEY, deviceOnly))),
        readOrSave: (candidate) =>
          keyTurn(
            attempt(async () => {
              const stored = await keychain.getItemAsync(APP_KEY, deviceOnly);
              if (stored !== null) return stored;
              await keychain.setItemAsync(APP_KEY, candidate, deviceOnly);
              return candidate;
            }),
          ),
        remove: keyTurn(attempt(() => keychain.deleteItemAsync(APP_KEY, deviceOnly))),
      });
      return Context.make(AppIdentity.AppIdentity, identity).pipe(
        Context.add(AppIdentity.FleetDocumentStore, {
          read: documentTurn(attempt(document.read)),
          modify: (edit) =>
            documentTurn(
              attempt(async () => {
                const stored = await document.read();
                const next = edit(stored);
                if (next !== stored) await document.write(next);
                return next;
              }),
            ),
        }),
      );
    }),
  );
