import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as MacSharedKey from "../electron/MacSharedKey.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopConnectionCatalogStore from "./DesktopConnectionCatalogStore.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();
// `key` models Electron's os_crypt key: replacing it orphans everything encrypted before.
function layerSafeStorageFor(available: boolean, key: Ref.Ref<string> | null = null) {
  const prefix = Effect.gen(function* () {
    return key === null ? "encrypted:" : `encrypted:${yield* Ref.get(key)}:`;
  });
  return Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
    isEncryptionAvailable: Effect.succeed(available),
    encryptString: (value) =>
      prefix.pipe(Effect.map((current) => textEncoder.encode(`${current}${value}`))),
    decryptString: (value) => {
      return Effect.gen(function* () {
        // Electron returns an empty string for an empty buffer instead of failing.
        if (value.length === 0) return "";
        const decoded = textDecoder.decode(value);
        const current = yield* prefix;
        if (!decoded.startsWith(current)) {
          return yield* new ElectronSafeStorage.ElectronSafeStorageDecryptError({
            cause: new Error("invalid encrypted catalog"),
          });
        }
        return decoded.slice(current.length);
      });
    },
    selectedStorageBackend: Effect.succeedNone,
  } satisfies ElectronSafeStorage.ElectronSafeStorage["Service"]);
}

function layerSharedKeyFor(key: Uint8Array | null) {
  const current = Option.fromNullishOr(key);
  return Layer.succeed(MacSharedKey.MacSharedKey, {
    encryptString: (value) =>
      Effect.succeed(Option.map(current, (bytes) => MacSharedKey.encryptWithKey(bytes, value))),
    decryptString: (value) =>
      Effect.succeed(
        Option.flatMap(
          current,
          Option.liftThrowable((bytes) => MacSharedKey.decryptWithKey(bytes, value)),
        ),
      ),
  } satisfies MacSharedKey.MacSharedKey["Service"]);
}

// Any use of Electron's key makes macOS prompt once another team signs the app.
const layerPromptingSafeStorage = Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
  isEncryptionAvailable: Effect.die("prompted for the Keychain password"),
  encryptString: () => Effect.die("prompted for the Keychain password"),
  decryptString: () => Effect.die("prompted for the Keychain password"),
  selectedStorageBackend: Effect.succeedNone,
} satisfies ElectronSafeStorage.ElectronSafeStorage["Service"]);

function layerFor(
  baseDir: string,
  encryptionAvailable = true,
  key: Ref.Ref<string> | null = null,
  fileSystemLayer: Layer.Layer<FileSystem.FileSystem> = NodeServices.layer,
  layerSharedKey = layerSharedKeyFor(null),
  layerSafeStorage = layerSafeStorageFor(encryptionAvailable, key),
) {
  const layerEnvironment = DesktopEnvironment.layer({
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
  );
  const layerDependencies = Layer.mergeAll(
    layerEnvironment,
    layerSafeStorage,
    layerSharedKey,
    NodeServices.layer,
    NodeCrypto.layer,
    fileSystemLayer,
  );
  return DesktopConnectionCatalogStore.layer.pipe(Layer.provideMerge(layerDependencies));
}

const withStore = <A, E, R>(
  effect: Effect.Effect<A, E, R | DesktopConnectionCatalogStore.DesktopConnectionCatalogStore>,
  encryptionAvailable = true,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "supaterm-desktop-connection-catalog-test-",
    });
    return yield* effect.pipe(Effect.provide(layerFor(baseDir, encryptionAvailable)));
  }).pipe(Effect.provide(NodeServices.layer));

