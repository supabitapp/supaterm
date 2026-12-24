import { ServerSettingsError, type ServerSettings } from "@supaterm/contracts/settings";
import { writeFileStringAtomically } from "@supaterm/shared/atomicWrite";
import { fromJsonStringPretty, fromLenientJson } from "@supaterm/shared/schemaJson";
import { resolveSymlinkTarget } from "@supaterm/shared/symlink";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { lock } from "proper-lockfile";

import * as ServerConfig from "../config.ts";
import { resolveBaseDir } from "../os-jank.ts";
import { readInstalledPolicy } from "./policy.ts";

const SparseSettings = Schema.Record(Schema.String, Schema.Unknown);
const decodeSettingsJson = Schema.decodeUnknownEffect(fromLenientJson(SparseSettings));
const encodeSettingsJson = Schema.encodeEffect(fromJsonStringPretty(SparseSettings));
const CONCURRENT_WRITE_ATTEMPTS = 5;
const SETTINGS_LOCK_RETRIES = 20;
const SETTINGS_LOCK_STALE_MS = 30_000;
const DEV_VARIANT_PLACEHOLDER_URL = new URL("http://localhost");

export class SettingsFileUnreadableError extends Schema.TaggedError<SettingsFileUnreadableError>()(
  "SettingsFileUnreadableError",
  { settingsPath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not read ${this.settingsPath}. Fix its permissions, then run this again.`;
  }
}

export class SettingsFileMalformedError extends Schema.TaggedError<SettingsFileMalformedError>()(
  "SettingsFileMalformedError",
  { settingsPath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `${this.settingsPath} is not a JSON object. Fix it, then run this again.`;
  }
}

export class SettingsWriteBusyError extends Schema.TaggedError<SettingsWriteBusyError>()(
  "SettingsWriteBusyError",
  { settingsPath: Schema.String, attempts: Schema.Number },
) {
  override get message(): string {
    return `${this.settingsPath} kept changing while writing (gave up after ${this.attempts} attempts). Try again.`;
  }
}

export class SettingsWriteError extends Schema.TaggedError<SettingsWriteError>()(
  "SettingsWriteError",
  { settingsPath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not write ${this.settingsPath}.`;
  }
}

export const resolveSettingsPaths = Effect.fnUntraced(function* (
  explicitBaseDir: Option.Option<string>,
  development = false,
) {
  const envHome = Option.filter(
    yield* Config.String("SUPATERM_HOME").pipe(Config.option),
    (value) => value.trim().length > 0,
  );
  const configuredBaseDir = Option.orElse(explicitBaseDir, () => envHome);
  const baseDir = yield* resolveBaseDir(Option.getOrUndefined(configuredBaseDir));
  return yield* ServerConfig.deriveServerPaths(
    baseDir,
    development ? DEV_VARIANT_PLACEHOLDER_URL : undefined,
    {
      baseDirIsExplicit: Option.isSome(configuredBaseDir),
    },
  );
});

export const readSettingsObject = Effect.fnUntraced(function* (settingsPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs
    .exists(settingsPath)
    .pipe(Effect.mapError((cause) => new SettingsFileUnreadableError({ settingsPath, cause })));
  if (!exists) return { raw: undefined, settings: {} as Record<string, unknown> };

  const raw = yield* fs
    .readFileString(settingsPath)
    .pipe(Effect.mapError((cause) => new SettingsFileUnreadableError({ settingsPath, cause })));
  if (raw.trim().length === 0) return { raw, settings: {} as Record<string, unknown> };

  const settings = yield* decodeSettingsJson(raw).pipe(
    Effect.mapError((cause) => new SettingsFileMalformedError({ settingsPath, cause })),
  );
  return { raw, settings };
});

const isLockedError = (cause: unknown) =>
  (cause as { readonly code?: unknown } | null)?.code === "ELOCKED";

/**
 * The lock serializes separate CLI processes, whose read-check-rename would otherwise each
 * write back the keys they read and silently drop the other process's update.
 */
