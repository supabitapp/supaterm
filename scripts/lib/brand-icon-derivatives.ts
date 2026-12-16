import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./brand-assets.ts";

class IconDerivativeError extends Schema.TaggedError<IconDerivativeError>()("IconDerivativeError", {
  path: Schema.String,
  cause: Schema.Defect(),
}) {}

export const generateBrandIconDerivatives = Effect.fn("generateBrandIconDerivatives")(function* (
  repositoryRoot: string,
  icons: ReadonlyMap<string, Buffer>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const generated = new Map<string, Buffer>();
  const required = (source: string) => {
    const contents = icons.get(source);
    if (!contents) throw new Error(`Generated icon is missing: ${source}`);
    return contents;
  };
  for (const override of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    generated.set(override.targetRelativePath, required(override.sourceRelativePath));
  }
  // The site and the docs show Latest's icon, and the docs' header the bolt alone.
  for (const [target, source] of [
    ["apps/marketing/public/favicon.ico", BRAND_ASSET_PATHS.productionWebFaviconIco],
    ["apps/marketing/public/favicon-16x16.png", BRAND_ASSET_PATHS.productionWebFavicon16Png],
    ["apps/marketing/public/favicon-32x32.png", BRAND_ASSET_PATHS.productionWebFavicon32Png],
    [
      "apps/marketing/public/apple-touch-icon.png",
      BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
    ],
    ["apps/docs/public/favicon.ico", BRAND_ASSET_PATHS.productionWebFaviconIco],
    ["apps/docs/public/apple-icon.png", BRAND_ASSET_PATHS.productionWebAppleTouchIconPng],
    ["apps/docs/public/logo.svg", BRAND_ASSET_PATHS.productionWebBoltSvg],
  ] as const) {
    generated.set(target, required(source));
  }
  for (const [target, source] of [
    ["apps/marketing/src/assets/app-icon.webp", BRAND_ASSET_PATHS.productionMacIconPng],
    ["apps/marketing/src/assets/app-icon-nightly.webp", BRAND_ASSET_PATHS.nightlyMacIconPng],
  ] as const) {
    generated.set(
      target,
      yield* Effect.tryPromise({
        try: () => sharp(required(source)).webp({ quality: 85, alphaQuality: 100 }).toBuffer(),
        catch: (cause) => new IconDerivativeError({ path: target, cause }),
      }),
    );
  }
  // The link preview card: its template with Latest's macOS icon where the tile sits, the icon's
  // 824px body on the template's 178px tile.
  const socialCard = "apps/marketing/src/assets/social-card.webp";
  generated.set(
    socialCard,
    yield* Effect.tryPromise({
      try: async () =>
        sharp(path.join(repositoryRoot, "apps/marketing/src/assets/social-card-template.webp"))
          .composite([
            {
              input: await sharp(required(BRAND_ASSET_PATHS.productionMacIconPng))
                .resize(221, 221)
                .toBuffer(),
              left: 829,
              top: 104,
            },
          ])
          .webp({ quality: 90 })
          .toBuffer(),
      catch: (cause) => new IconDerivativeError({ path: socialCard, cause }),
    }),
  );
  const androidStoreIcon = yield* Effect.tryPromise({
    try: () =>
      sharp(required("apps/mobile/assets/android-icon-prod.png")).resize(256, 256).png().toBuffer(),
    catch: (cause) =>
      new IconDerivativeError({ path: "apps/mobile/fastlane/feature-graphic.svg", cause }),
  });
  for (const [target, contents] of [
    [
      "apps/desktop/resources/dmg/dmg-background-latest.svg",
      required(BRAND_ASSET_PATHS.productionWebAppleTouchIconPng),
    ],
    [
      "apps/desktop/resources/dmg/dmg-background-nightly.svg",
      required(BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng),
    ],
    ["apps/mobile/fastlane/feature-graphic.svg", androidStoreIcon],
  ] as const) {
    const template = yield* fs.readFileString(path.join(repositoryRoot, target));
    const updated = yield* Effect.try({
      try: () => {
        const [tag, ...others] = template.match(/<image\b[^>]*\bid="app-icon"[^>]*>/g) ?? [];
        if (!tag || others.length > 0 || !/\bhref="[^"]*"/.test(tag)) {
          throw new Error(`Expected one image with id="app-icon" and an href in ${target}`);
        }
        return template.replace(
          tag,
          tag.replace(
            /\bhref="[^"]*"/,
            `href="data:image/png;base64,${contents.toString("base64")}"`,
          ),
        );
      },
      catch: (cause) => new IconDerivativeError({ path: target, cause }),
    });
    generated.set(target, Buffer.from(updated));
  }
  return generated;
});