describe("DesktopConnectionCatalogStore", () => {
  const emptyCatalog =
    '{"schemaVersion":1,"targets":[],"profiles":[],"credentials":[],"disabledEnvironmentIds":[],"pinnedEnvironmentIds":[]}';

  it.effect("persists and reads an encrypted connection catalog", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore;
        const catalog = '{"schemaVersion":1,"targets":[]}';

        assert.isTrue(yield* store.set(catalog));
        assert.deepStrictEqual(yield* store.get, Option.some(catalog));
      }),
    ),
  );

  it.effect("does not persist when secure storage is unavailable", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore;
        assert.isFalse(yield* store.set("{}"));
        assert.deepStrictEqual(yield* store.get, Option.none());
      }),
      false,
    ),
  );

  it.effect("preserves a catalog encrypted with a lost key and starts a fresh one", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-desktop-connection-catalog-test-",
      });
      const key = yield* Ref.make("original-key");
      const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore.pipe(
        Effect.provide(layerFor(baseDir, true, key)),
      );
      const stateDir = path.join(baseDir, "userdata");
      const catalogPath = path.join(stateDir, "connection-catalog.json");
      assert.isTrue(yield* store.set('{"schemaVersion":1,"targets":[]}'));
      const original = yield* fileSystem.readFileString(catalogPath);
      yield* Ref.set(key, "regenerated-key");

      const results = yield* Effect.all([store.get, store.get], { concurrency: "unbounded" });
      assert.deepStrictEqual(results, [Option.none(), Option.none()]);
      const findBackups = Effect.gen(function* () {
        const backups: Array<string> = [];
        for (const name of yield* fileSystem.readDirectory(stateDir)) {
          const entryPath = path.join(stateDir, name);
          if (
            entryPath !== catalogPath &&
            (yield* fileSystem.readFileString(entryPath)) === original
          ) {
            backups.push(entryPath);
          }
        }
        return backups;
      });
      assert.equal((yield* findBackups).length, 1);

      const fresh = '{"schemaVersion":1,"targets":[],"profiles":[]}';
      assert.isTrue(yield* store.set(fresh));
      assert.deepStrictEqual(yield* store.get, Option.some(fresh));
      assert.equal((yield* findBackups).length, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  const savedFilesHolding = Effect.fn(function* (stateDir: string, contents: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const kept: string[] = [];
    for (const name of yield* fileSystem.readDirectory(stateDir)) {
      const file = path.join(stateDir, name);
      if ((yield* fileSystem.stat(file)).type !== "File") continue;
      if ((yield* fileSystem.readFileString(file)) === contents) kept.push(name);
    }
    return kept;
  });

  it.effect("keeps a catalog this build cannot decode when the next save replaces it", () =>
    withStore(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const environment = yield* DesktopEnvironment.DesktopEnvironment;
        const fileSystem = yield* FileSystem.FileSystem;
        const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore;
        const catalogPath = path.join(environment.stateDir, "connection-catalog.json");
        assert.isTrue(
          yield* store.set(
            '{"schemaVersion":2,"targets":[],"profiles":[],"credentials":[],"disabledEnvironmentIds":[],"pinnedEnvironmentIds":[]}',
          ),
        );
        const original = yield* fileSystem.readFileString(catalogPath);

        yield* store.get;
        assert.isTrue(yield* store.set(emptyCatalog));

        assert.isNotEmpty(yield* savedFilesHolding(environment.stateDir, original));
      }),
    ),
  );

  const connectionsA = emptyCatalog.replace(
    '"pinnedEnvironmentIds":[]',
    '"pinnedEnvironmentIds":["a"]',
  );
  const connectionsB = emptyCatalog.replace(
    '"pinnedEnvironmentIds":[]',
    '"pinnedEnvironmentIds":["b"]',
  );
  const openStores = Effect.fn(function* (baseDir: string) {
    const electronKey = yield* Ref.make("old-team");
    const open = (sharedKey?: Uint8Array) =>
      DesktopConnectionCatalogStore.DesktopConnectionCatalogStore.pipe(
        Effect.provide(
          layerFor(
            baseDir,
            true,
            electronKey,
            NodeServices.layer,
            layerSharedKeyFor(sharedKey ?? null),
          ),
        ),
      );
    const openNewTeam = (sharedKey: Uint8Array, safeStorage = layerPromptingSafeStorage) =>
      DesktopConnectionCatalogStore.DesktopConnectionCatalogStore.pipe(
        Effect.provide(
          layerFor(
            baseDir,
            true,
            null,
            NodeServices.layer,
            layerSharedKeyFor(sharedKey),
            safeStorage,
          ),
        ),
      );
    return { open, openNewTeam };
  });
  const makeBaseDir = Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* fileSystem.makeTempDirectoryScoped({
      prefix: "supaterm-desktop-connection-catalog-test-",
    });
  });

  it.effect("carries saved connections across a change of signing team without a prompt", () =>
    Effect.gen(function* () {
      const { open, openNewTeam } = yield* openStores(yield* makeBaseDir);
      const sharedKey = new Uint8Array(32).fill(7);
      const released = yield* open();
      const bridge = yield* open(sharedKey);
      const newTeam = yield* openNewTeam(sharedKey);

      assert.isTrue(yield* released.set(connectionsA));
      assert.deepStrictEqual(yield* bridge.get, Option.some(connectionsA));
      assert.deepStrictEqual(yield* newTeam.get, Option.some(connectionsA));

      assert.isTrue(yield* newTeam.set(connectionsB));
      assert.deepStrictEqual(yield* newTeam.get, Option.some(connectionsB));
      assert.deepStrictEqual(yield* bridge.get, Option.some(connectionsB));
      assert.deepStrictEqual(yield* released.get, Option.some(connectionsA));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the saved file when the shared key is lost", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* makeBaseDir;
      const stateDir = path.join(baseDir, "userdata");
      const catalogPath = path.join(stateDir, "connection-catalog.json");
      const { openNewTeam } = yield* openStores(baseDir);
      const newTeam = yield* openNewTeam(new Uint8Array(32).fill(7));
      assert.isTrue(yield* newTeam.set(connectionsA));
      const original = yield* fileSystem.readFileString(catalogPath);

      const lostKey = yield* openNewTeam(new Uint8Array(32).fill(8), layerSafeStorageFor(true));
      assert.deepStrictEqual(yield* lostKey.get, Option.none());
      assert.equal(yield* fileSystem.readFileString(catalogPath), original);

      assert.isTrue(yield* lostKey.set(connectionsB));
      assert.isNotEmpty(yield* savedFilesHolding(stateDir, original));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("backs up connections it could not show before a save replaces them", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* makeBaseDir;
      const stateDir = path.join(baseDir, "userdata");
      const storage = yield* ElectronSafeStorage.ElectronSafeStorage.pipe(
        Effect.provide(layerSafeStorageFor(true)),
      );
      const available = yield* Ref.make(true);
      const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore.pipe(
        Effect.provide(
          layerFor(
            baseDir,
            true,
            null,
            NodeServices.layer,
            layerSharedKeyFor(null),
            Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
              ...storage,
              isEncryptionAvailable: Ref.get(available),
            }),
          ),
        ),
      );
      assert.isTrue(yield* store.set(connectionsA));
      const original = yield* fileSystem.readFileString(
        path.join(stateDir, "connection-catalog.json"),
      );

      yield* Ref.set(available, false);
      assert.deepStrictEqual(yield* store.get, Option.none());
      yield* Ref.set(available, true);
      assert.isTrue(yield* store.set(connectionsB));

      assert.isNotEmpty(yield* savedFilesHolding(stateDir, original));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("starts empty and saves again after power loss zero-fills the catalog", () =>
    withStore(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const environment = yield* DesktopEnvironment.DesktopEnvironment;
        const fileSystem = yield* FileSystem.FileSystem;
        const store = yield* DesktopConnectionCatalogStore.DesktopConnectionCatalogStore;
        const catalogPath = path.join(environment.stateDir, "connection-catalog.json");
        yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
        const damaged = "\0".repeat(512);
        yield* fileSystem.writeFileString(catalogPath, damaged);

        assert.deepStrictEqual(yield* store.get, Option.none());
        assert.deepStrictEqual(yield* store.get, Option.none());

        assert.isTrue(yield* store.set(emptyCatalog));
        assert.deepStrictEqual(yield* store.get, Option.some(emptyCatalog));
        assert.isNotEmpty(yield* savedFilesHolding(environment.stateDir, damaged));
      }),
    ),
  );
});
