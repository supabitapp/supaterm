import { safeDecodeURIComponent } from "@supaterm/shared/markdownLinks";
import * as Cache from "effect/Cache";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import { isNetworkPath } from "@supaterm/shared/path";

import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as SupatermProjectFileLoader from "./SupatermProjectFileLoader.ts";

const FAVICON_CACHE_CAPACITY = 512;
const ICON_SOURCE_SCAN_BYTES = 128 * 1024;
const FAVICON_POSITIVE_CACHE_TTL = Duration.minutes(10);
const FAVICON_NEGATIVE_CACHE_TTL = Duration.minutes(1);

function faviconCacheKey(cwd: string, faviconPath?: string): string {
  return `${faviconPath ?? ""}\0${cwd}`;
}

function parseFaviconCacheKey(key: string): {
  readonly cwd: string;
  readonly faviconPath?: string;
} {
  const separatorIndex = key.indexOf("\0");
  if (separatorIndex === -1) {
    return { cwd: key };
  }
  const faviconPath = key.slice(0, separatorIndex);
  const cwd = key.slice(separatorIndex + 1);
  return faviconPath.length === 0 ? { cwd } : { cwd, faviconPath };
}

const FAVICON_CANDIDATES = [
  "favicon.svg",
  "favicon.ico",
  "favicon.png",
  "public/favicon.svg",
  "public/favicon.ico",
  "public/favicon.png",
  "app/favicon.ico",
  "app/favicon.png",
  "app/icon.svg",
  "app/icon.png",
  "app/icon.ico",
  "src/favicon.ico",
  "src/favicon.svg",
  "src/app/favicon.ico",
  "src/app/icon.svg",
  "src/app/icon.png",
  "assets/icon.svg",
  "assets/icon.png",
  "assets/logo.svg",
  "assets/logo.png",
  ".idea/icon.svg",
  "Resources/AppIcon.icns",
  "AppIcon.icns",
] as const;

// Flutter's default favicon ranks below icons a project declares in its source.
const FALLBACK_FAVICON_CANDIDATES = ["web/favicon.png"] as const;

const ICON_SOURCE_FILES = [
  "index.html",
  "public/index.html",
  "app/routes/__root.tsx",
  "src/routes/__root.tsx",
  "app/root.tsx",
  "src/root.tsx",
  "src/index.html",
] as const;

const WORKSPACE_PACKAGE_PARENTS = ["apps", "packages"] as const;
// Every package multiplies the probes, so a huge monorepo is capped instead of stat'ing thousands of paths.
const MAX_PACKAGES_PER_PARENT = 64;

