# Mobile development lifecycle

## Hot reload and native module traps

- **HMR boundary.** The [connection runtime HMR wrapper](../../apps/mobile/src/lib/hot-swappable-atom-runtime.ts)
  swaps the Effect layer through a writable atom rather than resetting the shared atom registry;
  resetting the registry drops listeners on mounted consumers that Metro will not rerender.
- **Registry-scoped supervisors.** Environment supervisor scopes are children of the registry scope
  so interrupted startup or runtime replacement closes late arrivals instead of leaking sockets.
- **Native module `file:` copies.** Modules under `apps/mobile/modules/` are `file:` dependencies
  that pnpm copies into its virtual store. Gradle and CocoaPods compile the worktree directly, but
  Metro bundles the pnpm copy. Run `mise exec -- vp i` after editing a local module's TypeScript or
  changes will not appear on device.
- **Inline requires.** Metro inlines requires in `apps/mobile/src` and `packages/`
  ([`metro.config.js`](../../apps/mobile/metro.config.js)), so an import evaluates at its first use,
  not at launch. A listener registered at module scope only exists once something reads that
  module. Startup work that must always run, like outbox delivery, is an `install*` function in
  `App.tsx`'s service list. `import "x"` still runs in place.

## Forked native dependencies

`react-native-screens` and `react-native-enriched-markdown` install from archives in
`apps/mobile/deps`. Each repacks an archive built by the package's source fork, and its
`supacode-fork.json` records that source repository and commit. To take a new source archive,
extract it, set `version` to the matching `-supacode.N`, replace its fork metadata file with a
`supacode-fork.json` that keeps the original metadata under `source`, update the `files` list, and
run `npm pack --ignore-scripts`. Every other file stays byte-identical, so compiled JavaScript,
declarations and native source always come from one revision. Update `apps/mobile/package.json`,
`pnpm-workspace.yaml` and the lockfile with the archive.

Enriched Markdown also carries a pnpm patch in `patches/` that starts code blocks wrapped. Rebase it
with every repack, drop hunks the new archive already carries, and rename the patch and its
`pnpm-workspace.yaml` keys (`allowBuilds` and `patchedDependencies`) with the archive.

A change to either archive needs a new native client; an OTA cannot add native APIs. Duo support
needs a binary built with the iOS 27.1 SDK, so every iOS profile in `eas.json` pins an Xcode 27.1
image. The Screens archive swizzles `addObserverForName:` process-wide to drop a search field
observer UIKit leaks, which deadlocked text measurement during a Duo fold. When changing it, check
that unrelated observers still receive notifications.

## Measuring renders

[`render-counter.ts`](../../apps/mobile/src/features/development/render-counter.ts) counts the
components React rendered in each commit and why: a changed state slot, changed props, or context.
It loads from the first import in `index.ts` only when `__DEV__` and
`EXPO_PUBLIC_SUPATERM_RENDER_COUNTER=1`, so release bundles never contain it. The walk skips
subtrees React bailed out of: bailed-out fibers keep flags from older commits, so a probe that
checks `flags & 1` on every fiber reports renders that never happened.

[`measure-renders.mts`](../../apps/mobile/scripts/measure-renders.mts) drives a measurement from
outside the app through Metro's Hermes inspector proxy, so it works the same on iOS simulators and
Android emulators with no taps, `simctl` or `adb`. It starts a real provider turn, opens the thread
with an app link, records a window mid-stream, and prints the median renders, commits, top
components and top causes. Expo drops inspector sockets whose `Origin` is not the URL Metro
advertises, so pass that URL (the LAN address with `--lan`) as `--metro`.

```bash
EXPO_PUBLIC_SUPATERM_RENDER_COUNTER=1 vp run dev:client   # in apps/mobile, then pair the app
node apps/server/src/bin.ts auth session issue --base-dir <base-dir> --token-only
node apps/mobile/scripts/measure-renders.mts --server <server-origin> --token <token> \
  --metro http://<metro-lan-host>:8081 --project-root <scratch-dir>
```

`--route <path>` instead records mount and data settling on that screen, with no provider turn.
Adding `--server` streams a reply in a thread the app never shows, which measures what streaming
elsewhere costs the screen in front. Compare before and after on the same base and device, with
the median of three runs. Provider output varies, so a single run or a comparison across bases is
noise.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts` (not
`babel.config.js`), and release builds ship a function the compiler can't prove safe unmemoized,
with no build error.
[`reactCompilerCoverage.test.ts`](../../apps/mobile/src/reactCompilerCoverage.test.ts) enforces
compilation across source files and fails on new bailouts or stale entries in `KNOWN_BAILOUTS`. When
fixing a listed file, remove its entry and manual `useMemo`/`useCallback`/`memo` in the same change
(see [Web UI](./10_web-ui.md#react-compiler) for common rewrites).
