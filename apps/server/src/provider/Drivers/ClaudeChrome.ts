import { directoryCandidateNames } from "@supaterm/shared/directoryEntries";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

const CLAUDE_IN_CHROME_EXTENSION_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn";

const browserDataRoots = (
  platform: NodeJS.Platform,
  home: string,
  environment: NodeJS.ProcessEnv,
  path: Path.Path,
): ReadonlyArray<string> => {
  if (platform === "darwin") {
    const support = path.join(home, "Library", "Application Support");
    return [
      "Google/Chrome",
      "Google/Chrome Beta",
      "Google/Chrome Canary",
      "Chromium",
      "Microsoft Edge",
      "BraveSoftware/Brave-Browser",
      "Arc/User Data",
      "Vivaldi",
      "com.operasoftware.Opera",
    ].map((folder) => path.join(support, folder));
  }
  if (platform === "win32") {
    const local = environment.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    const roaming = environment.APPDATA ?? path.join(home, "AppData", "Roaming");
    return [
      ...[
        "Google/Chrome/User Data",
        "Google/Chrome Beta/User Data",
        "Google/Chrome SxS/User Data",
        "Chromium/User Data",
        "Microsoft/Edge/User Data",
        "BraveSoftware/Brave-Browser/User Data",
        "Vivaldi/User Data",
      ].map((folder) => path.join(local, folder)),
      path.join(roaming, "Opera Software", "Opera Stable"),
    ];
  }
  if (platform === "linux") {
    const xdgConfig = environment.XDG_CONFIG_HOME;
    const config =
      xdgConfig !== undefined && path.isAbsolute(xdgConfig)
        ? xdgConfig
        : path.join(home, ".config");
    return [
      "google-chrome",
      "google-chrome-beta",
      "google-chrome-unstable",
      "chromium",
      "microsoft-edge",
      "BraveSoftware/Brave-Browser",
      "vivaldi",
      "opera",
    ].map((folder) => path.join(config, folder));
  }
  return [];
};

const isProfileFolder = (name: string) => name === "Default" || /^Profile \d+$/.test(name);

// A macOS privacy prompt can stall a native read even after the turn stops waiting.
// Keep its permit until the OS responds so repeated starts can pin at most one libuv worker.
const chromeReads = Semaphore.makeUnsafe(1);
const probeRead = <A, E>(read: Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(
    Effect.forkDetach(chromeReads.withPermit(Effect.uninterruptible(read))),
    Fiber.join,
    // Cancel queued reads without waiting for a native read that already started.
    (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
  );

export const hasClaudeInChromeExtension = Effect.fn("hasClaudeInChromeExtension")(function* (host: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const roots = browserDataRoots(host.platform, host.home, host.environment, path);
  for (const root of roots) {
    const entries = yield* probeRead(fileSystem.readDirectoryEntries(root)).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (!entries) continue;
    // Opera keeps its one profile in the data folder itself.
    const profiles = directoryCandidateNames(entries).filter(isProfileFolder);
    for (const profile of ["", ...profiles]) {
      const extension = path.join(root, profile, "Extensions", CLAUDE_IN_CHROME_EXTENSION_ID);
      const installed = yield* probeRead(fileSystem.stat(extension)).pipe(
        Effect.map((entry) => entry.type === "Directory"),
        Effect.orElseSucceed(() => false),
      );
      if (installed) return true;
    }
  }
  return false;
});

const decodeChromeDefault = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ claudeInChromeDefaultEnabled: Schema.optional(Schema.Boolean) }),
  ),
);

export const readClaudeInChromeDefaultEnabled = Effect.fn("readClaudeInChromeDefaultEnabled")(
  function* (accountConfigPath: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* probeRead(fileSystem.readFileString(accountConfigPath)).pipe(
      Effect.flatMap(decodeChromeDefault),
      Effect.map(({ claudeInChromeDefaultEnabled }) => claudeInChromeDefaultEnabled),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
      Effect.orElseSucceed(() => false),
    );
  },
);
