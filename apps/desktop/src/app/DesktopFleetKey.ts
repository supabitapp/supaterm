import { AppIdentity, makeAppIdentity } from "@supaterm/client-runtime/platform";
import { fromLenientJson } from "@supaterm/shared/schemaJson";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as MacSharedKey from "../electron/MacSharedKey.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const EncryptedKey = Schema.Struct({
  version: Schema.Literal(1),
  encryptedWith: Schema.Literals(["shared-key", "safe-storage"]),
  key: Schema.NonEmptyString,
});
const EncryptedKeyJson = fromLenientJson(EncryptedKey);
const decodeEncryptedKey = Schema.decodeEffect(EncryptedKeyJson);
const encodeEncryptedKey = Schema.encodeEffect(EncryptedKeyJson);

const failed = (cause: unknown) => new AppIdentity.AppIdentityError({ reason: "failed", cause });

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const sharedKey = yield* MacSharedKey.MacSharedKey;
  const random = yield* SecureRandom.SecureRandom;
  const access = yield* Semaphore.make(1);
  const keyPath = path.join(environment.stateDir, "fleet-key.json");

  const requireSafeStorage = Effect.gen(function* () {
    if (!(yield* safeStorage.isEncryptionAvailable.pipe(Effect.mapError(failed)))) {
      return yield* new AppIdentity.AppIdentityError({ reason: "unavailable" });
    }
  });

  // The shared key goes first, as for the connection catalog: it outlives a change of signing
  // team, and macOS then never asks the user for Electron's key.
  const encrypt = Effect.fn("desktop.fleetKey.encrypt")(function* (seed: string) {
    const shared = yield* sharedKey.encryptString(seed);
    if (Option.isSome(shared)) {
      return { encryptedWith: "shared-key", bytes: shared.value } as const;
    }
    yield* requireSafeStorage;
    const bytes = yield* safeStorage.encryptString(seed).pipe(Effect.mapError(failed));
    return { encryptedWith: "safe-storage", bytes } as const;
  });

  const read = Effect.gen(function* () {
    const raw = yield* fileSystem
      .readFileString(keyPath)
      .pipe(
        Effect.catch((error) =>
          error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(failed(error)),
        ),
      );
    if (raw === null) return null;
    const saved = yield* decodeEncryptedKey(raw).pipe(Effect.mapError(failed));
    const bytes = yield* Effect.fromResult(Base64.decode(saved.key)).pipe(Effect.mapError(failed));
    if (saved.encryptedWith === "shared-key") {
      const seed = yield* sharedKey.decryptString(bytes);
      if (Option.isNone(seed)) return yield* failed(new Error("The shared key cannot open it."));
      return seed.value;
    }
    yield* requireSafeStorage;
    return yield* safeStorage.decryptString(bytes).pipe(Effect.mapError(failed));
  }).pipe(Effect.withSpan("desktop.fleetKey.read"));

  const save = Effect.fn("desktop.fleetKey.save")(function* (seed: string) {
    const { encryptedWith, bytes } = yield* encrypt(seed);
    const contents = yield* encodeEncryptedKey({
      version: 1,
      encryptedWith,
      key: Base64.encode(bytes),
    }).pipe(Effect.mapError(failed));
    const tempPath = `${keyPath}.${yield* random.uuidV4()}.tmp`;
    yield* fileSystem
      .makeDirectory(path.dirname(keyPath), { recursive: true })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(tempPath, `${contents}\n`, { mode: 0o600 })),
        Effect.andThen(fileSystem.rename(tempPath, keyPath)),
        Effect.ensuring(fileSystem.remove(tempPath, { force: true }).pipe(Effect.ignore)),
        Effect.mapError(failed),
      );
  });

  return yield* makeAppIdentity({
    read: access.withPermits(1)(read),
    readOrSave: Effect.fn("desktop.fleetKey.readOrSave")(function* (candidate) {
      const stored = yield* read;
      if (stored !== null) return stored;
      yield* save(candidate);
      return candidate;
    }, access.withPermits(1)),
    remove: fileSystem
      .remove(keyPath, { force: true })
      .pipe(Effect.mapError(failed), access.withPermits(1)),
  });
});

export const layer = Layer.effect(AppIdentity.AppIdentity, make);
