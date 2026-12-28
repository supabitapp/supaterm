// oxlint-disable effecttsgo/node-builtin-import -- publishing and rollback require atomic directory renames.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import {
  EnvironmentThemeFile,
  EnvironmentThemeId,
  environmentThemeFileHasColors,
} from "@supaterm/contracts/server";
import { themeCssLoadsRemoteFiles } from "@supaterm/shared/themeCss";
import { BUILT_IN_THEME_IDS, UNPUBLISHABLE_THEME_IDS } from "@supaterm/shared/themePalettes";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import * as HostProcess from "@supaterm/shared/HostProcess";
import {
  acquireThemePublishLock,
  CSS_LOADS_FILES,
  EnvironmentThemeRefusedError,
  MAX_THEME_FILE_BYTES,
  readPublishedThemes,
  readThemeFileGuarded,
} from "../environmentTheme.ts";
import { expandHomePath } from "../os-jank.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { baseDirFlag } from "./config.ts";
import {
  editSettingsObject,
  readSettingsObject,
  resolveSettingsPaths,
  vetManagedSettingWrite,
} from "./settingsFile.ts";
import { resolveHostCliHint } from "./invocation.ts";

const decodeThemeFileJsonExit = Schema.decodeUnknownExit(
  Schema.fromJsonString(EnvironmentThemeFile),
);
const isEnvironmentThemeId = Schema.is(EnvironmentThemeId);
const THEME_JSON_SUFFIX = /\.json$/i;

export class ThemeFileUnreadableError extends Schema.TaggedError<ThemeFileUnreadableError>()(
  "ThemeFileUnreadableError",
  { filePath: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Could not read ${this.filePath}.`;
  }
}

export class ThemeFileInvalidError extends Schema.TaggedError<ThemeFileInvalidError>()(
  "ThemeFileInvalidError",
  { filePath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `${this.filePath} is not a valid theme file. Use a theme exported from Supaterm, or a seeded file with name, appearance, canvas, and accent.`;
  }
}

export class ThemeFileTooLargeError extends Schema.TaggedError<ThemeFileTooLargeError>()(
  "ThemeFileTooLargeError",
  { filePath: Schema.String, limit: Schema.Number },
) {
  override get message(): string {
    return `${this.filePath} is larger than ${this.limit} bytes, which is more than a theme can publish.`;
  }
}

export class ThemeFileColorlessError extends Schema.TaggedError<ThemeFileColorlessError>()(
  "ThemeFileColorlessError",
  { filePath: Schema.String },
) {
  override get message(): string {
    return `${this.filePath} has no colors to publish.`;
  }
}

export class ThemePublishError extends Schema.TaggedError<ThemePublishError>()(
  "ThemePublishError",
  { themesDir: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not publish the theme into ${this.themesDir}.`;
  }
}

export class ThemeDestinationDirectoryError extends Schema.TaggedError<ThemeDestinationDirectoryError>()(
  "ThemeDestinationDirectoryError",
  { themeId: Schema.String, destinationPath: Schema.String },
) {
  override get message(): string {
    return `${this.destinationPath} is a directory, so the theme cannot be published as "${this.themeId}". Move it, or pass another id with --id.`;
  }
}

const isThemeDestinationDirectoryError = Schema.is(ThemeDestinationDirectoryError);

const INVALID_THEME_ID_REASON =
  "is not a valid theme id (lowercase letters, digits, and hyphens; not an appearance keyword)";

export class ThemeIdUnknownError extends Schema.TaggedError<ThemeIdUnknownError>()(
  "ThemeIdUnknownError",
  { themeId: Schema.String, known: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `No theme named "${this.themeId}". Available: ${this.known.join(", ")}. Publish one by passing a theme file instead of an id.`;
  }
}

export class ThemeIdInvalidError extends Schema.TaggedError<ThemeIdInvalidError>()(
  "ThemeIdInvalidError",
  { themeId: Schema.String },
) {
  override get message(): string {
    return `"${this.themeId}" ${INVALID_THEME_ID_REASON}.`;
  }
}

export class ThemeFileIdInvalidError extends Schema.TaggedError<ThemeFileIdInvalidError>()(
  "ThemeFileIdInvalidError",
  { themeId: Schema.String, filePath: Schema.String },
) {
  override get message(): string {
    return `"${this.themeId}" ${INVALID_THEME_ID_REASON}. Pass one with --id.`;
  }
}

export class ThemeIdFlagUnusedError extends Schema.TaggedError<ThemeIdFlagUnusedError>()(
  "ThemeIdFlagUnusedError",
  { themeId: Schema.String },
) {
  override get message(): string {
    return `--id names a theme file's published id, but "${this.themeId}" is a theme id, not a file.`;
  }
}

