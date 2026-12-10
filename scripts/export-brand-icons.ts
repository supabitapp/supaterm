#!/usr/bin/env node

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BOLT_CELLS,
  LAUNCH_ICON_THINKING,
  sparkPhase,
  sparkRate,
  thinkingLevel,
} from "@supaterm/shared/boltFace";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { generateAndroidIcons } from "./lib/android-icons.ts";
import { BRAND_ASSET_PATHS, ICON_DOCUMENT } from "./lib/brand-assets.ts";
import { generateBrandIconDerivatives } from "./lib/brand-icon-derivatives.ts";
import { encodePngIco, readPngDimensions, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";
import { bakeIconAppearance } from "./lib/icon-appearance.ts";
import { generateIconProjects, ICON_LAYERS } from "./lib/icon-projects.ts";
import {
  MAC_ICON_NAME,
  XCODE_REQUIREMENT,
  isSupportedXcodeVersion,
  macIconCompilerArguments,
} from "./lib/mac-icon-assets.ts";
import {
  ICON_INPUTS_STAMP,
  iconInputsDigest,
  renderStudioIcons,
  type LaunchIconArt,
} from "./lib/studio-icon-render.ts";

const DESIGN_GENERATION = 26;
const ICON_COMPOSER_EXECUTABLE_PARTS = [
  "Contents",
  "Applications",
  "Icon Composer.app",
  "Contents",
  "Executables",
  "ictool",
] as const;
const STANDALONE_ICON_COMPOSER_EXECUTABLE_PARTS = [
  "Icon Composer.app",
  "Contents",
  "Executables",
  "ictool",
] as const;
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const IconComposerVersion = Schema.Struct({
  "bundle-version": Schema.NonEmptyString,
  "short-bundle-version": Schema.NonEmptyString,
});
const decodeIconComposerVersion = Schema.decodeUnknownEffect(
  Schema.fromJsonString(IconComposerVersion),
);

type IconPlatform = "iOS";

interface VariantOutputs {
  readonly ios: string;
  readonly macos: string;
  readonly macosDark: string;
  readonly universal: string;
  readonly appleTouch: string;
  readonly webIcon192: string;
  readonly webIcon512: string;
  readonly favicon16: string;
  readonly favicon32: string;
  readonly faviconIco: string;
  readonly windowsIco: string;
}

interface IconVariant {
  readonly label: string;
  readonly source: string;
  readonly outputs: VariantOutputs;
}

interface IconComposerTool {
  readonly path: string;
  readonly version: string;
  readonly bundleVersion: string;
  readonly supportsDesignGeneration: boolean;
}

interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export class IconExportFileSystemError extends Schema.TaggedError<IconExportFileSystemError>()(
  "IconExportFileSystemError",
  {
    operation: Schema.Literals([
      "resolve-repository-root",
      "check-path",
      "read-directory",
      "read-file",
      "make-directory",
      "make-temp-directory",
      "make-temp-file",
      "write-file",
      "rename-file",
    ]),
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Icon export file-system operation '${this.operation}' failed for ${this.path}.`;
  }
}

export class IconExportProcessError extends Schema.TaggedError<IconExportProcessError>()(
  "IconExportProcessError",
  {
    operation: Schema.Literals(["spawn", "collect-stdout", "collect-stderr", "wait-for-exit"]),
    command: Schema.String,
    argumentCount: NonNegativeInt,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Icon export process operation '${this.operation}' failed for ${this.command}.`;
  }
}

export class IconExportCommandFailedError extends Schema.TaggedError<IconExportCommandFailedError>()(
  "IconExportCommandFailedError",
  {
    command: Schema.String,
    argumentCount: NonNegativeInt,
    exitCode: Schema.Int,
    sourcePath: Schema.String,
    size: Schema.Int,
    stdout: Schema.optional(Schema.String),
    stderr: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return `${this.command} failed to export ${this.sourcePath} at ${this.size}x${this.size}.`;
  }
}

export class IconExportToolResolutionError extends Schema.TaggedError<IconExportToolResolutionError>()(
  "IconExportToolResolutionError",
  {
    reason: Schema.Literals(["configured-invalid", "configured-outdated", "not-found"]),
    designGeneration: Schema.Int,
    toolPath: Schema.optional(Schema.String),
    version: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "configured-invalid":
        return `ICON_COMPOSER_TOOL does not point to Icon Composer's export-capable ictool: ${this.toolPath}`;
      case "configured-outdated":
        return `ICON_COMPOSER_TOOL points to Icon Composer ${this.version}, but version 2 or newer is required for design generation ${this.designGeneration}.`;
      case "not-found":
        return `Could not find an Icon Composer 2.x exporter compatible with design generation ${this.designGeneration}. Install a compatible Icon Composer/Xcode or set ICON_COMPOSER_TOOL to Icon Composer.app/Contents/Executables/ictool.`;
    }
  }
}

