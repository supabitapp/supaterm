import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AppIdentity } from "@supaterm/client-runtime/platform";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetEnrollmentId,
  FleetId,
  FleetItem,
  FleetPublicKey,
  FleetSignature,
} from "@supaterm/contracts/fleet";
import { fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as MacSharedKey from "../electron/MacSharedKey.ts";
import * as AppIdentityIpc from "../ipc/methods/appIdentity.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopFleetKey from "./DesktopFleetKey.ts";

const proofInput = {
  purpose: "session",
  fleetId: FleetId.make("f".repeat(43)),
  enrollmentId: FleetEnrollmentId.make("e".repeat(43)),
  audience: EnvironmentId.make("environment-1"),
  challenge: "challenge",
} as const;
const profile = {
  version: 1,
  type: "profile",
  fleetId: proofInput.fleetId,
  enrollmentId: proofInput.enrollmentId,
  revision: 1,
  label: "Desktop",
  addresses: [],
} as const;

const decodeDone = <S extends Schema.Top>(value: S) =>
  Schema.decodeUnknownEffect(Schema.TaggedStruct("Done", { value }));

const layerSafeStorage = (available = true, key = 1) =>
  Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
    isEncryptionAvailable: Effect.succeed(available),
    encryptString: (value) =>
      Effect.succeed(MacSharedKey.encryptWithKey(new Uint8Array(32).fill(key), value)),
    decryptString: (value) =>
      Effect.try({
        try: () => MacSharedKey.decryptWithKey(new Uint8Array(32).fill(key), value),
        catch: (cause) => new ElectronSafeStorage.ElectronSafeStorageDecryptError({ cause }),
      }),
    selectedStorageBackend: Effect.succeedNone,
  } satisfies ElectronSafeStorage.ElectronSafeStorage["Service"]);

const layerUntouchedSafeStorage = Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
  isEncryptionAvailable: Effect.die("prompted for the Keychain password"),
  encryptString: () => Effect.die("prompted for the Keychain password"),
  decryptString: () => Effect.die("prompted for the Keychain password"),
  selectedStorageBackend: Effect.succeedNone,
} satisfies ElectronSafeStorage.ElectronSafeStorage["Service"]);

const layerSharedKey = (key: number | null) => {
  const bytes = Option.map(Option.fromNullOr(key), (fill) => new Uint8Array(32).fill(fill));
  return Layer.succeed(MacSharedKey.MacSharedKey, {
    encryptString: (value) =>
      Effect.succeed(Option.map(bytes, (current) => MacSharedKey.encryptWithKey(current, value))),
    decryptString: (value) =>
      Effect.succeed(
        Option.flatMap(
          bytes,
          Option.liftThrowable((current) => MacSharedKey.decryptWithKey(current, value)),
        ),
      ),
  } satisfies MacSharedKey.MacSharedKey["Service"]);
};

const launch = (
  baseDir: string,
  options: {
    readonly safeStorage?: Layer.Layer<ElectronSafeStorage.ElectronSafeStorage>;
    readonly sharedKey?: number;
    readonly fileSystem?: Partial<FileSystem.FileSystem>;
  } = {},
) => {
  const layerFileSystem = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) => ({ ...real, ...options.fileSystem })),
  ).pipe(Layer.provide(NodeServices.layer));
  return DesktopFleetKey.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        DesktopEnvironment.layer({
          dirname: "/repo/apps/desktop/src",
          homeDirectory: baseDir,
          platform: "darwin",
          processArch: "arm64",
          appVersion: "1.2.3",
          appPath: "/repo",
          isPackaged: true,
          resourcesPath: "/missing/resources",
          runningUnderArm64Translation: false,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(NodeServices.layer, DesktopConfig.layerTest({ SUPATERM_HOME: baseDir })),
          ),
        ),
        options.safeStorage ?? layerSafeStorage(),
        layerSharedKey(options.sharedKey ?? null),
        NodeCrypto.layer,
      ),
    ),
    Layer.provide(Layer.merge(NodeServices.layer, layerFileSystem)),
  );
};

const makeHome = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-fleet-key-test-" });
  const stateDir = `${baseDir}/userdata`;
  return {
    baseDir,
    keyPath: `${stateDir}/fleet-key.json`,
    files: fileSystem.readDirectory(stateDir).pipe(Effect.orElseSucceed((): string[] => [])),
  };
});

const getOrCreate = Effect.flatMap(AppIdentity.AppIdentity, (identity) => identity.getOrCreate);
const existing = Effect.flatMap(AppIdentity.AppIdentity, (identity) => identity.existing);