export class ThemeTargetMissingError extends Schema.TaggedError<ThemeTargetMissingError>()(
  "ThemeTargetMissingError",
  { clearCommand: Schema.String },
) {
  override get message(): string {
    return `Provide a theme id or file, or run \`${this.clearCommand}\` to remove the theme.`;
  }
}

const hasLiveServer = (statePath: string) =>
  readPersistedServerRuntimeState(statePath).pipe(
    Effect.map((state) => Option.isSome(state) && isProcessAlive(state.value.pid)),
    Effect.orElseSucceed(() => false),
  );

const resolveThemePaths = Effect.fnUntraced(function* (explicitBaseDir: Option.Option<string>) {
  const envHome = Option.filter(
    yield* Config.String("SUPATERM_HOME").pipe(Config.option),
    (value) => value.trim().length > 0,
  );
  const configuredBaseDir = Option.orElse(explicitBaseDir, () => envHome);
  // A dev server with an implicit home keeps its state in `dev`; follow it unless a
  // `userdata` server is running too, the same order `supaterm pair` checks.
  let paths = yield* resolveSettingsPaths(configuredBaseDir);
  if (Option.isNone(configuredBaseDir) && !(yield* hasLiveServer(paths.serverRuntimeStatePath))) {
    const devPaths = yield* resolveSettingsPaths(Option.none(), true);
    if (yield* hasLiveServer(devPaths.serverRuntimeStatePath)) paths = devPaths;
  }
  return { settingsPath: paths.settingsPath, themesDir: paths.environmentThemesDir };
});

const writeDefaultTheme = Effect.fnUntraced(function* (input: {
  readonly settingsPath: string;
  readonly themeId: string;
}) {
  const managed = yield* vetManagedSettingWrite(input.settingsPath, "defaultTheme", (settings) => ({
    ...settings,
    defaultTheme: input.themeId,
  }));
  if (managed._tag === "Locked") {
    yield* Console.log(
      `The environment theme is managed by ${managed.organization} and already set; nothing to change.\n`,
    );
    return false;
  }
  const setAt = DateTime.formatIso(yield* DateTime.now);
  yield* editSettingsObject(input.settingsPath, (settings) => {
    if (input.themeId.length > 0) {
      return { ...settings, defaultTheme: input.themeId, defaultThemeSetAt: setAt };
    }
    const { defaultTheme: _theme, defaultThemeSetAt: _setAt, ...rest } = settings;
    return rest;
  });
  return true;
});