export const editSettingsObject = Effect.fnUntraced(function* (
  settingsPath: string,
  edit: (settings: Record<string, unknown>) => Record<string, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const writeFailed = (cause: unknown) => new SettingsWriteError({ settingsPath, cause });
  const targetPath = yield* resolveSymlinkTarget(settingsPath).pipe(Effect.mapError(writeFailed));
  const targetDirectory = path.dirname(targetPath);
  yield* fs.makeDirectory(targetDirectory, { recursive: true }).pipe(Effect.mapError(writeFailed));
  const canonicalDirectory = yield* fs.realPath(targetDirectory).pipe(Effect.mapError(writeFailed));
  const lockTargetPath = path.join(canonicalDirectory, path.basename(targetPath));
  const lockfilePath = path.join(canonicalDirectory, `.${path.basename(targetPath)}.lock`);

  const attemptEdit = Effect.gen(function* () {
    const { raw, settings } = yield* readSettingsObject(settingsPath);
    const contents = yield* encodeSettingsJson(edit(settings)).pipe(Effect.mapError(writeFailed));
    yield* writeFileStringAtomically({
      filePath: lockTargetPath,
      contents: `${contents}\n`,
      // The server does not take the lock, and a process suspended past its lease loses it, so
      // the file can still change until the rename.
      beforeRename: fs.readFileString(lockTargetPath).pipe(
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((current) =>
          current === raw
            ? Effect.void
            : Effect.fail(
                new SettingsWriteBusyError({ settingsPath, attempts: CONCURRENT_WRITE_ATTEMPTS }),
              ),
        ),
      ),
    }).pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(writeFailed(cause)) }));
  });

  yield* Effect.scoped(
    Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          lock(lockTargetPath, {
            realpath: false,
            lockfilePath,
            stale: SETTINGS_LOCK_STALE_MS,
            retries: {
              retries: SETTINGS_LOCK_RETRIES,
              factor: 1.5,
              minTimeout: 20,
              maxTimeout: 200,
            },
            // The check before the rename covers a lost lease; the default handler throws.
            onCompromised: () => {},
          }),
        catch: (cause) =>
          isLockedError(cause)
            ? new SettingsWriteBusyError({ settingsPath, attempts: SETTINGS_LOCK_RETRIES })
            : writeFailed(cause),
      }),
      (release) => Effect.promise(() => release().catch(() => undefined)),
    ).pipe(
      Effect.andThen(
        attemptEdit.pipe(
          Effect.retry({
            times: CONCURRENT_WRITE_ATTEMPTS - 1,
            while: (error) => error._tag === "SettingsWriteBusyError",
          }),
        ),
      ),
    ),
  );
});

type InstalledPolicy = Effect.Success<typeof readInstalledPolicy>;

export type ManagedSetting =
  | { readonly _tag: "Unmanaged" }
  | { readonly _tag: "Locked"; readonly organization: string; readonly effective: unknown }
  | { readonly _tag: "Capped"; readonly organization: string; readonly effective: unknown };

const overlaps = (path: string, setting: string) =>
  path === setting || path.startsWith(`${setting}.`) || setting.startsWith(`${path}.`);

/**
 * How the installed policy treats the top-level `setting` when the server reads `requested`, the
 * policy's defaults with the settings file applied. A lock on it, or on a path inside or around
 * it, decides its value whatever is stored; `Capped` is a value the ceiling lowers on read.
 */
export const classifyManagedSetting = (
  policy: InstalledPolicy,
  setting: keyof ServerSettings,
  requested: ServerSettings,
): ManagedSetting => {
  const organization = policy.document?.organization;
  if (organization === undefined) return { _tag: "Unmanaged" };
  const effective = policy.settings.applyLocks(requested)[setting];
  if (policy.settings.lockedPaths.some((path) => overlaps(path, setting))) {
    return { _tag: "Locked", organization, effective };
  }
  return Equal.equals(requested[setting], effective)
    ? { _tag: "Unmanaged" }
    : { _tag: "Capped", organization, effective };
};

/**
 * Vets `write` to the top-level `setting`. A locked value the write already matches needs no
 * write, so the user's own stored value outlives the policy; any other value for a locked
 * setting is refused.
 */
export const vetManagedSettingWrite = Effect.fnUntraced(function* (
  settingsPath: string,
  setting: keyof ServerSettings,
  write: (settings: ServerSettings) => ServerSettings,
) {
  const policy = yield* readInstalledPolicy;
  const requested = write(policy.settings.defaults);
  const managed = classifyManagedSetting(policy, setting, requested);
  if (managed._tag === "Locked" && !Equal.equals(requested[setting], managed.effective)) {
    return yield* new ServerSettingsError({
      settingsPath,
      operation: "write-managed-setting",
      managedSetting: setting,
      managedBy: managed.organization,
    });
  }
  return managed;
});