export class IconExportSourceMissingError extends Schema.TaggedError<IconExportSourceMissingError>()(
  "IconExportSourceMissingError",
  {
    sourcePath: Schema.String,
  },
) {
  override get message(): string {
    return `Missing Icon Composer source project: ${this.sourcePath}`;
  }
}

class IconExportXcodeError extends Schema.TaggedError<IconExportXcodeError>()(
  "IconExportXcodeError",
  {
    details: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `${XCODE_REQUIREMENT} is required to export layered icons. Select full Xcode with DEVELOPER_DIR or xcode-select.${this.details ? `\n${this.details}` : ""}`;
  }
}

export class IconExportRenditionError extends Schema.TaggedError<IconExportRenditionError>()(
  "IconExportRenditionError",
  {
    sourcePath: Schema.String,
    outputPath: Schema.String,
    expectedSize: Schema.Int,
    actualWidth: Schema.optional(Schema.Int),
    actualHeight: Schema.optional(Schema.Int),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const actual =
      this.actualWidth === undefined || this.actualHeight === undefined
        ? "an invalid PNG"
        : `${this.actualWidth}x${this.actualHeight}`;
    return `Icon Composer produced ${actual}; expected ${this.expectedSize}x${this.expectedSize} for ${this.sourcePath}.`;
  }
}