const publishThemeFile = Effect.fn(function* (input: {
  readonly themesDir: string;
  readonly filePath: string;
  readonly explicitId: Option.Option<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const info = yield* fs
    .stat(input.filePath)
    .pipe(
      Effect.mapError((cause) => new ThemeFileUnreadableError({ filePath: input.filePath, cause })),
    );
  if (info.type !== "File") {
    return yield* new ThemeFileUnreadableError({ filePath: input.filePath });
  }
  if (Number(info.size) > MAX_THEME_FILE_BYTES) {
    return yield* new ThemeFileTooLargeError({
      filePath: input.filePath,
      limit: MAX_THEME_FILE_BYTES,
    });
  }

  const resolvedSource = yield* fs
    .realPath(input.filePath)
    .pipe(
      Effect.mapError((cause) => new ThemeFileUnreadableError({ filePath: input.filePath, cause })),
    );
  const raw = readThemeFileGuarded(resolvedSource, MAX_THEME_FILE_BYTES);
  if (raw === null) {
    return yield* new ThemeFileUnreadableError({ filePath: input.filePath });
  }

  const decoded = decodeThemeFileJsonExit(raw);
  if (decoded._tag === "Failure") {
    return yield* new ThemeFileInvalidError({ filePath: input.filePath, cause: decoded.cause });
  }
  if (!environmentThemeFileHasColors(decoded.value)) {
    return yield* new ThemeFileColorlessError({ filePath: input.filePath });
  }

  const fileBasename = path.basename(input.filePath).replace(THEME_JSON_SUFFIX, "");
  const themeId = Option.getOrElse(input.explicitId, () => fileBasename);
  // The same rules the watcher applies when it reads the directory back, so a
  // publish cannot report success for a file that will then be skipped.
  if (!isEnvironmentThemeId(themeId) || UNPUBLISHABLE_THEME_IDS.has(themeId)) {
    return yield* new ThemeFileIdInvalidError({ themeId, filePath: input.filePath });
  }
  if (decoded.value.css !== undefined && themeCssLoadsRemoteFiles(decoded.value.css)) {
    return yield* new EnvironmentThemeRefusedError({
      themeId,
      problem: CSS_LOADS_FILES,
    });
  }

  const destinationPath = path.join(input.themesDir, `${themeId}.json`);
  const stagingPath = `${destinationPath}.staging-${process.pid}`;
  const whileLocked = yield* acquireThemePublishLock(input.themesDir, themeId);

  const publishFailure = (cause: unknown) =>
    new ThemePublishError({ themesDir: input.themesDir, cause });

  const destinationIsDirectory = yield* Effect.try({
    try: () => NodeFS.lstatSync(destinationPath, { throwIfNoEntry: false })?.isDirectory() ?? false,
    catch: publishFailure,
  });
  if (destinationIsDirectory) {
    return yield* new ThemeDestinationDirectoryError({ themeId, destinationPath });
  }

  const publishedBefore = yield* readPublishedThemes(input.themesDir);

  // O_EXCL prevents following a symlink at the predictable staging path.
  // Preserve bytes exactly: even an added newline could exceed the watcher's size limit.
  const stagedIno = yield* Effect.try({
    try: () => {
      try {
        NodeFS.unlinkSync(stagingPath);
      } catch {}
      const fd = NodeFS.openSync(
        stagingPath,
        NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL,
        0o644,
      );
      try {
        NodeFS.writeFileSync(fd, raw);
        return NodeFS.fstatSync(fd).ino;
      } finally {
        NodeFS.closeSync(fd);
      }
    },
    catch: publishFailure,
  });

  const backupPath = yield* Effect.try({
    try: () => {
      // A fresh path leaves any backup from a crashed publish intact.
      const rollbackPath = `${destinationPath}.rollback-${NodeCrypto.randomUUID()}`;
      // A rename onto a regular file rejects a directory even if it appeared after lstat.
      const fd = NodeFS.openSync(rollbackPath, "wx", 0o600);
      let saved = false;
      try {
        NodeFS.closeSync(fd);
        NodeFS.renameSync(destinationPath, rollbackPath);
        saved = true;
        return rollbackPath;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        if (NodeFS.lstatSync(destinationPath, { throwIfNoEntry: false })?.isDirectory()) {
          throw new ThemeDestinationDirectoryError({ themeId, destinationPath });
        }
        throw error;
      } finally {
        if (!saved) {
          try {
            NodeFS.unlinkSync(rollbackPath);
          } catch {}
        }
      }
    },
    catch: (cause) => (isThemeDestinationDirectoryError(cause) ? cause : publishFailure(cause)),
  }).pipe(
    Effect.onError(() =>
      Effect.sync(() => {
        try {
          NodeFS.unlinkSync(stagingPath);
        } catch {}
      }),
    ),
  );

  const revert = whileLocked(
    Effect.sync(() => {
      try {
        NodeFS.unlinkSync(stagingPath);
      } catch {}
      try {
        // Only replace this process's inode or an empty destination; concurrent publishers win.
        const destinationIno = (() => {
          try {
            return NodeFS.lstatSync(destinationPath).ino;
          } catch {
            return null;
          }
        })();
        if (backupPath !== null) {
          if (destinationIno === null || destinationIno === stagedIno) {
            NodeFS.renameSync(backupPath, destinationPath);
          } else {
            NodeFS.unlinkSync(backupPath);
          }
        } else if (destinationIno === stagedIno) {
          NodeFS.unlinkSync(destinationPath);
        }
      } catch {}
    }),
  );
  const cleanup = Effect.sync(() => {
    try {
      if (backupPath !== null) NodeFS.unlinkSync(backupPath);
    } catch {}
  });

  yield* Effect.try({
    try: () => NodeFS.renameSync(stagingPath, destinationPath),
    catch: publishFailure,
  }).pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const published = yield* readPublishedThemes(input.themesDir);
        const ids = new Set(published.map(({ id }) => id));
        if (!ids.has(themeId) || publishedBefore.some(({ id }) => !ids.has(id))) {
          return yield* new EnvironmentThemeRefusedError({
            themeId,
            problem: `could not be published. Check the theme count and total size in ${input.themesDir}.`,
          });
        }
      }),
    ),
    Effect.onError(() => revert),
  );

  return { themeId, revert, cleanup };
});

/**
 * The mobile default is absent on purpose -- web and desktop cannot resolve it
 * and mobile does not follow this setting, so naming it would be the silent
 * no-op this check exists to stop.
 */
const resolvableThemeIds = Effect.fn(function* (themesDir: string) {
  const published = yield* readPublishedThemes(themesDir);
  return [...BUILT_IN_THEME_IDS, ...published.map((theme) => theme.id)].toSorted();
});

