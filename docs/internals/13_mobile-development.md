# Mobile development lifecycle

## Hot reload and native module traps

- **HMR boundary.** The [connection runtime HMR wrapper](../../apps/mobile/src/lib/hot-swappable-atom-runtime.ts)
  swaps the Effect layer through a writable atom. Resetting the shared atom registry instead drops
  listeners on mounted consumers that Metro will not rerender.
- **Registry-scoped supervisors.** Environment supervisor scopes are children of the registry scope,
  so interrupted startup or runtime replacement closes late sockets.
- **Native module `file:` copies.** Gradle and CocoaPods compile `apps/mobile/modules/` directly, but
  Metro bundles pnpm's copy. Run `mise exec -- vp i` after editing a local module's TypeScript, or
  the change will not appear on device.
- **Inline requires.** Metro inlines requires in `apps/mobile/src` and `packages/`
  ([`metro.config.js`](../../apps/mobile/metro.config.js)), so an import evaluates at first use, not
  at launch. Startup work that must always run, like outbox delivery, is an `install*` function in
  `App.tsx`'s service list. `import "x"` still runs in place.
- **Home starts from a partial copy.** A launch draws Home from a [small saved
  copy](../../packages/client-runtime/src/platform/homeShellRow.ts) while the full thread list loads.
  Never save that copy over the full one. Raise `HOME_SHELL_VERSION` when its stored form changes.

## Measuring renders

[`render-counter.ts`](../../apps/mobile/src/features/development/render-counter.ts) counts the
components React rendered in each commit and why. It loads only when `__DEV__` and
`EXPO_PUBLIC_SUPATERM_RENDER_COUNTER=1`. The walk skips subtrees React bailed out of, because their
fibers keep flags from older commits and a probe that reads them reports renders that never happened.

[`measure-renders.mts`](../../apps/mobile/scripts/measure-renders.mts) drives a measurement through
Metro's Hermes inspector proxy on either platform. Expo drops inspector sockets whose `Origin` is not
the URL Metro advertises, so pass that URL (the LAN address with `--lan`) as `--metro`. Compare the
median of three runs before and after, on the same base and device. The
[mobile README](../../apps/mobile/README.md#measuring-renders) has the commands.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts`. Release builds ship
a function the compiler can't prove safe unmemoized, with no build error.
[`reactCompilerCoverage.test.ts`](../../apps/mobile/src/reactCompilerCoverage.test.ts) fails on new
bailouts and on stale entries in `KNOWN_BAILOUTS`. When fixing a listed file, remove its entry and its
manual `useMemo`, `useCallback` and `memo` in the same change (see
[Web UI](./10_web-ui.md#react-compiler) for common rewrites).
