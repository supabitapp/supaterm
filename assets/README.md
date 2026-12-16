# Brand icons

The app icon is the v3c keycap: a backlit key with a dithered B on it. Each channel has its own Icon Composer project, `app-icon.icon` under `prod`, `nightly` and `dev`: yellow for Latest, purple for Nightly and cyan for Development, the same artwork recoloured. The projects are the source. Edit them in Icon Composer, then run `vp run icons:export` from the repository root.

The export never writes the projects. It renders every other icon from them, and nothing it writes should be edited by hand.

The same command regenerates every tracked icon: macOS, iOS, Android, Linux, Windows, web, and the icons embedded in installer and store artwork. The marketing site keeps its own brand, so its favicons and `apps/marketing/src/assets/icon.webp` are not generated; only its download page shows the app icon, from the generated `app-icon*.webp`. Run `vp run icons:check` to detect stale outputs without modifying files.

The export also records a digest of its sources in `icon-inputs.sha256`: every file in the three Icon Composer projects, and every file the studio's icon module bundles for Android. CI and `vp run check:changed` run `vp run icons:check-inputs`, which needs neither Xcode nor Chromium and fails when those sources have changed since the last export, so an icon change cannot leave the committed renders behind. Any edit to those files trips it, including comment-only edits; rerun the export and commit the result.

Exporting requires macOS with full Xcode 27 or newer and Icon Composer 2 or newer. The script selects the newest compatible Icon Composer exporter and pins design generation 26. Set `ICON_COMPOSER_TOOL` to the full path of `Icon Composer.app/Contents/Executables/ictool` to override discovery. Native macOS rendering uses the selected Xcode's `actool` through `xcrun`.

## Platform appearances

macOS release packaging and the local desktop launcher compile each channel's Icon Composer project into `Assets.car` and declare `CFBundleIconName`, so macOS can select native light, dark, and tinted appearances. The compiled `.icns` provides the fallback for older macOS versions. The export command also uses `actool` to render the static macOS PNGs with the native safe area and shadow.

The Dock's launch animation draws its frames from the brand's own project: each frame is the icon macOS renders plus only the strike's change, worked out from the project's `housing`, `backlight`, `key`, `legend` and `edge` layers (`apps/desktop/src/app/LaunchIconFrames.ts`). Packaged builds carry the layers in `launch-icon`. Renaming or dropping one of those layers stops the animation, so keep the names or update `LAUNCH_ICON_LAYERS` in `apps/desktop/src/app/DesktopAssets.ts`.

iOS uses the layered projects for native appearances. Other surfaces use static default renditions.

Android's adaptive icon cannot draw glass, so it still comes from the old bolt in the marketing site's [studio](https://supaterm.com/studio), drawn in headless Chromium (`apps/marketing/src/lib/boltComputer/icon.ts`; the export installs Playwright's Chromium on first use). Its background layer is a flat render of a finer matrix under a transparent foreground: the LEDs fill the canvas with the bolt lit in its middle, inside the 66dp safe circle on the 108dp adaptive canvas and the central 192dp circle on the 288dp splash canvas. Legacy launcher icons and Android in-app branding use the visible crop of the same image.