const themeSetCommand = Command.make("set", {
  baseDir: baseDirFlag,
  id: Flag.String("id").pipe(
    Flag.withDescription("Id to publish a theme file under. Defaults to its filename."),
    Flag.optional,
  ),
  theme: Argument.String("theme").pipe(
    Argument.withDescription(
      "A theme id from `supaterm theme show`, or a theme JSON file to publish and use.",
    ),
  ),
}).pipe(
  Command.withDescription(
    "Set this environment's theme. Changes its web app and the desktop app on this machine, but not desktop apps elsewhere.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let target = yield* expandHomePath(flags.theme.trim());
      if (target.length === 0) {
        return yield* new ThemeTargetMissingError({
          clearCommand: yield* resolveHostCliHint("theme clear", flags.baseDir),
        });
      }
      const paths = yield* resolveThemePaths(flags.baseDir);

      // Path-shaped first, existence second. Deciding on existence alone would
      // make `supaterm theme set ocean` publish ./ocean whenever the cwd happens to
      // hold a file by that name, instead of selecting the built-in.
      const looksLikePath =
        THEME_JSON_SUFFIX.test(target) ||
        target.includes("/") ||
        target.includes("\\") ||
        target.startsWith("~");
      if (looksLikePath) {
        // Spaces stay part of the path when the argument names a file as typed. Win32 drops
        // trailing spaces from ordinary paths, so only leading ones can name another file there.
        const expanded = yield* expandHomePath(flags.theme);
        const asTyped =
          (yield* HostProcess.Platform) === "win32" && !expanded.startsWith("\\\\?\\")
            ? expanded.replace(/ +$/, "")
            : expanded;
        const info = yield* fs.stat(asTyped).pipe(Effect.option);
        if (Option.isSome(info) && info.value.type === "File") target = asTyped;
      }
      const targetIsFile =
        looksLikePath && (yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false)));
      let themeId: string;
      let revertPublish: Effect.Effect<void> = Effect.void;
      let cleanupPublish: Effect.Effect<void> = Effect.void;
      if (targetIsFile) {
        yield* readSettingsObject(paths.settingsPath);
        const published = yield* publishThemeFile({
          themesDir: paths.themesDir,
          filePath: target,
          explicitId: flags.id,
        });
        themeId = published.themeId;
        revertPublish = published.revert;
        cleanupPublish = published.cleanup;
      } else if (looksLikePath) {
        return yield* new ThemeFileUnreadableError({ filePath: target });
      } else if (Option.isSome(flags.id)) {
        return yield* new ThemeIdFlagUnusedError({ themeId: target });
      } else if (isEnvironmentThemeId(target)) {
        const known = yield* resolvableThemeIds(paths.themesDir);
        if (!known.includes(target)) {
          return yield* new ThemeIdUnknownError({ themeId: target, known });
        }
        themeId = target;
      } else {
        return yield* new ThemeIdInvalidError({ themeId: target });
      }

      const written = yield* writeDefaultTheme({ settingsPath: paths.settingsPath, themeId }).pipe(
        Effect.onError(() => revertPublish),
      );
      yield* cleanupPublish;
      if (!written) return;
      yield* Console.log(
        targetIsFile
          ? `Published ${target} as "${themeId}" and set it as the environment theme.\n`
          : `Environment theme set to "${themeId}" in ${paths.settingsPath}.\n`,
      );
    }).pipe(
      Effect.scoped,
      // Without a cause, the message is the whole story: print it, not a stack.
      Effect.catchIf(
        (error) => error.cause === undefined,
        (error) =>
          Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
      ),
    ),
  ),
);

const themeClearCommand = Command.make("clear", { baseDir: baseDirFlag }).pipe(
  Command.withDescription("Remove this environment's theme. Apps keep the theme they have."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const paths = yield* resolveThemePaths(flags.baseDir);
      if (yield* writeDefaultTheme({ settingsPath: paths.settingsPath, themeId: "" })) {
        yield* Console.log(`Environment theme cleared in ${paths.settingsPath}.\n`);
      }
    }),
  ),
);

const themeShowCommand = Command.make("show", { baseDir: baseDirFlag }).pipe(
  Command.withDescription("Show this environment's theme and the ones it publishes."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const paths = yield* resolveThemePaths(flags.baseDir);
      const { settings } = yield* readSettingsObject(paths.settingsPath);
      const defaultTheme =
        typeof settings.defaultTheme === "string" && settings.defaultTheme.length > 0
          ? settings.defaultTheme
          : null;

      const published = (yield* readPublishedThemes(paths.themesDir))
        .map((theme) => theme.id)
        .toSorted();

      yield* Console.log(
        defaultTheme === null
          ? "Environment theme: not set.\n"
          : `Environment theme: "${defaultTheme}".\n`,
      );
      yield* Console.log(
        published.length === 0
          ? `Published themes: none (publish into ${paths.themesDir}).\n`
          : `Published themes: ${published.join(", ")}.\n`,
      );
    }),
  ),
);

export const themeCommand = Command.make("theme").pipe(
  Command.withDescription("Show or set this environment's theme."),
  Command.withSubcommands([themeSetCommand, themeClearCommand, themeShowCommand]),
);
