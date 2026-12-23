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

interface ConnectionCatalogSnapshot {
  readonly document: EncryptedConnectionCatalogDocument;
  readonly raw: string;
}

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
  )(function* (contents: string) {
    const digest = NodeCrypto.createHash("sha256").update(contents).digest("hex");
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
        "Part of the desktop connection catalog can no longer be decrypted.",
        {
          catalogPath,
          backupPath,
        },
      );
    }
  });

  const decryptWithSharedKey = (encoded: string | undefined) =>
    Option.fromNullishOr(encoded).pipe(
      Option.flatMap((value) => Result.getSuccess(Base64.decode(value))),
      Option.match({ onNone: () => Effect.succeedNone, onSome: sharedKey.decryptString }),
    );

  // The shared copy wins because builds without the shared key drop it whenever they save. A
  // readable one also keeps Electron's key out of it: macOS asks the user for a password when
  // another team created that key.
  const openCatalog = Effect.fn("desktop.connectionCatalogStore.openCatalog")(function* (
    document: EncryptedConnectionCatalogDocument,
  ) {
    const shared = yield* decryptWithSharedKey(document.sharedKeyCatalog);
    if (Option.isSome(shared)) return { catalog: shared, state: "read" } as const;
    if (document.encryptedCatalog === "") {
      return { catalog: Option.none<string>(), state: "undecryptable" } as const;
    }
    if (!(yield* encryptionAvailable)) {
      return { catalog: Option.none<string>(), state: "unavailable" } as const;
    }
    const encrypted = yield* decodeSecretBytes(catalogPath, document.encryptedCatalog);
    const catalog = yield* safeStorage.decryptString(encrypted).pipe(Effect.option);
    const complete = Option.isSome(catalog) && document.sharedKeyCatalog === undefined;
    return { catalog, state: complete ? "read" : "undecryptable" } as const;
  });

  // Returns the copy only Electron's key can read, so a save that skips that key can keep it.
  const keepUnreadableCatalog = Effect.gen(function* () {
    const snapshot = yield* readDocument(fileSystem, catalogPath);
    if (Option.isNone(snapshot)) return "";
    const { catalog, state } = yield* openCatalog(snapshot.value.document);
    if (state !== "read") yield* preserveUndecryptableCatalog(snapshot.value.raw);
    if (Option.isSome(catalog)) yield* decodeRuntimeConnectionCatalogDocumentJson(catalog.value);
    return snapshot.value.document.encryptedCatalog;
  }).pipe(
    Effect.catchTags({
      DesktopConnectionCatalogStoreReadError: () => Effect.as(keepUnreadableCatalogFile, ""),
      DesktopConnectionCatalogStoreDocumentDecodeError: () =>
        Effect.as(keepUnreadableCatalogFile, ""),
      DesktopConnectionCatalogStoreDecodeError: () => Effect.as(keepUnreadableCatalogFile, ""),
      SchemaError: () => Effect.as(keepUnreadableCatalogFile, ""),
    }),
  );

  // Adds the copy that outlives a change of signing team and leaves Electron's copy as it was.
  const addSharedKeyCopy = Effect.fn("desktop.connectionCatalogStore.addSharedKeyCopy")(
    function* (snapshot: ConnectionCatalogSnapshot, catalog: string) {
      const shared = yield* sharedKey.encryptString(catalog);
      if (Option.isNone(shared)) return;
      const current = yield* readDocument(fileSystem, catalogPath);
      if (!Option.exists(current, ({ raw }) => raw === snapshot.raw)) return;
      yield* writeCatalog({
        ...snapshot.document,
        sharedKeyCatalog: Base64.encode(shared.value),
      });
    },
    Effect.catch((error) =>
      Effect.logWarning("Could not save the connection catalog with the shared key.", { error }),
    ),
  );

  return DesktopConnectionCatalogStore.of({
    get: Effect.gen(function* () {
      const snapshot = yield* readDocument(fileSystem, catalogPath);
      if (Option.isNone(snapshot)) {
        return Option.none<string>();
      }
      const { document, raw } = snapshot.value;
      const { catalog, state } = yield* openCatalog(document);
      if (state === "undecryptable") yield* preserveUndecryptableCatalog(raw);
      if (Option.isSome(catalog) && document.sharedKeyCatalog === undefined) {
        yield* addSharedKeyCopy(snapshot.value, catalog.value);
      }
      return catalog;
    }).pipe(access.withPermits(1), Effect.withSpan("desktop.connectionCatalogStore.get")),
    set: Effect.fn("desktop.connectionCatalogStore.set")(function* (catalog) {
      const shared = yield* sharedKey.encryptString(catalog);
      const electron =
        Option.isNone(shared) || sharedKey.keepElectronCopy
          ? yield* encryptWithElectron(catalog)
          : Option.none<Uint8Array>();
      if (Option.isNone(shared) && Option.isNone(electron)) {
        return false;
      }
      const previousElectronCopy = yield* keepUnreadableCatalog;
      yield* writeCatalog({
        version: 1,
        encryptedCatalog: Option.match(electron, {
          onNone: () => previousElectronCopy,
          onSome: Base64.encode,
        }),
        ...(Option.isSome(shared) ? { sharedKeyCatalog: Base64.encode(shared.value) } : {}),
      });
      return true;
    }, access.withPermits(1)),
  });
});

export const layer = Layer.effect(DesktopConnectionCatalogStore, make);
