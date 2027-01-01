# Scripts

Write repository and package scripts in TypeScript with Effect and `effect/cli`, run directly by the pinned Node runtime. Follow [`build-npm-launcher.ts`](../../scripts/build-npm-launcher.ts) and [`resolve-nightly-release.ts`](../../scripts/resolve-nightly-release.ts).

- **Arguments.** Use `Command.make`, `Flag` and `Argument`, and validate values with `Flag.withSchema`. No hand-rolled `process.argv` parsing or other CLI parsers.
- **Platform services.** Get files, paths, processes, config, console and HTTP from Effect, provided by `@effect/platform-node/NodeServices`. Suppress `nodeBuiltinImport` only when an external API requires it, with `-- <reason>`.
- **Resources and errors.** Follow [Effect services](./02_effect-services.md). Scope temporary directories and child processes so they always clean up.
- **Entrypoints.** Export the core Effect functions for tests and guard `NodeRuntime.runMain` with `if (import.meta.main)`.

Exceptions: bootstrap shims that run before dependencies exist (`scripts/install.sh`, `scripts/install.ps1`, `scripts/npm-launcher/supaterm.mjs`), workflow helpers in `.github/scripts/`, and scenarios in `scripts/scenarios/`, which the `e2e` runner runs.
