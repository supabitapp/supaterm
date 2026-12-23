// oxlint-disable effecttsgo/node-builtin-import -- `node:crypto` names the backup of an undecryptable catalog by its content.
import * as NodeCrypto from "node:crypto";

import { ConnectionCatalogDocument as RuntimeConnectionCatalogDocument } from "@supaterm/client-runtime/platform";
import { fromLenientJson } from "@supaterm/shared/schemaJson";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as MacSharedKey from "../electron/MacSharedKey.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const EncryptedConnectionCatalogDocument = Schema.Struct({
  version: Schema.Literal(1),
  encryptedCatalog: Schema.String,
  sharedKeyCatalog: Schema.optional(Schema.String),
});
type EncryptedConnectionCatalogDocument = typeof EncryptedConnectionCatalogDocument.Type;

const EncryptedConnectionCatalogDocumentJson = fromLenientJson(EncryptedConnectionCatalogDocument);
const decodeEncryptedConnectionCatalogDocumentJson = Schema.decodeEffect(
  EncryptedConnectionCatalogDocumentJson,
);
const encodeEncryptedConnectionCatalogDocumentJson = Schema.encodeEffect(
  EncryptedConnectionCatalogDocumentJson,
);
const decodeRuntimeConnectionCatalogDocumentJson = Schema.decodeEffect(
  Schema.fromJsonString(RuntimeConnectionCatalogDocument),
);

const DesktopConnectionCatalogStoreWriteOperation = Schema.Literals([
  "create-temporary-file-name",
  "encode-document",
  "create-directory",
  "write-temporary-file",
  "replace-catalog-file",
  "preserve-undecryptable-catalog",
  "keep-unreadable-catalog",
]);

const DesktopConnectionCatalogStoreProtectionOperation = Schema.Literals([
  "check-encryption-availability",
  "encrypt-catalog",
]);

export class DesktopConnectionCatalogStoreWriteError extends Schema.TaggedError<DesktopConnectionCatalogStoreWriteError>()(
  "DesktopConnectionCatalogStoreWriteError",
  {
    operation: DesktopConnectionCatalogStoreWriteOperation,
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop connection catalog write failed during ${this.operation} at ${this.path}.`;
  }
}

export class DesktopConnectionCatalogStoreDecodeError extends Schema.TaggedError<DesktopConnectionCatalogStoreDecodeError>()(
  "DesktopConnectionCatalogStoreDecodeError",
  {
    resource: Schema.Literal("encryptedCatalog"),
    catalogPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to decode ${this.resource} for the desktop connection catalog at ${this.catalogPath}.`;
  }
}

export class DesktopConnectionCatalogStoreReadError extends Schema.TaggedError<DesktopConnectionCatalogStoreReadError>()(
  "DesktopConnectionCatalogStoreReadError",
  {
    catalogPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to read the desktop connection catalog at ${this.catalogPath}.`;
  }
}

export class DesktopConnectionCatalogStoreDocumentDecodeError extends Schema.TaggedError<DesktopConnectionCatalogStoreDocumentDecodeError>()(
  "DesktopConnectionCatalogStoreDocumentDecodeError",
  {
    catalogPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to decode the desktop connection catalog document at ${this.catalogPath}.`;
  }
}

