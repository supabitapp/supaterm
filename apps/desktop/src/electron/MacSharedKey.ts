// oxlint-disable effecttsgo/node-builtin-import -- Effect has no AES-GCM cipher.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

const decodePackageMetadata = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      supatermSharedKey: Schema.optional(
        Schema.Struct({ accessGroup: Schema.String, keepElectronCopy: Schema.Boolean }),
      ),
    }),
  ),
);

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

class MacSharedKeyUnavailableError extends Schema.TaggedError<MacSharedKeyUnavailableError>()(
  "MacSharedKeyUnavailableError",
  { accessGroup: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not read the key in Keychain group ${this.accessGroup}.`;
  }
}

/**
 * Encrypts with a key in a Keychain App Group. macOS ties Electron's own key to the Apple team
 * that signed the app, but an App Group can move to another team, so this key outlives a change
 * of team. Only release builds signed with a profile for the group have it.
 */
export class MacSharedKey extends Context.Service<
  MacSharedKey,
  {
    /** Whether builds without this key may still need a copy encrypted by Electron. */
    readonly keepElectronCopy: boolean;
    readonly encryptString: (value: string) => Effect.Effect<Option.Option<Uint8Array>>;
    readonly decryptString: (value: Uint8Array) => Effect.Effect<Option.Option<string>>;
  }
>()("@supaterm/desktop/electron/MacSharedKey") {}

export const encryptWithKey = (key: Uint8Array, value: string): Uint8Array => {
  const nonce = NodeCrypto.randomBytes(NONCE_BYTES);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
};

export const decryptWithKey = (key: Uint8Array, value: Uint8Array): string => {
  const encrypted = value.subarray(NONCE_BYTES + TAG_BYTES);
  const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, value.subarray(0, NONCE_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(value.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
};

const readKey = async (library: string, accessGroup: string) => {
  const koffi = await import("koffi");
  const sharedKey = koffi
    .load(library)
    .func("int32_t SupatermSharedKey(const char *accessGroup, _Out_ uint8_t *key)");
  const key = new Uint8Array(KEY_BYTES);
  const status = await new Promise<number>((resolve, reject) => {
    sharedKey.async(accessGroup, key, (error: unknown, result: number) =>
      error ? reject(error) : resolve(result),
    );
  });
  if (status !== 0) throw new Error(`Keychain status ${status}`);
  return key;
};

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const metadata =
    environment.platform === "darwin" && environment.isPackaged
      ? yield* fileSystem
          .readFileString(environment.path.join(environment.appRoot, "package.json"))
          .pipe(
            Effect.flatMap(decodePackageMetadata),
            Effect.map((parsed) => parsed.supatermSharedKey),
            Effect.orElseSucceed(() => undefined),
          )
      : undefined;

  const loadKey = Effect.fn("MacSharedKey.loadKey")(function* (accessGroup: string) {
    const library = environment.path.join(
      environment.resourcesPath,
      "shared-key",
      "SharedKey.dylib",
    );
    return yield* Effect.tryPromise({
      try: () => readKey(library, accessGroup),
      catch: (cause) => new MacSharedKeyUnavailableError({ accessGroup, cause }),
    });
  });
  const loaded = yield* Ref.make(Option.none<Uint8Array>());
  const key = Effect.gen(function* () {
    const current = yield* Ref.get(loaded);
    if (metadata === undefined || Option.isSome(current)) return current;
    const next = yield* loadKey(metadata.accessGroup).pipe(
      Effect.asSome,
      Effect.catch((error) =>
        Effect.logWarning(error.message, { cause: error.cause }).pipe(
          Effect.as(Option.none<Uint8Array>()),
        ),
      ),
    );
    yield* Ref.set(loaded, next);
    return next;
  });

  return MacSharedKey.of({
    keepElectronCopy: metadata?.keepElectronCopy ?? true,
    encryptString: Effect.fn("MacSharedKey.encryptString")(function* (value) {
      return Option.map(yield* key, (current) => encryptWithKey(current, value));
    }),
    decryptString: Effect.fn("MacSharedKey.decryptString")(function* (value) {
      return Option.flatMap(
        yield* key,
        Option.liftThrowable((current) => decryptWithKey(current, value)),
      );
    }),
  });
});

export const layer = Layer.effect(MacSharedKey, make);
