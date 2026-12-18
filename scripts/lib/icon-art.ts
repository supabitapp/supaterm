import { CHANNELS, type Channel } from "@supaterm/brand/channels";
import {
  ICON_LAYERS,
  iconLayerSvgs,
  SPLASH_BACKGROUND,
  type IconLayer,
} from "@supaterm/brand/icon";
import { ICON, inChannel } from "@supaterm/brand/palette";
import { boltGlyphSvg } from "@supaterm/brand/svg";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { build } from "esbuild";
import sharp from "sharp";

import { BRAND_ASSET_PATHS } from "./brand-assets.ts";

const ICON_PROJECTS: Readonly<Record<Channel, string>> = {
  prod: BRAND_ASSET_PATHS.productionIconComposerProject,
  nightly: BRAND_ASSET_PATHS.nightlyIconComposerProject,
  dev: BRAND_ASSET_PATHS.developmentIconComposerProject,
};

/** Each channel's bolt on its own, for marks too small to show the keycap and the iOS splash. */
const BOLT_GLYPHS = {
  prod: {
    svg: BRAND_ASSET_PATHS.productionWebBoltSvg,
    png: BRAND_ASSET_PATHS.productionBoltPng,
    splashLightPng: BRAND_ASSET_PATHS.productionSplashBoltLightPng,
    splashDarkPng: BRAND_ASSET_PATHS.productionSplashBoltDarkPng,
  },
  nightly: {
    svg: BRAND_ASSET_PATHS.nightlyWebBoltSvg,
    png: BRAND_ASSET_PATHS.nightlyBoltPng,
    splashLightPng: BRAND_ASSET_PATHS.nightlySplashBoltLightPng,
    splashDarkPng: BRAND_ASSET_PATHS.nightlySplashBoltDarkPng,
  },
  dev: {
    svg: BRAND_ASSET_PATHS.developmentWebBoltSvg,
    png: BRAND_ASSET_PATHS.developmentBoltPng,
    splashLightPng: BRAND_ASSET_PATHS.developmentSplashBoltLightPng,
    splashDarkPng: BRAND_ASSET_PATHS.developmentSplashBoltDarkPng,
  },
};
const BOLT_GLYPH_INSET = 0.04;
const BOLT_GLYPH_PNG_SIZE = 96;
const BOLT_SPLASH_PNG_SIZE = 1024;

/** The appearance settings, edited in Icon Composer: the export reads it and never writes it. */
export const ICON_APPEARANCE = `${ICON_PROJECTS.prod}/icon.json`;

const KEYCAP_ART = "packages/brand/art/keycap.svg";
const EDGE_ART = "packages/brand/art/edge.png";
const ICON_MODULE = "packages/brand/src/icon.ts";
const ICON_SCRIPTS = [
  "scripts/lib/icon-art.ts",
  "scripts/lib/android-icons.ts",
  "scripts/lib/brand-icon-derivatives.ts",
];
const SOCIAL_CARD_TEMPLATE = "apps/marketing/src/assets/social-card-template.webp";

/** Holds `iconInputsDigest` as of the last export, so a check can tell the icons are stale. */
export const ICON_INPUTS_STAMP = "assets/icon-inputs.sha256";

/** Each channel's Icon Composer layers, as PNGs. */
export type IconArt = Readonly<Record<Channel, Readonly<Record<IconLayer, Buffer>>>>;

export class IconArtRenderError extends Schema.TaggedError<IconArtRenderError>()(
  "IconArtRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Failed to draw the app icon's ${this.layer} layer.`;
  }
}

/** Each channel's layers: the keycap's drawn from its SVG and B, and the hand-painted edge. */
export const renderIconArt = Effect.fn("renderIconArt")(function* (repositoryRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const keycap = yield* fs.readFileString(path.join(repositoryRoot, KEYCAP_ART));
  const edge = Buffer.from(yield* fs.readFile(path.join(repositoryRoot, EDGE_ART)));
  const layers = (channel: Channel) =>
    Effect.all(
      {
        ...Record.map(iconLayerSvgs(keycap, channel), (svg, layer) =>
          Effect.tryPromise({
            try: () =>
              sharp(Buffer.from(svg))
                .png({ compressionLevel: 9, adaptiveFiltering: true })
                .toBuffer(),
            catch: (cause) => new IconArtRenderError({ layer: `${channel} ${layer}`, cause }),
          }),
        ),
        edge: Effect.succeed(edge),
      },
      { concurrency: "unbounded" },
    );
  return yield* Effect.all(
    { prod: layers("prod"), nightly: layers("nightly"), dev: layers("dev") },
    { concurrency: "unbounded" },
  );
});