export class DesktopConnectionCatalogStoreProtectionError extends Schema.TaggedError<DesktopConnectionCatalogStoreProtectionError>()(
  "DesktopConnectionCatalogStoreProtectionError",
  {
    operation: DesktopConnectionCatalogStoreProtectionOperation,
    catalogPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop connection catalog protection failed during ${this.operation} at ${this.catalogPath}.`;
  }
}

export class DesktopConnectionCatalogStore extends Context.Service<
  DesktopConnectionCatalogStore,
  {
    readonly get: Effect.Effect<
      Option.Option<string>,
      | DesktopConnectionCatalogStoreReadError
      | DesktopConnectionCatalogStoreDocumentDecodeError
      | DesktopConnectionCatalogStoreDecodeError
      | DesktopConnectionCatalogStoreProtectionError
      | DesktopConnectionCatalogStoreWriteError
    >;
    readonly set: (
      catalog: string,
    ) => Effect.Effect<
      boolean,
      DesktopConnectionCatalogStoreWriteError | DesktopConnectionCatalogStoreProtectionError
    >;
  }
>()("@supaterm/desktop/app/DesktopConnectionCatalogStore") {}

function decodeSecretBytes(
  catalogPath: string,
  encoded: string,
): Effect.Effect<Uint8Array, DesktopConnectionCatalogStoreDecodeError> {
  return Effect.fromResult(Base64.decode(encoded)).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopConnectionCatalogStoreDecodeError({
          resource: "encryptedCatalog",
          catalogPath,
          cause,
        }),
    ),
  );
}

const readDocument = (fileSystem: FileSystem.FileSystem, catalogPath: string) =>
  fileSystem.readFileString(catalogPath).pipe(
    Effect.catch((error) =>
      error.reason._tag === "NotFound"
        ? Effect.succeed<string | null>(null)
        : Effect.fail(
            new DesktopConnectionCatalogStoreReadError({
              catalogPath,
              cause: error,
            }),
          ),
    ),
    Effect.flatMap((raw) =>
      raw === null
        ? Effect.succeedNone
        : decodeEncryptedConnectionCatalogDocumentJson(raw).pipe(
            Effect.map((document) => ({ document, raw })),
            Effect.asSome,
            Effect.mapError(
              (cause) =>
                new DesktopConnectionCatalogStoreDocumentDecodeError({
                  catalogPath,
                  cause,
                }),
            ),
          ),
    ),
  );

const writeDocument = Effect.fn("desktop.connectionCatalogStore.writeDocument")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly catalogPath: string;
  readonly contents: string;
  readonly suffix: string;
}): Effect.fn.Return<void, DesktopConnectionCatalogStoreWriteError> {
  const directory = input.path.dirname(input.catalogPath);
  const tempPath = `${input.catalogPath}.${process.pid}.${input.suffix}.tmp`;
  yield* input.fileSystem.makeDirectory(directory, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopConnectionCatalogStoreWriteError({
          operation: "create-directory",
          path: directory,
          cause,
        }),
    ),
  );
  yield* Effect.gen(function* () {
    yield* input.fileSystem.writeFileString(tempPath, input.contents).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopConnectionCatalogStoreWriteError({
            operation: "write-temporary-file",
            path: tempPath,
            cause,
          }),
      ),
    );
    yield* input.fileSystem.rename(tempPath, input.catalogPath).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopConnectionCatalogStoreWriteError({
            operation: "replace-catalog-file",
            path: input.catalogPath,
            cause,
          }),
      ),
    );
  }).pipe(
    Effect.ensuring(
      input.fileSystem.remove(tempPath, { force: true }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not remove a temporary connection catalog file.", {
            tempPath,
            error,
          }),
        ),
      ),
    ),
  );
});

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const sharedKey = yield* MacSharedKey.MacSharedKey;
  const random = yield* SecureRandom.SecureRandom;
  const access = yield* Semaphore.make(1);
  const catalogPath = environment.connectionCatalogPath;
  const encryptionAvailable = safeStorage.isEncryptionAvailable.pipe(
    Effect.mapError(
      (cause) =>
        new DesktopConnectionCatalogStoreProtectionError({
          operation: "check-encryption-availability",
          catalogPath,
          cause,
        }),
    ),
  );

  // An unreadable catalog may still hold another build's saved environments and credentials.
  const keepUnreadableCatalogFile = Effect.gen(function* () {
    const keptPath = `${catalogPath}.unreadable-${yield* Clock.currentTimeMillis}`;
    yield* fileSystem.copyFile(catalogPath, keptPath).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopConnectionCatalogStoreWriteError({
            operation: "keep-unreadable-catalog",
            path: keptPath,
            cause,
          }),
      ),
    );
    yield* Effect.logWarning("Kept an unreadable connection catalog before replacing it.", {
      keptPath,
    });
  });

  const encryptWithElectron = Effect.fn("desktop.connectionCatalogStore.encryptWithElectron")(
    function* (catalog: string) {
      if (!(yield* encryptionAvailable)) return Option.none<Uint8Array>();
      return yield* safeStorage.encryptString(catalog).pipe(
        Effect.asSome,
        Effect.mapError(
          (cause) =>
            new DesktopConnectionCatalogStoreProtectionError({
              operation: "encrypt-catalog",
              catalogPath,
              cause,
            }),
        ),
      );
    },
  );

  // Once the shared key works, a build that drops Electron's copy must not touch Electron's key:
  // macOS asks the user for a password when another team created it.
  const encryptDocument = Effect.fn("desktop.connectionCatalogStore.encryptDocument")(function* (
    catalog: string,
  ) {
    const shared = yield* sharedKey.encryptString(catalog);
    const electron =
      Option.isNone(shared) || sharedKey.keepElectronCopy
        ? yield* encryptWithElectron(catalog)
        : Option.none<Uint8Array>();
    if (Option.isNone(shared) && Option.isNone(electron)) {
      return Option.none<EncryptedConnectionCatalogDocument>();
    }
    return Option.some<EncryptedConnectionCatalogDocument>({
      version: 1,
      encryptedCatalog: Option.match(electron, { onNone: () => "", onSome: Base64.encode }),
      ...(Option.isSome(shared) ? { sharedKeyCatalog: Base64.encode(shared.value) } : {}),
    });
  });

  const writeCatalog = Effect.fn("desktop.connectionCatalogStore.writeCatalog")(function* (
    document: EncryptedConnectionCatalogDocument,
  ) {
    const encoded = yield* encodeEncryptedConnectionCatalogDocumentJson(document).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopConnectionCatalogStoreWriteError({
            operation: "encode-document",
            path: catalogPath,
            cause,
          }),
      ),
    );
    const suffix = (yield* random.uuidV4()).replace(/-/g, "");
    yield* writeDocument({
      fileSystem,
      path,
      catalogPath,
      contents: `${encoded}\n`,
      suffix,
    });
  });

  // Electron regenerates its key when the OS keyring entry is lost, orphaning the catalog for
  // good. Read it as empty so the user can reconnect, but keep a copy first: the catalog stays
  // in place until the next save replaces it, and the content-derived name keeps repeated and
  // concurrent reads to one backup.
  const preserveUndecryptableCatalog = Effect.fn(
    "desktop.connectionCatalogStore.preserveUndecryptableCatalog",
  )(function* (
    contents: string,
    encryptedCatalog: Uint8Array,
    decryptError: ElectronSafeStorage.ElectronSafeStorageDecryptError,
  ) {
    const digest = NodeCrypto.createHash("sha256").update(encryptedCatalog).digest("hex");
    const backupPath = `${catalogPath}.${digest}.undecryptable`;
    const preserveError = (cause: unknown) =>
      new DesktopConnectionCatalogStoreWriteError({
        operation: "preserve-undecryptable-catalog",
        path: backupPath,
        cause,
      });
    if (!(yield* fileSystem.exists(backupPath).pipe(Effect.mapError(preserveError)))) {
      const suffix = (yield* random.uuidV4()).replace(/-/g, "");
      // Back up the document that failed to decrypt, not the file at `catalogPath`: a
      // concurrent `set` may already have replaced it.
      yield* writeDocument({ fileSystem, path, catalogPath: backupPath, contents, suffix }).pipe(
        Effect.mapError(preserveError),
      );
      yield* Effect.logWarning(
        "The desktop connection catalog can no longer be decrypted; starting a new one.",
        { catalogPath, backupPath, reason: decryptError._tag },
      );
    }
  });

  const decryptWithSharedKey = (document: EncryptedConnectionCatalogDocument) =>
    Option.fromNullishOr(document.sharedKeyCatalog).pipe(
      Option.flatMap((encoded) => Result.getSuccess(Base64.decode(encoded))),
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: sharedKey.decryptString,
      }),
    );

  const decryptWithElectron = Effect.fn("desktop.connectionCatalogStore.decryptWithElectron")(
    function* (snapshot: {
      readonly document: EncryptedConnectionCatalogDocument;
      readonly raw: string;
    }) {
      const encryptedCatalog = yield* decodeSecretBytes(
        catalogPath,
        snapshot.document.encryptedCatalog,
      );
      return yield* safeStorage.decryptString(encryptedCatalog).pipe(
        Effect.asSome,
        Effect.catchTags({
          ElectronSafeStorageDecryptError: (error) =>
            preserveUndecryptableCatalog(snapshot.raw, encryptedCatalog, error).pipe(
              Effect.as(Option.none<string>()),
            ),
        }),
      );
    },
  );

  const keepUnreadableCatalog = Effect.gen(function* () {
    const snapshot = yield* readDocument(fileSystem, catalogPath);
    if (Option.isNone(snapshot)) return;
    const shared = yield* decryptWithSharedKey(snapshot.value.document);
    const catalog = Option.isSome(shared) ? shared : yield* decryptWithElectron(snapshot.value);
    if (Option.isSome(catalog)) yield* decodeRuntimeConnectionCatalogDocumentJson(catalog.value);
  }).pipe(
    Effect.catchTags({
      DesktopConnectionCatalogStoreReadError: () => keepUnreadableCatalogFile,
      DesktopConnectionCatalogStoreDocumentDecodeError: () => keepUnreadableCatalogFile,
      DesktopConnectionCatalogStoreDecodeError: () => keepUnreadableCatalogFile,
      SchemaError: () => keepUnreadableCatalogFile,
    }),
  );

  // Gives a catalog only Electron's key can read a copy that outlives a change of signing team.
  const addSharedKeyCopy = Effect.fn("desktop.connectionCatalogStore.addSharedKeyCopy")(
    function* (catalog: string) {
      const document = yield* encryptDocument(catalog);
      if (Option.isSome(document) && document.value.sharedKeyCatalog !== undefined) {
        yield* writeCatalog(document.value);
      }
    },
    Effect.catch((error) =>
      Effect.logWarning("Could not save the connection catalog with the shared key.", { error }),
    ),
  );

  return DesktopConnectionCatalogStore.of({
    get: Effect.gen(function* () {
      const document = yield* readDocument(fileSystem, catalogPath);
      if (Option.isNone(document)) {
        return Option.none<string>();
      }
      const shared = yield* decryptWithSharedKey(document.value.document);
      if (Option.isSome(shared)) {
        return shared;
      }
      if (!(yield* encryptionAvailable)) {
        return Option.none<string>();
      }
      const catalog = yield* decryptWithElectron(document.value);
      if (Option.isSome(catalog)) {
        yield* addSharedKeyCopy(catalog.value);
      }
      return catalog;
    }).pipe(access.withPermits(1), Effect.withSpan("desktop.connectionCatalogStore.get")),
    set: Effect.fn("desktop.connectionCatalogStore.set")(function* (catalog) {
      const document = yield* encryptDocument(catalog);
      if (Option.isNone(document)) {
        return false;
      }
      yield* keepUnreadableCatalog;
      yield* writeCatalog(document.value);
      return true;
    }, access.withPermits(1)),
  });
});

export const layer = Layer.effect(DesktopConnectionCatalogStore, make);