export class IconExportEncodingError extends Schema.TaggedError<IconExportEncodingError>()(
  "IconExportEncodingError",
  {
    variant: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to encode ICO renditions for the ${this.variant} icon.`;
  }
}

export class IconExportAssetsStaleError extends Schema.TaggedError<IconExportAssetsStaleError>()(
  "IconExportAssetsStaleError",
  {
    paths: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `Generated icon assets are stale:\n${this.paths.map((path) => `- ${path}`).join("\n")}`;
  }
}

const ICON_VARIANTS = [
  {
    label: "development",
    source: BRAND_ASSET_PATHS.developmentIconComposerProject,
    outputs: {
      ios: BRAND_ASSET_PATHS.developmentIosIconPng,
      macos: BRAND_ASSET_PATHS.developmentDesktopIconPng,
      macosDark: BRAND_ASSET_PATHS.developmentDesktopDarkIconPng,
      universal: BRAND_ASSET_PATHS.developmentUniversalIconPng,
      appleTouch: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
      webIcon192: BRAND_ASSET_PATHS.developmentWebIcon192Png,
      webIcon512: BRAND_ASSET_PATHS.developmentWebIcon512Png,
      favicon16: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
      favicon32: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
      faviconIco: BRAND_ASSET_PATHS.developmentWebFaviconIco,
      windowsIco: BRAND_ASSET_PATHS.developmentWindowsIconIco,
    },
  },
  {
    label: "nightly",
    source: BRAND_ASSET_PATHS.nightlyIconComposerProject,
    outputs: {
      ios: BRAND_ASSET_PATHS.nightlyIosIconPng,
      macos: BRAND_ASSET_PATHS.nightlyMacIconPng,
      macosDark: BRAND_ASSET_PATHS.nightlyMacDarkIconPng,
      universal: BRAND_ASSET_PATHS.nightlyLinuxIconPng,
      appleTouch: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
      webIcon192: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
      webIcon512: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
      favicon16: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
      favicon32: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
      faviconIco: BRAND_ASSET_PATHS.nightlyWebFaviconIco,
      windowsIco: BRAND_ASSET_PATHS.nightlyWindowsIconIco,
    },
  },
  {
    label: "production",
    source: BRAND_ASSET_PATHS.productionIconComposerProject,
    outputs: {
      ios: BRAND_ASSET_PATHS.productionIosIconPng,
      macos: BRAND_ASSET_PATHS.productionMacIconPng,
      macosDark: BRAND_ASSET_PATHS.productionMacDarkIconPng,
      universal: BRAND_ASSET_PATHS.productionLinuxIconPng,
      appleTouch: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
      webIcon192: BRAND_ASSET_PATHS.productionWebIcon192Png,
      webIcon512: BRAND_ASSET_PATHS.productionWebIcon512Png,
      favicon16: BRAND_ASSET_PATHS.productionWebFavicon16Png,
      favicon32: BRAND_ASSET_PATHS.productionWebFavicon32Png,
      faviconIco: BRAND_ASSET_PATHS.productionWebFaviconIco,
      windowsIco: BRAND_ASSET_PATHS.productionWindowsIconIco,
    },
  },
] as const satisfies ReadonlyArray<IconVariant>;

const RepositoryRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("..", import.meta.url))),
  Effect.mapError(
    (cause) =>
      new IconExportFileSystemError({
        operation: "resolve-repository-root",
        path: new URL("..", import.meta.url).pathname,
        cause,
      }),
  ),
);

const collectStreamAsString = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const runCommand = Effect.fn("iconExport.runCommand")(function* (
  command: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(ChildProcess.make(command, args)).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportProcessError({
          operation: "spawn",
          command,
          argumentCount: args.length,
          cause,
        }),
    ),
  );
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      collectStreamAsString(child.stdout).pipe(
        Effect.mapError(
          (cause) =>
            new IconExportProcessError({
              operation: "collect-stdout",
              command,
              argumentCount: args.length,
              cause,
            }),
        ),
      ),
      collectStreamAsString(child.stderr).pipe(
        Effect.mapError(
          (cause) =>
            new IconExportProcessError({
              operation: "collect-stderr",
              command,
              argumentCount: args.length,
              cause,
            }),
        ),
      ),
      child.exitCode.pipe(
        Effect.map(Number),
        Effect.mapError(
          (cause) =>
            new IconExportProcessError({
              operation: "wait-for-exit",
              command,
              argumentCount: args.length,
              cause,
            }),
        ),
      ),
    ],
    { concurrency: "unbounded" },
  );

  return { stdout, stderr, exitCode } satisfies CommandResult;
});

const iconComposerToolFromDeveloperDirectory = (developerDirectory: string, path: Path.Path) =>
  path.resolve(developerDirectory, "..", ...ICON_COMPOSER_EXECUTABLE_PARTS.slice(1));

const readSelectedDeveloperDirectory = Effect.fn("iconExport.readSelectedDeveloperDirectory")(
  function* () {
    const result = yield* runCommand("xcode-select", ["-p"]).pipe(Effect.option);
    return Option.flatMap(result, (output) => {
      const developerDirectory = output.stdout.trim();
      return output.exitCode === 0 && developerDirectory.length > 0
        ? Option.some(developerDirectory)
        : Option.none();
    });
  },
);

const findXcodeAppCandidates = Effect.fn("iconExport.findXcodeAppCandidates")(function* (
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectory(directory).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "read-directory",
          path: directory,
          cause,
        }),
    ),
    Effect.orElseSucceed(() => []),
  );
  return entries
    .filter((entry) => /^Xcode.*\.app$/.test(entry))
    .map((entry) => path.join(directory, entry, ...ICON_COMPOSER_EXECUTABLE_PARTS));
});

const probeIconComposerTool = Effect.fn("iconExport.probeIconComposerTool")(function* (
  candidate: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(candidate).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "check-path",
          path: candidate,
          cause,
        }),
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!exists) return Option.none<IconComposerTool>();

  const result = yield* runCommand(candidate, ["--version"]).pipe(Effect.option);
  if (Option.isNone(result) || result.value.exitCode !== 0) {
    return Option.none<IconComposerTool>();
  }

  const version = yield* decodeIconComposerVersion(result.value.stdout).pipe(Effect.option);
  if (Option.isNone(version)) return Option.none<IconComposerTool>();

  const bundleVersion = version.value["bundle-version"];
  const shortVersion = version.value["short-bundle-version"];
  return Option.some({
    path: candidate,
    version: `${shortVersion} (${bundleVersion})`,
    bundleVersion,
    supportsDesignGeneration: Number.parseInt(shortVersion, 10) >= 2,
  });
});

const resolveIconComposerTool = Effect.fn("iconExport.resolveIconComposerTool")(function* () {
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const configuredTool = environment.ICON_COMPOSER_TOOL?.trim();
  if (configuredTool) {
    const tool = yield* probeIconComposerTool(configuredTool);
    if (Option.isNone(tool)) {
      return yield* new IconExportToolResolutionError({
        reason: "configured-invalid",
        designGeneration: DESIGN_GENERATION,
        toolPath: configuredTool,
      });
    }
    if (!tool.value.supportsDesignGeneration) {
      return yield* new IconExportToolResolutionError({
        reason: "configured-outdated",
        designGeneration: DESIGN_GENERATION,
        toolPath: configuredTool,
        version: tool.value.version,
      });
    }
    return tool.value;
  }

  const selectedDeveloperDirectory = yield* readSelectedDeveloperDirectory();
  const configuredDeveloperDirectory = environment.DEVELOPER_DIR?.trim();
  const homeDirectory = environment.HOME?.trim();
  const searchDirectories = [
    "/Applications",
    ...(homeDirectory ? [path.join(homeDirectory, "Downloads")] : []),
  ];
  const xcodeCandidates = yield* Effect.forEach(searchDirectories, findXcodeAppCandidates, {
    concurrency: "unbounded",
  });
  const candidates = new Set<string>([
    ...(configuredDeveloperDirectory
      ? [iconComposerToolFromDeveloperDirectory(configuredDeveloperDirectory, path)]
      : []),
    ...Option.match(selectedDeveloperDirectory, {
      onNone: () => [],
      onSome: (developerDirectory) => [
        iconComposerToolFromDeveloperDirectory(developerDirectory, path),
      ],
    }),
    path.join("/Applications", ...STANDALONE_ICON_COMPOSER_EXECUTABLE_PARTS),
    ...(homeDirectory
      ? [path.join(homeDirectory, "Applications", ...STANDALONE_ICON_COMPOSER_EXECUTABLE_PARTS)]
      : []),
    ...xcodeCandidates.flat(),
  ]);
  const probed = yield* Effect.forEach([...candidates], probeIconComposerTool, {
    concurrency: "unbounded",
  });
  const compatibleTools = probed
    .filter(Option.isSome)
    .map((tool) => tool.value)
    .filter((tool) => tool.supportsDesignGeneration)
    .sort((left, right) =>
      right.bundleVersion.localeCompare(left.bundleVersion, undefined, { numeric: true }),
    );
  const newestTool = compatibleTools[0];
  if (newestTool) return newestTool;

  return yield* new IconExportToolResolutionError({
    reason: "not-found",
    designGeneration: DESIGN_GENERATION,
  });
});

const renderIcon = Effect.fn("iconExport.renderIcon")(function* (
  toolPath: string,
  sourcePath: string,
  outputPath: string,
  platform: IconPlatform,
  size: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const args = [
    sourcePath,
    "--export-image",
    "--output-file",
    outputPath,
    "--platform",
    platform,
    "--rendition",
    "Default",
    "--width",
    String(size),
    "--height",
    String(size),
    "--scale",
    "1",
    "--design-generation",
    String(DESIGN_GENERATION),
  ];
  const result = yield* runCommand(toolPath, args);
  if (result.exitCode !== 0) {
    return yield* new IconExportCommandFailedError({
      command: toolPath,
      argumentCount: args.length,
      exitCode: result.exitCode,
      sourcePath,
      size,
      ...(result.stdout.trim() ? { stdout: result.stdout.trim() } : {}),
      ...(result.stderr.trim() ? { stderr: result.stderr.trim() } : {}),
    });
  }

  const contents = yield* fs.readFile(outputPath).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "read-file",
          path: outputPath,
          cause,
        }),
    ),
  );
  const buffer = Buffer.from(contents);
  const dimensions = yield* Effect.try({
    try: () => readPngDimensions(buffer),
    catch: (cause) =>
      new IconExportRenditionError({
        sourcePath,
        outputPath,
        expectedSize: size,
        cause,
      }),
  });
  if (dimensions.width !== size || dimensions.height !== size) {
    return yield* new IconExportRenditionError({
      sourcePath,
      outputPath,
      expectedSize: size,
      actualWidth: dimensions.width,
      actualHeight: dimensions.height,
    });
  }
  return buffer;
});

const renderMacIcon = Effect.fn("iconExport.renderMacIcon")(function* (
  sourcePath: string,
  outputDirectory: string,
  iconsetImage: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(outputDirectory, { recursive: true });
  const iconset = path.join(outputDirectory, `${MAC_ICON_NAME}.iconset`);
  const commands = [
    { command: "xcrun", args: macIconCompilerArguments(sourcePath, outputDirectory) },
    {
      command: "iconutil",
      args: ["-c", "iconset", path.join(outputDirectory, `${MAC_ICON_NAME}.icns`), "-o", iconset],
    },
  ];
  for (const { command, args } of commands) {
    const result = yield* runCommand(command, args);
    if (result.exitCode !== 0) {
      return yield* new IconExportCommandFailedError({
        command,
        argumentCount: args.length,
        exitCode: result.exitCode,
        sourcePath,
        size: 1024,
        stdout: result.stdout,
        stderr: result.stderr,
      });
    }
  }
  return Buffer.from(yield* fs.readFile(path.join(iconset, iconsetImage)));
});

// The Dock's launch animation lights the bolt LED by LED between the icon and the same icon with
// its screen switched off, in whichever appearance the Dock is drawing.
const renderDockMacIcon = Effect.fn("iconExport.renderDockMacIcon")(function* (
  sourcePath: string,
  outputDirectory: string,
  look: { readonly screen?: Buffer; readonly dark: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // actool names the compiled icon after the project, so the copy keeps the original name.
  const projectPath = path.join(outputDirectory, "project", `${MAC_ICON_NAME}.icon`);
  yield* fs.makeDirectory(path.dirname(projectPath), { recursive: true });
  yield* fs.copy(sourcePath, projectPath);
  if (look.screen) {
    yield* fs.writeFile(path.join(projectPath, "Assets", ICON_LAYERS.screen), look.screen);
  }
  if (look.dark) {
    const documentPath = path.join(projectPath, "icon.json");
    const document = yield* fs.readFileString(documentPath);
    yield* fs.writeFileString(documentPath, bakeIconAppearance(document, "dark"));
  }
  // The animation blends each pair pixel for pixel, so both halves need the same rendition: light
  // pairs with the brand's 1024px icon, dark with the 512px dark icon rendered here.
  const rendition = look.dark ? "icon_256x256@2x.png" : "icon_512x512@2x.png";
  return yield* renderMacIcon(projectPath, outputDirectory, rendition);
});

const LAUNCH_ICON_LEDS_MODULE = "apps/desktop/src/app/LaunchIconLeds.generated.ts";
const MOBILE_LAUNCH_BOLT_MODULE =
  "apps/mobile/modules/supaterm-native-controls/ios/SupatermLaunchBoltArt.generated.swift";
// actool draws an icon's canvas as an 824px body centred in the 1024px macOS tile.
const MAC_ICON_BODY = 824 / 1024;
const SPARK_SAMPLES = 40;

/** The desktop app's map from the bolt's LEDs to the macOS icon tile, as a module. */
const launchIconLedsModule = (leds: LaunchIconArt["leds"]) => {
  const toTile = (fraction: number) => (1 - MAC_ICON_BODY) / 2 + fraction * MAC_ICON_BODY;
  return Buffer.from(
    [
      "// Generated by scripts/export-brand-icons.ts. Do not edit.",
      "/** Where the bolt's first LED lights on the macOS icon, and the step to the next, as fractions of the tile. */",
      "export const LAUNCH_ICON_LEDS = {",
      `  x: ${toTile(leds.x)},`,
      `  y: ${toTile(leds.y)},`,
      `  pitchX: ${leds.pitchX * MAC_ICON_BODY},`,
      `  pitchY: ${leds.pitchY * MAC_ICON_BODY},`,
      "} as const;",
      "",
    ].join("\n"),
  );
};

/**
 * The iOS launch screen's thinking bolt, as Swift. The iOS icon's canvas fills its tile, and
 * Core Animation replays each LED's spark from one sampled cycle.
 */
const launchBoltSwiftModule = (leds: LaunchIconArt["leds"]) => {
  const [first] = BOLT_CELLS;
  const [column, row] = first ?? [0, 0];
  const sparkLevels = Array.from({ length: SPARK_SAMPLES + 1 }, (_, i) =>
    thinkingLevel(
      column,
      row,
      ((2 * Math.PI * i) / SPARK_SAMPLES - sparkPhase(column, row)) / sparkRate(column, row),
    ),
  );
  return Buffer.from(
    [
      "// Generated by scripts/export-brand-icons.ts. Do not edit.",
      "enum SupatermLaunchBoltArt {",
      "  /// Where the bolt's first LED lights on the iOS icon, and the step to the next, as fractions of the tile.",
      `  static let ledX = ${leds.x}`,
      `  static let ledY = ${leds.y}`,
      `  static let pitchX = ${leds.pitchX}`,
      `  static let pitchY = ${leds.pitchY}`,
      `  static let huePeriod = ${LAUNCH_ICON_THINKING.huePeriodSeconds}`,
      `  static let hueWavelengthCells = ${LAUNCH_ICON_THINKING.hueWavelengthCells}.0`,
      `  static let dimming = ${LAUNCH_ICON_THINKING.dimming}`,
      "  /// An LED's light over one spark cycle, sampled evenly from its start.",
      "  static let sparkLevels: [Double] = [",
      ...sparkLevels.map((level) => `    ${level},`),
      "  ]",
      "  /// An LED's cell, its spark cycle in seconds, and the share of that cycle it starts at.",
      "  struct Cell {",
      "    let column: Int",
      "    let row: Int",
      "    let cycle: Double",
      "    let start: Double",
      "  }",
      "  static let cells: [Cell] = [",
      ...BOLT_CELLS.map(
        ([c, r]) =>
          `    Cell(column: ${c}, row: ${r}, cycle: ${(2 * Math.PI) / sparkRate(c, r)}, start: ${sparkPhase(c, r) / (2 * Math.PI)}),`,
      ),
      "  ]",
      "}",
      "",
    ].join("\n"),
  );
};

const renderVariant = Effect.fn("iconExport.renderVariant")(function* (
  toolPath: string,
  temporaryDirectory: string,
  variant: IconVariant,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sourcePath = path.join(temporaryDirectory, variant.source);
  const sourceExists = yield* fs.exists(sourcePath).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "check-path",
          path: sourcePath,
          cause,
        }),
    ),
  );
  if (!sourceExists) {
    return yield* new IconExportSourceMissingError({ sourcePath: variant.source });
  }

  const renditionCache = new Map<string, Buffer>();
  const render = Effect.fn("iconExport.renderVariant.rendition")(function* (
    platform: IconPlatform,
    size: number,
  ) {
    const cacheKey = `${platform}-${size}`;
    const cached = renditionCache.get(cacheKey);
    if (cached) return cached;

    const outputPath = path.join(temporaryDirectory, `${variant.label}-${platform}-${size}.png`);
    const contents = yield* renderIcon(toolPath, sourcePath, outputPath, platform, size);
    renditionCache.set(cacheKey, contents);
    return contents;
  });

  const ios = yield* render("iOS", 1024);
  const icoRenditions = yield* Effect.forEach(
    WINDOWS_ICON_SIZES,
    (size) => render("iOS", size).pipe(Effect.map((contents) => ({ size, contents }))),
    { concurrency: 1 },
  );
  const ico = yield* Effect.try({
    try: () => encodePngIco(icoRenditions),
    catch: (cause) => new IconExportEncodingError({ variant: variant.label, cause }),
  });

  return new Map<string, Buffer>([
    [variant.outputs.ios, ios],
    [
      variant.outputs.macos,
      yield* renderMacIcon(
        sourcePath,
        path.join(temporaryDirectory, `${variant.label}-macos`),
        "icon_512x512@2x.png",
      ),
    ],
    [
      variant.outputs.macosDark,
      yield* renderDockMacIcon(
        sourcePath,
        path.join(temporaryDirectory, `${variant.label}-macos-dark`),
        { dark: true },
      ),
    ],
    [variant.outputs.universal, ios],
    [variant.outputs.appleTouch, yield* render("iOS", 180)],
    [variant.outputs.webIcon192, yield* render("iOS", 192)],
    [variant.outputs.webIcon512, yield* render("iOS", 512)],
    [variant.outputs.favicon16, yield* render("iOS", 16)],
    [variant.outputs.favicon32, yield* render("iOS", 32)],
    [variant.outputs.faviconIco, ico],
    [variant.outputs.windowsIco, ico],
  ]);
});

const writeAtomically = Effect.fn("iconExport.writeAtomically")(function* (
  repositoryRoot: string,
  relativePath: string,
  contents: Buffer,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const targetPath = path.join(repositoryRoot, relativePath);
  const targetDirectory = path.dirname(targetPath);
  yield* fs.makeDirectory(targetDirectory, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "make-directory",
          path: targetDirectory,
          cause,
        }),
    ),
  );
  const temporaryPath = yield* fs
    .makeTempFileScoped({
      directory: targetDirectory,
      prefix: ".supaterm-icon-export-",
      suffix: ".tmp",
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new IconExportFileSystemError({
            operation: "make-temp-file",
            path: targetDirectory,
            cause,
          }),
      ),
    );
  yield* fs.writeFile(temporaryPath, contents).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "write-file",
          path: temporaryPath,
          cause,
        }),
    ),
  );
  yield* fs.rename(temporaryPath, targetPath).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "rename-file",
          path: targetPath,
          cause,
        }),
    ),
  );
});

const isCurrent = Effect.fn("iconExport.isCurrent")(function* (
  repositoryRoot: string,
  relativePath: string,
  expected: Buffer,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const targetPath = path.join(repositoryRoot, relativePath);
  const exists = yield* fs.exists(targetPath).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "check-path",
          path: targetPath,
          cause,
        }),
    ),
  );
  if (!exists) return false;

  const actual = yield* fs.readFile(targetPath).pipe(
    Effect.mapError(
      (cause) =>
        new IconExportFileSystemError({
          operation: "read-file",
          path: targetPath,
          cause,
        }),
    ),
  );
  return Buffer.from(actual).equals(expected);
});

const exportBrandIcons = Effect.fn("exportBrandIcons")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = yield* RepositoryRoot;
  const xcode = yield* runCommand("xcodebuild", ["-version"]).pipe(
    Effect.mapError((cause) => new IconExportXcodeError({ cause })),
  );
  if (xcode.exitCode !== 0 || !isSupportedXcodeVersion(xcode.stdout)) {
    return yield* new IconExportXcodeError({
      details: [xcode.stdout, xcode.stderr].filter(Boolean).join("\n").trim(),
    });
  }
  const tool = yield* resolveIconComposerTool();
  const temporaryDirectory = yield* fs
    .makeTempDirectoryScoped({
      prefix: "supaterm-icon-export-",
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new IconExportFileSystemError({
            operation: "make-temp-directory",
            path: "system temporary directory",
            cause,
          }),
      ),
    );
  yield* Console.log(
    `Exporting icons with Icon Composer ${tool.version}, design generation ${DESIGN_GENERATION}.`,
  );

  yield* Console.log("Rendering the studio's bolt computer...");
  const renders = yield* renderStudioIcons(repositoryRoot);
  const projects = yield* generateIconProjects(repositoryRoot, renders.channels);
  const source = path.join(BRAND_ASSET_PATHS.productionIconComposerProject, ICON_DOCUMENT);
  const generated = new Map<string, Buffer>();
  for (const [relativePath, contents] of projects.files) {
    const staged = path.join(temporaryDirectory, relativePath);
    yield* fs.makeDirectory(path.dirname(staged), { recursive: true });
    yield* fs.writeFile(staged, contents);
    if (relativePath !== source) generated.set(relativePath, contents);
  }
  for (const variant of ICON_VARIANTS) {
    yield* Console.log(`Rendering ${variant.label} from ${variant.source}...`);
    const variantAssets = yield* renderVariant(tool.path, temporaryDirectory, variant);
    for (const [relativePath, contents] of variantAssets) {
      generated.set(relativePath, contents);
    }
  }

  const productionProject = path.join(
    temporaryDirectory,
    BRAND_ASSET_PATHS.productionIconComposerProject,
  );
  generated.set(
    BRAND_ASSET_PATHS.macUnlitIconPng,
    yield* renderDockMacIcon(productionProject, path.join(temporaryDirectory, "macos-unlit"), {
      screen: renders.launch.unlitScreen,
      dark: false,
    }),
  );
  generated.set(
    BRAND_ASSET_PATHS.macUnlitDarkIconPng,
    yield* renderDockMacIcon(productionProject, path.join(temporaryDirectory, "macos-unlit-dark"), {
      screen: renders.launch.unlitScreen,
      dark: true,
    }),
  );
  generated.set(LAUNCH_ICON_LEDS_MODULE, launchIconLedsModule(renders.launch.leds));
  generated.set(MOBILE_LAUNCH_BOLT_MODULE, launchBoltSwiftModule(renders.launch.leds));

  for (const [relativePath, contents] of yield* generateAndroidIcons(renders.channels)) {
    generated.set(relativePath, contents);
  }
  generated.set(ICON_INPUTS_STAMP, Buffer.from(yield* iconInputsDigest(repositoryRoot)));
  for (const [relativePath, contents] of yield* generateBrandIconDerivatives(
    repositoryRoot,
    generated,
  )) {
    generated.set(relativePath, contents);
  }

  if (checkOnly) {
    const stale = yield* Effect.filter(
      [...generated.entries()],
      ([relativePath, contents]) =>
        isCurrent(repositoryRoot, relativePath, contents).pipe(Effect.map((current) => !current)),
      { concurrency: "unbounded" },
    );
    const stalePaths = [...stale.map(([relativePath]) => relativePath), ...projects.obsolete];
    if (stalePaths.length > 0) {
      return yield* new IconExportAssetsStaleError({
        paths: stalePaths,
      });
    }
    yield* Console.log(`All ${generated.size} generated icon assets are current.`);
    return;
  }

  yield* Effect.forEach(
    generated,
    ([relativePath, contents]) => writeAtomically(repositoryRoot, relativePath, contents),
    { concurrency: 1, discard: true },
  );
  yield* Effect.forEach(
    projects.obsolete,
    (relativePath) => fs.remove(path.join(repositoryRoot, relativePath)),
    {
      concurrency: 1,
      discard: true,
    },
  );
  yield* Console.log(`Updated ${generated.size} generated icon assets.`);
});

const exportBrandIconsCommand = Command.make(
  "export-brand-icons",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withDescription("Verify generated icon assets without modifying files."),
      Flag.withDefault(false),
    ),
  },
  ({ check }) => exportBrandIcons(check).pipe(Effect.scoped),
).pipe(Command.withDescription("Render all application icons from the studio's bolt computer."));

if (import.meta.main) {
  Command.run(exportBrandIconsCommand, { version: "0.0.0" }).pipe(
    Effect.provide([NodeServices.layer, NodeCrypto.layer]),
    NodeRuntime.runMain,
  );
}