/** Each channel's bolt on its own, in its gold: an SVG for the web, a PNG for the mobile app. */
export const renderBoltGlyphs = Effect.fn("renderBoltGlyphs")(function* () {
  const files = new Map<string, Buffer>();
  for (const channel of CHANNELS) {
    const svg = boltGlyphSvg(inChannel(ICON, channel).ink, BOLT_GLYPH_INSET);
    files.set(BOLT_GLYPHS[channel].svg, Buffer.from(svg));
    // The splash's B is opaque on its background: expo-splash-screen's resize premultiplies alpha
    // without undoing it, which darkens a clear image's edges.
    for (const [target, size, background] of [
      [BOLT_GLYPHS[channel].png, BOLT_GLYPH_PNG_SIZE, null],
      [BOLT_GLYPHS[channel].splashLightPng, BOLT_SPLASH_PNG_SIZE, SPLASH_BACKGROUND.light],
      [BOLT_GLYPHS[channel].splashDarkPng, BOLT_SPLASH_PNG_SIZE, SPLASH_BACKGROUND.dark],
    ] as const) {
      const glyph = sharp(Buffer.from(svg), { density: 300 }).resize(size, size);
      files.set(
        target,
        yield* Effect.tryPromise({
          try: () =>
            (background ? glyph.flatten({ background }) : glyph)
              .png({ compressionLevel: 9 })
              .toBuffer(),
          catch: (cause) => new IconArtRenderError({ layer: `${channel} bolt ${size}`, cause }),
        }),
      );
    }
  }
  return files;
});

/** Every file of the three Icon Composer projects: each channel's layers and the appearance. */
export function iconProjectFiles(art: IconArt, appearance: Buffer) {
  const files = new Map<string, Buffer>();
  for (const channel of CHANNELS) {
    for (const layer of ICON_LAYERS) {
      files.set(`${ICON_PROJECTS[channel]}/Assets/${layer}.png`, art[channel][layer]);
    }
    files.set(`${ICON_PROJECTS[channel]}/icon.json`, appearance);
  }
  return files;
}

/** The three projects' files as they are in the repository. */
export const readIconProjects = Effect.fn("readIconProjects")(function* (repositoryRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = new Map<string, Uint8Array>();
  for (const project of CHANNELS.map((channel) => ICON_PROJECTS[channel])) {
    for (const entry of yield* fs.readDirectory(path.join(repositoryRoot, project), {
      recursive: true,
    })) {
      const file = `${project}/${entry.split(path.sep).join("/")}`;
      const info = yield* fs.stat(path.join(repositoryRoot, file));
      if (info.type === "File" && path.basename(file) !== ".DS_Store") {
        files.set(file, yield* fs.readFile(path.join(repositoryRoot, file)));
      }
    }
  }
  return files;
});

/**
 * A digest of the icon projects and everything that draws them: the keycap art, and each source
 * file of the brand package and the scripts that turn it into layers and Android's art.
 */
export const iconInputsDigest = Effect.fn("iconInputsDigest")(function* (
  repositoryRoot: string,
  projects: ReadonlyMap<string, Uint8Array>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digester = yield* Digest.Digest;
  const { metafile } = yield* Effect.tryPromise({
    try: () =>
      build({
        absWorkingDir: repositoryRoot,
        entryPoints: [ICON_MODULE],
        bundle: true,
        write: false,
        metafile: true,
        logLevel: "silent",
      }),
    catch: (cause) => new IconArtRenderError({ layer: "inputs", cause }),
  });
  const contents = new Map(projects);
  for (const file of [
    ...Object.keys(metafile.inputs),
    KEYCAP_ART,
    EDGE_ART,
    SOCIAL_CARD_TEMPLATE,
    ...ICON_SCRIPTS,
  ]) {
    contents.set(file, yield* fs.readFile(path.join(repositoryRoot, file)));
  }
  const parts: Array<Uint8Array> = [];
  for (const [file, bytes] of [...contents].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    parts.push(new TextEncoder().encode(`${file}\n`), bytes);
  }
  const digest = yield* digester.digest(Digest.sha256, Buffer.concat(parts));
  return `${Buffer.from(digest).toString("hex")}\n`;
});
