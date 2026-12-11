import * as NodeModule from "node:module";

import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, ICON_DOCUMENT } from "./brand-assets.ts";

export const ICON_CHANNELS = ["prod", "nightly", "dev"] as const;
export type IconChannel = (typeof ICON_CHANNELS)[number];

const ICON_LAYER_SIZE = 1024;
export const SCREEN_ART_SIZE = 1536;

/**
 * The app icon's Icon Composer layers, `ICON_LAYER_SIZE` square: the unlit LED matrix with the
 * bolt's glow, and the bolt's LEDs alone, drawn as glass.
 */
const RenderedLayers = Schema.Struct({ matrix: Schema.String, bolt: Schema.String });
export type IconLayer = keyof typeof RenderedLayers.fields;
export type IconLayers = Readonly<Record<IconLayer, Buffer>>;

export interface StudioIconRender {
  readonly layers: IconLayers;
  /** The screen alone, `SCREEN_ART_SIZE` square, with the bolt centred. */
  readonly screenArt: Buffer;
}

const RenderedChannel = Schema.Struct({ layers: RenderedLayers, screenArt: Schema.String });
const decodeRendered = Schema.decodeUnknownEffect(
  Schema.Record(Schema.Literals(ICON_CHANNELS), RenderedChannel),
);

const LedLayout = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  pitchX: Schema.Number,
  pitchY: Schema.Number,
});
const decodeLaunchArt = Schema.decodeUnknownEffect(
  Schema.Struct({ layers: RenderedLayers, leds: LedLayout }),
);

/** What the desktop app's launch animation is made from, shared by every channel. */
export interface LaunchIconArt {
  /** The icon's layers with every LED off. */
  readonly layers: IconLayers;
  /** Where the bolt's first LED and the step to its neighbours fall, as fractions of a layer. */
  readonly leds: typeof LedLayout.Type;
}

export class StudioIconRenderError extends Schema.TaggedError<StudioIconRenderError>()(
  "StudioIconRenderError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to render the app icon from the studio's bolt.";
  }
}

const ICON_MODULE = "apps/marketing/src/lib/boltComputer/icon.ts";

/** Holds `iconInputsDigest` as of the last export, so a check can tell the icons are stale. */
export const ICON_INPUTS_STAMP = "assets/icon-inputs.sha256";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new StudioIconRenderError({ cause }) });

const fromDataUrl = (url: string) =>
  attempt(() =>
    sharp(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"))
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer(),
  );

const toLayers = (layers: typeof RenderedLayers.Type) =>
  Effect.all(Record.map(layers, fromDataUrl));

const toBuffers = (images: typeof RenderedChannel.Type) =>
  Effect.all({ layers: toLayers(images.layers), screenArt: fromDataUrl(images.screenArt) });

/** The studio's bolt, drawn in headless Chromium as each channel's icon artwork. */
export const renderStudioIcons = Effect.fn("renderStudioIcons")(function* (repositoryRoot: string) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  const playwrightCli = path.join(
    path.dirname(NodeModule.createRequire(import.meta.url).resolve("playwright-core/package.json")),
    "cli.js",
  );
  const installed = yield* spawner
    .exitCode(ChildProcess.make(node, [playwrightCli, "install", "chromium"]))
    .pipe(Effect.mapError((cause) => new StudioIconRenderError({ cause })));
  if (installed !== 0) {
    return yield* new StudioIconRenderError({
      cause: `playwright install chromium exited with ${installed}`,
    });
  }
  const bundle = yield* attempt(() =>
    build({
      entryPoints: [path.join(repositoryRoot, ICON_MODULE)],
      bundle: true,
      format: "iife",
      globalName: "StudioIcon",
      write: false,
    }),
  );
  const browser = yield* Effect.acquireRelease(
    attempt(() => chromium.launch()),
    (browser) => Effect.promise(() => browser.close()),
  );
  const page = yield* attempt(() => browser.newPage());
  yield* attempt(() => page.addScriptTag({ content: bundle.outputFiles[0]?.text ?? "" }));
  // A string because scripts compile without DOM types; this runs in the page.
  const rendered = yield* attempt(() =>
    page.evaluate(`StudioIcon.renderBrandIcons(${ICON_LAYER_SIZE}, ${SCREEN_ART_SIZE})`),
  ).pipe(
    Effect.flatMap(decodeRendered),
    Effect.mapError((cause) => new StudioIconRenderError({ cause })),
  );
  const launch = yield* attempt(() =>
    page.evaluate(`StudioIcon.renderLaunchIconArt(${ICON_LAYER_SIZE})`),
  ).pipe(
    Effect.flatMap(decodeLaunchArt),
    Effect.mapError((cause) => new StudioIconRenderError({ cause })),
  );
  return {
    channels: yield* Effect.all({
      prod: toBuffers(rendered.prod),
      nightly: toBuffers(rendered.nightly),
      dev: toBuffers(rendered.dev),
    }),
    launch: {
      layers: yield* toLayers(launch.layers),
      leds: launch.leds,
    } satisfies LaunchIconArt,
  };
}, Effect.scoped);

/**
 * A digest of everything the icons are rendered from: each source file the icon module bundles,
 * and the production appearance settings.
 */
export const iconInputsDigest = Effect.fn("iconInputsDigest")(function* (repositoryRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digester = yield* Digest.Digest;
  const { metafile } = yield* attempt(() =>
    build({
      absWorkingDir: repositoryRoot,
      entryPoints: [ICON_MODULE],
      bundle: true,
      write: false,
      metafile: true,
      logLevel: "silent",
    }),
  );
  const files = [
    ...Object.keys(metafile.inputs),
    path.join(BRAND_ASSET_PATHS.productionIconComposerProject, ICON_DOCUMENT),
  ].toSorted();
  const parts: Array<Uint8Array> = [];
  for (const file of files) {
    parts.push(new TextEncoder().encode(`${file}\n`));
    parts.push(yield* fs.readFile(path.join(repositoryRoot, file)));
  }
  const digest = yield* digester.digest(Digest.sha256, Buffer.concat(parts));
  return `${Buffer.from(digest).toString("hex")}\n`;
});
