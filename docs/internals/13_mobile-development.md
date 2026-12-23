# Mobile development lifecycle

## Hot reload and native module traps

- **HMR boundary.** The [connection runtime HMR wrapper](../../apps/mobile/src/lib/hot-swappable-atom-runtime.ts)
  swaps the Effect layer through a writable atom rather than resetting the shared atom registry;
  resetting the registry drops listeners on mounted consumers that Metro will not rerender.
- **Registry-scoped supervisors.** Environment supervisor scopes are children of the registry scope
  so interrupted startup or runtime replacement closes late arrivals instead of leaking sockets.
- **Native module `file:` copies.** Modules under `apps/mobile/modules/` are `file:` dependencies
  that pnpm copies into its virtual store. Gradle and CocoaPods compile the worktree directly, but
  Metro bundles the pnpm copy. Run `mise exec -- pnpm install` after editing a local module's TypeScript or
  changes will not appear on device.
- **Inline requires.** Metro inlines requires in `apps/mobile/src` and `packages/`
  ([`metro.config.js`](../../apps/mobile/metro.config.js)), so an import evaluates at its first use,
  not at launch. A listener registered at module scope only exists once something reads that
  module. Startup work that must always run, like outbox delivery, is an `install*` function in
  `App.tsx`'s service list. `import "x"` still runs in place.

## Measuring renders

[`render-counter.ts`](../../apps/mobile/src/features/development/render-counter.ts) counts the
components React rendered in each commit and why: a changed state slot, changed props, or context.
It loads from the first import in `index.ts` only when `__DEV__` and
`EXPO_PUBLIC_SUPATERM_RENDER_COUNTER=1`, so release bundles never contain it. The walk skips
subtrees React bailed out of: bailed-out fibers keep flags from older commits, so a probe that
checks `flags & 1` on every fiber reports renders that never happened.

[`measure-renders.mts`](../../apps/mobile/scripts/measure-renders.mts) drives a measurement from
outside the app through Metro's Hermes inspector proxy, so it works the same on iOS simulators and
Android emulators. Expo drops inspector sockets whose `Origin` is not the URL Metro advertises, so
pass that URL (the LAN address with `--lan`) as `--metro`. Provider output varies, so compare before
and after on the same base and device with the median of three runs; the
[mobile README](../../apps/mobile/README.md#measuring-renders) has the commands.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts` (not
`babel.config.js`), and release builds ship a function the compiler can't prove safe unmemoized,
with no build error.
[`reactCompilerCoverage.test.ts`](../../apps/mobile/src/reactCompilerCoverage.test.ts) enforces
compilation across source files and fails on new bailouts or stale entries in `KNOWN_BAILOUTS`. When
fixing a listed file, remove its entry and manual `useMemo`/`useCallback`/`memo` in the same change
(see [Web UI](./10_web-ui.md#react-compiler) for common rewrites).