describe("DesktopFleetKey", () => {
  it.effect("gives simultaneous first uses one key and signs with it after a relaunch", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const use = Effect.gen(function* () {
        const { value: publicKey } = yield* AppIdentityIpc.getOrCreateAppKey
          .handler(undefined)
          .pipe(Effect.flatMap(decodeDone(FleetPublicKey)));
        const { value: proof } = yield* AppIdentityIpc.proveAppKey
          .handler(proofInput)
          .pipe(Effect.flatMap(decodeDone(FleetSignature)));
        return { publicKey, proof };
      });
      const first = yield* Effect.gen(function* () {
        const keys = yield* Effect.all([getOrCreate, getOrCreate, getOrCreate], {
          concurrency: "unbounded",
        });
        assert.strictEqual(new Set(keys).size, 1);
        const used = yield* use;
        assert.strictEqual(used.publicKey, keys[0]);
        return used;
      }).pipe(Effect.provide(launch(home.baseDir)));
      const second = yield* use.pipe(Effect.provide(launch(home.baseDir)));
      assert.strictEqual(second.publicKey, first.publicKey);
      for (const { proof } of [first, second]) {
        assert.isTrue(verifyFleetBytes(first.publicKey, fleetProofBytes(proofInput), proof));
      }
      assert.deepStrictEqual(yield* home.files, ["fleet-key.json"]);

      const other = yield* makeHome;
      const otherKey = yield* getOrCreate.pipe(Effect.provide(launch(other.baseDir)));
      assert.notStrictEqual(otherKey, first.publicKey);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves the Keychain alone until there is a key to open", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const found = yield* existing.pipe(
        Effect.provide(launch(home.baseDir, { safeStorage: layerUntouchedSafeStorage })),
      );
      assert.deepStrictEqual(found, Option.none());
      assert.deepStrictEqual(yield* home.files, []);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a key made with the shared key away from Electron's", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const options = { safeStorage: layerUntouchedSafeStorage, sharedKey: 7 };
      const made = yield* getOrCreate.pipe(Effect.provide(launch(home.baseDir, options)));
      const reopened = yield* existing.pipe(Effect.provide(launch(home.baseDir, options)));
      assert.deepStrictEqual(reopened, Option.some(made));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("saves nothing when encryption is unavailable", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const result = yield* AppIdentityIpc.getOrCreateAppKey
        .handler(undefined)
        .pipe(Effect.provide(launch(home.baseDir, { safeStorage: layerSafeStorage(false) })));
      assert.deepStrictEqual(result, { _tag: "Failed", reason: "unavailable" });
      assert.deepStrictEqual(yield* home.files, []);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves no file behind after a failed or interrupted save", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const error = yield* Effect.flip(getOrCreate).pipe(
        Effect.provide(
          launch(home.baseDir, {
            fileSystem: {
              rename: () =>
                Effect.fail(
                  PlatformError.systemError({
                    _tag: "PermissionDenied",
                    module: "FileSystem",
                    method: "rename",
                  }),
                ),
            },
          }),
        ),
      );
      assert.strictEqual(error.reason, "failed");
      assert.deepStrictEqual(yield* home.files, []);

      const renaming = yield* Deferred.make<void>();
      const interrupted = yield* getOrCreate.pipe(
        Effect.provide(
          launch(home.baseDir, {
            fileSystem: {
              rename: () =>
                Deferred.succeed(renaming, undefined).pipe(Effect.andThen(Effect.never)),
            },
          }),
        ),
        Effect.forkScoped,
      );
      yield* Deferred.await(renaming);
      yield* Fiber.interrupt(interrupted);
      assert.deepStrictEqual(yield* home.files, []);

      const made = yield* getOrCreate.pipe(Effect.provide(launch(home.baseDir)));
      const reopened = yield* existing.pipe(Effect.provide(launch(home.baseDir)));
      assert.deepStrictEqual(reopened, Option.some(made));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a key it cannot open until it is reset", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const home = yield* makeHome;
      const made = yield* getOrCreate.pipe(Effect.provide(launch(home.baseDir)));
      const original = yield* fileSystem.readFileString(home.keyPath);
      for (const contents of [original, "{half-writ"]) {
        yield* fileSystem.writeFileString(home.keyPath, contents);
        const error = yield* Effect.flip(getOrCreate).pipe(
          Effect.provide(launch(home.baseDir, { safeStorage: layerSafeStorage(true, 2) })),
        );
        assert.strictEqual(error.reason, "failed");
        assert.strictEqual(yield* fileSystem.readFileString(home.keyPath), contents);
      }
      const replaced = yield* Effect.gen(function* () {
        yield* AppIdentityIpc.resetAppKey.handler(undefined);
        assert.deepStrictEqual(yield* existing, Option.none());
        return yield* getOrCreate;
      }).pipe(Effect.provide(launch(home.baseDir)));
      assert.notStrictEqual(replaced, made);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("signs only a profile or a proof for the renderer", () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* Effect.gen(function* () {
        yield* getOrCreate;
        const signed = yield* AppIdentityIpc.signAppProfile
          .handler(profile)
          .pipe(Effect.flatMap(decodeDone(FleetItem)));
        assert.deepStrictEqual(JSON.parse(signed.value.body), profile);
        for (const input of [
          { ...profile, type: "removal", target: proofInput.enrollmentId },
          "supaterm-fleet-item-v1\n{}",
          new Uint8Array(32),
        ]) {
          const signing = yield* Effect.exit(AppIdentityIpc.signAppProfile.handler(input));
          const proving = yield* Effect.exit(AppIdentityIpc.proveAppKey.handler(input));
          assert.deepStrictEqual([signing._tag, proving._tag], ["Failure", "Failure"]);
        }
      }).pipe(Effect.provide(launch(home.baseDir)));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
