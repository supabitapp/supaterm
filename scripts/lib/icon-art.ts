import { CHANNELS, type Channel } from "@supaterm/brand/channels";
import { iconLayerSvgs, type IconLayer } from "@supaterm/brand/icon";
import { ICON } from "@supaterm/brand/palette";
import { boltGlyphSvg } from "@supaterm/brand/svg";
import { recolorHex } from "@supaterm/brand/channels";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { build } from "esbuild";
import sharp from "sharp";

import { BRAND_ASSET_PATHS } from "./brand-assets.ts";

const ICON_PROJECTS: Readonly<Record<Channel, string>> = {
  prod: BRAND_ASSET_PATHS.productionIconComposerProject,
  nightly: BRAND_ASSET_PATHS.nightlyIconComposerProject,
  dev: BRAND_ASSET_PATHS.developmentIconComposerProject,
};

/** Each channel's bolt on its own, for marks too small to show the keycap. */
const BOLT_GLYPHS: Readonly<Record<Channel, { readonly svg: string; readonly png: string }>> = {
  prod: { svg: BRAND_ASSET_PATHS.productionWebBoltSvg, png: BRAND_ASSET_PATHS.productionBoltPng },
  nightly: { svg: BRAND_ASSET_PATHS.nightlyWebBoltSvg, png: BRAND_ASSET_PATHS.nightlyBoltPng },
  dev: { svg: BRAND_ASSET_PATHS.developmentWebBoltSvg, png: BRAND_ASSET_PATHS.developmentBoltPng },
};
const BOLT_GLYPH_INSET = 0.04;
const BOLT_GLYPH_PNG_SIZE = 96;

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
export type IconArt = Readonly<Record<Channel, Readonly<Record<IconLayer | "glyph", Buffer>>>>;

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
  const layers = (channel: Channel) => {
    const svgs = iconLayerSvgs(keycap, channel);
    const png = (layer: keyof typeof svgs) =>
      Effect.tryPromise({
        try: () =>
          sharp(Buffer.from(svgs[layer]))
            .png({ compressionLevel: 9, adaptiveFiltering: true })
            .toBuffer(),
        catch: (cause) => new IconArtRenderError({ layer: `${channel} ${layer}`, cause }),
      });
    return Effect.all(
      {
        housing: png("housing"),
        backlight: png("backlight"),
        key: png("key"),
        legend: png("legend"),
        glyph: png("glyph"),
        edge: Effect.succeed(edge),
      },
      { concurrency: "unbounded" },
    );
  };
  return yield* Effect.all(
    { prod: layers("prod"), nightly: layers("nightly"), dev: layers("dev") },
    { concurrency: "unbounded" },
  );
});

/** Each channel's bolt on its own, in its gold: an SVG for the web, a PNG for the mobile app. */
export const renderBoltGlyphs = Effect.fn("renderBoltGlyphs")(function* () {
  const files = new Map<string, Buffer>();
  for (const channel of CHANNELS) {
    const svg = boltGlyphSvg(recolorHex(ICON.ink, channel), BOLT_GLYPH_INSET);
    files.set(BOLT_GLYPHS[channel].svg, Buffer.from(svg));
    files.set(
      BOLT_GLYPHS[channel].png,
      yield* Effect.tryPromise({
        try: () =>
          sharp(Buffer.from(svg), { density: 300 })
            .resize(BOLT_GLYPH_PNG_SIZE, BOLT_GLYPH_PNG_SIZE)
            .png({ compressionLevel: 9 })
            .toBuffer(),
        catch: (cause) => new IconArtRenderError({ layer: `${channel} bolt`, cause }),
      }),
    );
  }
  return files;
});

/** Every file of the three Icon Composer projects: each channel's layers and the appearance. */
export function iconProjectFiles(art: IconArt, appearance: Buffer) {
  const files = new Map<string, Buffer>();
  for (const channel of CHANNELS) {
    for (const [layer, png] of Object.entries(art[channel])) {
      files.set(`${ICON_PROJECTS[channel]}/Assets/${layer}.png`, png);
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
      const file = path.join(project, entry);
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