const HTML_LINK_RE = /<link\b[^<>]*>/gi;
// `rel` is an unordered, whitespace-separated token list; any `icon` token marks an icon link.
const ICON_REL_VALUE = String.raw`(?:"(?:[^"]*[\t\n\f\r ])?icon(?=[\t\n\f\r "])|'(?:[^']*[\t\n\f\r ])?icon(?=[\t\n\f\r ']))`;
// HTML attribute syntax: a name, then an optional double-quoted, single-quoted, or unquoted value.
const HTML_ATTRIBUTE_RE =
  /([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g;
const ICON_REL_RE = new RegExp(String.raw`\brel\s*:\s*${ICON_REL_VALUE}`, "i");
const ICON_HREF_RE = /\bhref\s*:\s*["']([^"'?#]+)/i;

export class ProjectFaviconResolutionError extends Schema.TaggedError<ProjectFaviconResolutionError>()(
  "ProjectFaviconResolutionError",
  {
    operation: Schema.Literals([
      "normalize-workspace",
      "resolve-path",
      "stat-candidate",
      "read-source",
      "list-packages",
    ]),
    workspaceRoot: Schema.String,
    relativePath: Schema.optional(Schema.String),
    absolutePath: Schema.optional(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to resolve project favicon during ${this.operation} for workspace ${this.workspaceRoot}.`;
  }
}

const isWorkspaceRootNotExistsError = Schema.is(WorkspacePaths.WorkspaceRootNotExistsError);

export const isMissingWorkspaceRoot = (error: ProjectFaviconResolutionError): boolean =>
  error.operation === "normalize-workspace" && isWorkspaceRootNotExistsError(error.cause);

export class ProjectFaviconResolver extends Context.Service<
  ProjectFaviconResolver,
  {
    readonly resolvePath: (
      cwd: string,
      faviconPath?: string,
    ) => Effect.Effect<string | null, ProjectFaviconResolutionError>;
    /** Forgets cached lookups for a workspace whose files changed, such as a finished clone. */
    readonly invalidate: (cwd: string) => Effect.Effect<void>;
  }
>()("supaterm/project/ProjectFaviconResolver") {}

function* extractIconHrefs(source: string): Generator<string> {
  for (const [tag] of source.matchAll(HTML_LINK_RE)) {
    const attributes = new Map<string, { value: string; quoted: boolean }>();
    for (const [, name, doubleQuoted, singleQuoted, unquoted] of tag
      .slice("<link".length)
      .matchAll(HTML_ATTRIBUTE_RE)) {
      const key = name!.toLowerCase();
      if (attributes.has(key)) continue;
      const quotedValue = doubleQuoted ?? singleQuoted;
      attributes.set(key, {
        value: quotedValue ?? unquoted ?? "",
        quoted: quotedValue !== undefined,
      });
    }
    const rel = attributes
      .get("rel")
      ?.value.toLowerCase()
      .split(/[\t\n\f\r ]+/);
    if (!rel?.includes("icon")) continue;
    const href = attributes.get("href");
    // An unquoted `{...}` is a JSX expression, not a path.
    if (!href || (!href.quoted && href.value.startsWith("{"))) continue;
    const path = href.value.split(/[?#]/, 1)[0];
    if (path) yield path;
  }
  for (const run of source.split("}")) {
    if (!ICON_REL_RE.test(run)) continue;
    const hrefMatch = run.match(ICON_HREF_RE);
    if (hrefMatch?.[1]) yield hrefMatch[1];
  }
}

// ENOTDIR, EISDIR, and ELOOP surface as BadResource. A candidate below a regular file,
// such as `app/favicon.ico` beside a binary named `app`, is as absent as a missing one.
const optionWhenMissing = <A, R>(
  effect: Effect.Effect<A, PlatformError.PlatformError, R>,
): Effect.Effect<Option.Option<A>, PlatformError.PlatformError, R> =>
  effect.pipe(
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" || error.reason._tag === "BadResource"
          ? Effect.succeed(Option.none<A>())
          : Effect.fail(error),
    }),
  );

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
  const projectFileLoader = yield* SupatermProjectFileLoader.SupatermProjectFileLoader;

  const resolveIconHref = (baseDir: string, href: string): ReadonlyArray<string> => {
    // `data:`, `https:` and `//host` icons name no project file, and a long data URL fails `stat`.
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href.trim())) return [];
    // Browsers strip surrounding whitespace from URL attributes; file paths keep theirs.
    const clean = safeDecodeURIComponent(href.trim().replace(/^\//, ""));
    // A decoded NUL fails `stat` instead of missing.
    if (clean.includes("\0")) return [];
    return [path.join(baseDir, "public", clean), path.join(baseDir, clean)];
  };

  const findExistingFile = Effect.fn("ProjectFaviconResolver.findExistingFile")(function* (
    projectCwd: string,
    relativeCandidates: ReadonlyArray<string>,
    candidateScope: "workspace" | "filesystem",
  ): Effect.fn.Return<string | null, ProjectFaviconResolutionError> {
    for (const candidatePath of relativeCandidates) {
      // A favicon path can come from an agent, and statting a network path makes
      // Windows sign in to its host with the user's NTLM credentials. Windows
      // reads a `\\?\` path as written, `..` included, so the lookup gets the
      // resolved path this check approved.
      const isNetwork = isNetworkPath(candidatePath);
      const relativePath = isNetwork ? path.resolve(candidatePath) : candidatePath;
      if (isNetwork && !isWithinRoot(path, relativePath, path.resolve(projectCwd))) {
        continue;
      }
      const candidate = yield* (
        candidateScope === "filesystem" && path.isAbsolute(relativePath)
          ? Effect.succeed({ absolutePath: relativePath, relativePath })
          : workspacePaths.resolveRelativePathWithinRoot({
              workspaceRoot: projectCwd,
              relativePath,
            })
      ).pipe(
        Effect.asSome,
        Effect.catchTags({
          WorkspacePathOutsideRootError: () =>
            Effect.succeed(
              Option.none<{ readonly absolutePath: string; readonly relativePath: string }>(),
            ),
        }),
      );
      if (Option.isNone(candidate)) {
        continue;
      }
      const stats = yield* optionWhenMissing(fileSystem.stat(candidate.value.absolutePath)).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectFaviconResolutionError({
              operation: "stat-candidate",
              workspaceRoot: projectCwd,
              relativePath,
              absolutePath: candidate.value.absolutePath,
              cause,
            }),
        ),
      );
      if (Option.isSome(stats) && stats.value.type === "File") {
        return candidate.value.absolutePath;
      }
    }
    return null;
  });

  const findIconFromSource = Effect.fn("ProjectFaviconResolver.findIconFromSource")(function* (
    projectCwd: string,
    baseDir: string,
    relativeSourceFile: string,
  ): Effect.fn.Return<string | null, ProjectFaviconResolutionError> {
    const sourceFile = path.join(baseDir, relativeSourceFile);
    const sourcePath = yield* workspacePaths
      .resolveRelativePathWithinRoot({
        workspaceRoot: projectCwd,
        relativePath: sourceFile,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ProjectFaviconResolutionError({
              operation: "resolve-path",
              workspaceRoot: projectCwd,
              relativePath: sourceFile,
              cause,
            }),
        ),
      );
    const stats = yield* optionWhenMissing(fileSystem.stat(sourcePath.absolutePath)).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectFaviconResolutionError({
            operation: "stat-candidate",
            workspaceRoot: projectCwd,
            relativePath: sourceFile,
            absolutePath: sourcePath.absolutePath,
            cause,
          }),
      ),
    );
    if (Option.isNone(stats) || stats.value.type !== "File") {
      return null;
    }
    const source = yield* optionWhenMissing(
      fileSystem.open(sourcePath.absolutePath, { flag: "r" }).pipe(
        Effect.flatMap((file) => file.readAlloc(ICON_SOURCE_SCAN_BYTES)),
        Effect.scoped,
      ),
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectFaviconResolutionError({
            operation: "read-source",
            workspaceRoot: projectCwd,
            relativePath: sourceFile,
            absolutePath: sourcePath.absolutePath,
            cause,
          }),
      ),
    );
    if (Option.isNone(source) || Option.isNone(source.value)) {
      return null;
    }
    const hrefs = Array.from(extractIconHrefs(new TextDecoder().decode(source.value.value)));
    return yield* findExistingFile(
      projectCwd,
      hrefs.flatMap((href) => resolveIconHref(baseDir, href)),
      "workspace",
    );
  });

  // Probes start at once so a miss costs one round of filesystem latency, not one per probe.
  // Joining in list order returns a hit without waiting on lower-ranked probes (the scope
  // interrupts them) and surfaces a failure only when no earlier probe found a file.
  const firstInOrder = Effect.fn("ProjectFaviconResolver.firstInOrder")(function* <A>(
    items: ReadonlyArray<A>,
    probe: (item: A) => Effect.Effect<string | null, ProjectFaviconResolutionError>,
  ) {
    const fibers = yield* Effect.forEach(items, (item) => Effect.forkScoped(probe(item)));
    for (const fiber of fibers) {
      const found = yield* Fiber.join(fiber);
      if (found) {
        return found;
      }
    }
    return null;
  }, Effect.scoped);

  // Candidate rank outranks package order, so `apps/web/public/favicon.svg` wins over
  // `apps/mobile/assets/icon.png` even though `mobile` sorts first.
  const findIconWithin = Effect.fn("ProjectFaviconResolver.findIconWithin")(function* (
    projectCwd: string,
    baseDirs: ReadonlyArray<string>,
  ) {
    const wellKnown = yield* firstInOrder(
      FAVICON_CANDIDATES.flatMap((candidate) =>
        baseDirs.map((baseDir) => path.join(baseDir, candidate)),
      ),
      (candidate) => findExistingFile(projectCwd, [candidate], "workspace"),
    );
    if (wellKnown) {
      return wellKnown;
    }
    return yield* firstInOrder(
      ICON_SOURCE_FILES.flatMap((sourceFile) =>
        baseDirs.map((baseDir) => ({ baseDir, sourceFile })),
      ),
      ({ baseDir, sourceFile }) => findIconFromSource(projectCwd, baseDir, sourceFile),
    );
  });

  const listPackageDirectories = Effect.fn("ProjectFaviconResolver.listPackageDirectories")(
    function* (
      projectCwd: string,
      parent: string,
    ): Effect.fn.Return<ReadonlyArray<string>, ProjectFaviconResolutionError> {
      const parentPath = path.join(projectCwd, parent);
      const names = yield* optionWhenMissing(fileSystem.readDirectory(parentPath)).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectFaviconResolutionError({
              operation: "list-packages",
              workspaceRoot: projectCwd,
              relativePath: parent,
              absolutePath: parentPath,
              cause,
            }),
        ),
      );
      return Option.getOrElse(names, () => [])
        .filter((name) => !name.startsWith("."))
        .toSorted()
        .slice(0, MAX_PACKAGES_PER_PARENT)
        .map((name) => path.join(parent, name));
    },
  );

  const resolvePathUncached = Effect.fn("ProjectFaviconResolver.resolvePathUncached")(function* (
    cwd: string,
    faviconPath?: string,
  ): Effect.fn.Return<string | null, ProjectFaviconResolutionError> {
    const projectCwd = yield* workspacePaths.normalizeWorkspaceRoot(cwd).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectFaviconResolutionError({
            operation: "normalize-workspace",
            workspaceRoot: cwd,
            cause,
          }),
      ),
    );
    if (faviconPath !== undefined) {
      const existing = yield* findExistingFile(projectCwd, [faviconPath], "filesystem");
      if (existing) {
        return existing;
      }
    }

    const projectFile = yield* projectFileLoader.load(projectCwd);
    if (Option.isSome(projectFile) && projectFile.value.iconPath !== undefined) {
      const existing = yield* findExistingFile(
        projectCwd,
        [projectFile.value.iconPath],
        "workspace",
      );
      if (existing) {
        return existing;
      }
    }

    const rootIcon = yield* findIconWithin(projectCwd, [""]);
    if (rootIcon) {
      return rootIcon;
    }

    for (const parent of WORKSPACE_PACKAGE_PARENTS) {
      const packages = yield* listPackageDirectories(projectCwd, parent);
      const packageIcon = yield* findIconWithin(projectCwd, packages);
      if (packageIcon) {
        return packageIcon;
      }
    }

    return yield* findExistingFile(projectCwd, FALLBACK_FAVICON_CANDIDATES, "workspace");
  });

  const faviconCache = yield* Cache.makeWith<string, string | null, ProjectFaviconResolutionError>(
    (key) => {
      const { cwd, faviconPath } = parseFaviconCacheKey(key);
      return resolvePathUncached(cwd, faviconPath);
    },
    {
      capacity: FAVICON_CACHE_CAPACITY,
      timeToLive: Exit.match({
        onSuccess: (value: string | null) =>
          value === null ? FAVICON_NEGATIVE_CACHE_TTL : FAVICON_POSITIVE_CACHE_TTL,
        onFailure: (cause) =>
          Option.exists(Cause.findErrorOption(cause), isMissingWorkspaceRoot)
            ? FAVICON_NEGATIVE_CACHE_TTL
            : Duration.zero,
      }),
    },
  );

  const resolvePath: ProjectFaviconResolver["Service"]["resolvePath"] = Effect.fn(
    "ProjectFaviconResolver.resolvePath",
  )(function* (cwd, faviconPath) {
    const key = faviconCacheKey(cwd, faviconPath);
    const cached = yield* Cache.get(faviconCache, key);
    if (cached === null) {
      return null;
    }

    const stats = yield* optionWhenMissing(fileSystem.stat(cached)).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectFaviconResolutionError({
            operation: "stat-candidate",
            workspaceRoot: cwd,
            absolutePath: cached,
            cause,
          }),
      ),
    );
    if (Option.isSome(stats) && stats.value.type === "File") {
      return cached;
    }

    yield* Cache.invalidate(faviconCache, key);
    return yield* Cache.get(faviconCache, key);
  });

  const invalidate: ProjectFaviconResolver["Service"]["invalidate"] = (cwd) =>
    Cache.keys(faviconCache).pipe(
      Effect.flatMap((keys) =>
        Effect.forEach(
          Array.from(keys).filter((key) => parseFaviconCacheKey(key).cwd === cwd),
          (key) => Cache.invalidate(faviconCache, key),
          { discard: true },
        ),
      ),
    );

  return ProjectFaviconResolver.of({ resolvePath, invalidate });
});

export const layer = Layer.effect(ProjectFaviconResolver, make);
