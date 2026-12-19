# Testing

Rules for writing tests, and for asking for them in review.

## What to test

- **Proof is not a permanent test.** Every fix needs proof recorded in the PR's Verification section: a repro command, a temporary test, a scenario run, a runtime trace, or before/after captures. Delete temporary proof tests before committing unless they clear the keep bar below. Zero new tests is a valid, expected outcome for narrow fixes.
- **Keep bar.** Commit a new test (or table row) only when **both** are true:
  1. It catches a realistic regression that TypeScript, schemas, lint, and existing tests miss.
  2. Normal users would hit it and we would drop work to hotfix it — **or** it guards a high-consequence area: security/permissions/secrets, data loss/corruption, stuck/lost runs, protocol correctness, migrations, git/worktree safety, or a documented perf/budget guard.
- **Leave out:** what types or schemas already guarantee, trivial logic, smoke runs, mock-call mirrors, callback wiring, props rendered to static markup, exotic edges (rare Unicode/encodings, symlink swaps with harmless outcomes, multi-way races with harmless fallbacks), UI cosmetic/copy/ordering/threshold/focus/scroll-hide tweaks, one-off typo or null guards, dev/CI tooling scripts, and redundant `.each` rows taking the same branch as a kept row.
- Backend behavior changes ship with focused tests for that behavior.
- Proof for a bug fix depends on the bug. Logic, data, state, and protocol bugs get a failing test first (the fewest that fail on `main` for that reason, in an existing case of the module's test file where one fits), then the fix. Purely visual bugs (spacing, colour, alignment, a layout shift) get before/after captures as their proof and no test: do not add UI tests for nitpicks, and do not ask for one in review when a capture already shows it. A server-only fix with no visible surface ships the test plus a short runtime transcript.
- **Extend before you add.** When an existing test or table covers the behavior, add a row or assertion there instead of a new `it`. Almost never create a new standalone test file for a single bug fix (especially `*.browser.test.*`). Test at one layer—the lowest one that fails on `main`—and when a shared helper fixes several call sites, test one representative caller instead of repeating the case in wrappers or across web and mobile.
- For orchestration flows, extend a `*.story.ts` under `apps/server/stories`. Use `Story.make` to drive commands and provider events through the worker, then assert on persisted events or projections. Keep pure logic in unit tests and user journeys in scenarios.
- For client behavior across services, extend a `*.story.ts` under `packages/client-runtime/stories`. Use `Story.make` to run the client against in-memory hosts and platform storage. Keep protocol edge cases and pure projections beside the source, and wire budgets in `packages/client-runtime/benchmarks`.
- New tests and Story helpers must avoid `vi.mock`, `vi.doMock` and `Layer.mock`. Use real in-memory layers or test the pure logic directly. Remove a file from `oxlint-plugin-supaterm/legacy-mock-soup-allowlist.json` when its last mock is gone.
- **Browser tests are expensive.** Add a browser test only when the behavior clears the keep bar above **and** needs a real browser (real workers or a critical component wired to its hooks). Logic a component calls gets a unit test beside it (`*.logic.test.ts`). A browser test file spends seconds in CI loading its module graph before its first test runs; a unit test takes milliseconds. Purely visual, layout, threshold, scroll-hide, or focus polish gets before/after captures as proof and no test.
- **In review:** a reviewer asking for a test must name the realistic future regression and why existing checks miss it. Never request tests for exotic edges, cosmetic/focus/threshold tweaks, or optional review-finding nits (authors may decline optional coverage nits). Flag any new test that fails the rules above and name the fix: delete it, fold it into an existing case or table, keep one layer, or move pure logic out of a browser test.

## Server test layout

Keep `apps/server/` tests grouped by kind and named in `PascalCase` so duplicates are easy to spot before adding a case:

- **Domain behavior & regressions (`apps/server/stories/<Domain>.story.ts`):** One flat folder; specs and `[#NNNN]` regressions live together in the same domain file instead of separate `specs/` and `regressions/` trees.
- **Recorded provider replays (`apps/server/replays/<Provider>.replay.test.ts`):** Transcript replay suites live here, not inside `testkit/`.
- **Wire & SQL transfer budgets (`apps/server/benchmarks/`):** Real HTTP/WS/SQLite payload and query-count benchmarks gated by `thread-transfer-report.yml` and `vp run report:wire`.
- **Colocated unit & boundary tests (`apps/server/src/**/<SourceFile>.test.ts`):** Placed beside the source module with exact matching casing. Prefer `Story` in `apps/server/stories/` for multi-step domain behavior rather than adding standalone `*.integration.test.ts` files.
- **Test infrastructure (`apps/server/testkit/`):** Reusable harnesses, `PascalCase` fixtures, recorded transcript data (`testkit/fixtures/`), and the Story DSL engine (`testkit/story/`). Never put `*.test.ts` files inside `testkit/`.

## Waiting for work

- The server is event-sourced, and side effects run after the command commits. In tests, drain the effect worker (`OrchestrationEffectWorkerV2.drain`) or await the specific persisted event or `Deferred` that marks the milestone. Never wait on sleeps or polling. A test that needs a timeout to pass is wrong. Concretely:
  - `it.effect` runs on a `TestClock`; `Effect.sleep` only advances through `TestClock.adjust`. `it.live` is wall-clock and only for subprocess or network fixtures.
  - No `yieldNow` or `sleep` polling loops. Await the `Deferred`, take from the `Queue`, or drain the worker.
  - No per-test timeout argument or `retry`. The project timeout is the ceiling, and flaky tests are fixed, not retried.
  - No `performance.now()` or `Date.now()` deltas. Assert on events and counts, not elapsed time.
  - Browser tests assert through `expect.element` or `vi.waitFor`, never `requestAnimationFrame` or `transitionend`.
  - In legacy tests, `vi.mock` factories must not spread a real module that pulls in the syntax highlighter or the diff workers.
  - No skips. `.skip`, `.only` and `.todo` fail lint; gate platform-specific tests with `skipIf` or `runIf`.
  - Lint enforces this: `supaterm/no-test-timeout-or-retry`, `supaterm/no-frame-waits-in-browser-tests`, `supaterm/no-wall-clock-in-tests`, `supaterm/no-real-time-wait-in-tests`, `supaterm/no-polling-loop-in-tests`, `vitest/no-disabled-tests`, `vitest/no-focused-tests`.

## Web browser tests

- Web browser tests are `*.browser.test.tsx` or `*.browser.test.ts` and render with `await using screen = await render(...)` from `apps/web/test/render.tsx`. `supaterm/require-disposable-render` errors on the old patterns.
  - Acquire what the test drives after mounting (fake timers it advances, spies it sets up after mounting) after the render, so it disposes before the unmount. Anything the first render reads comes before it.
  - A helper that renders and then waits or clicks puts the screen in an `AsyncDisposableStack` and `move()`s it out only on success, so a failed wait still unmounts.
  - `rerender` needs a fresh element on every call.
  - No lifecycle hooks and no module-level mutable state. Shared mock state that `vi.mock` factories read is reset by a `setup()` call at the top of the test.
  - `router` is on by default. Pass `router: false` only with a one-line comment saying why.

  ```tsx
  it("saves on Enter", async () => {
    const onSave = vi.fn();
    using _now = vi.spyOn(Date, "now").mockReturnValue(0);
    await using screen = await render(<TitleEditor onSave={onSave} />, { router: "/threads/1" });
    await userEvent.type(screen.getByRole("textbox"), "Title{Enter}");
    expect(onSave).toHaveBeenCalledWith("Title");
  });
  ```

## Scenarios

Scenarios are [e2e](https://e2e.com/docs) tests in [`scripts/scenarios`](../../scripts/scenarios) (`*.e2e.ts`) that drive the real app (server, HTTP/WS, web browser, pooled iOS simulator or Android emulator) using the free `Replay (dev)` agent. Use one as real-app proof for a user-reproducible bug fix:

```sh
vp run scenarios                                                  # run all configured targets
vp run scenarios --target web                                     # every web scenario
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main --target android   # a native scenario on Android
```

- One test per file (`WEB` from `./supaterm.ts` or `IOS` or `NATIVE` (iOS and Android) from `./supaterm-mobile.ts`). Seed projects and threads via `supaterm.project` / `supaterm.thread` before calling `supaterm.open(...)` so the app does not land on first-run setup.
- In web scenarios, navigate directly with `supaterm.open(thread)` or `supaterm.open("/settings/...")` unless the scenario exercises sidebar navigation.
- Put `expect` assertions only on the behavior the bug breaks, and take `app.screenshot("label")` where the bug shows so `scenarios:prove` pairs base and head captures. Never call `agent.act` or `agent.assert` (no model is configured).
- The app starts with a minimal environment (`PATH`, `HOME`, temp directory). Pass more with `SUPATERM_SCENARIO_INHERIT_ENV='VAR,PREFIX_*'`. Run one scenario run at a time per checkout, and never edit `scripts/e2e.config.ts` during a run: its workers reload it and stop.
- The `ios` and `android` targets lease an iPhone 18 Pro and a Pixel 10 Pro from [Simlock](#mobile-device-checks). Without a pool, only explicitly configured native targets run. To use a dedicated device instead, set `SUPATERM_SCENARIO_IOS_DEVICE` (simulator UDID or name) or `SUPATERM_SCENARIO_ANDROID_DEVICE` (emulator serial). A run reinstalls the dev app there and resets the iOS simulator's keychain, so give scenarios a simulator and an emulator of their own. The first run builds the dev client if `vp run mobile:install` has not cached it.
- `scenarios:prove` exits `0` only when the test fails on base and passes on head (`1` did not prove, `2` the app did not start, `3` the scenario stopped before its assertion). `--upload-command` takes any command that prints one URL per line for the captures it is given.
- Scenarios cannot cover desktop shell/IPC, provider-specific protocol behavior (replay speaks generic ACP), or timing/perf regressions.

## Mobile device checks

With a local Simlock worker, run `simlock daemon start`. The runners read
`~/.simlock/agent-device-profile.json`. For a remote pool, set `SIMLOCK_AGENT_DEVICE_URL`
(`<gateway>/v1/agent-device`), `AGENT_DEVICE_DAEMON_AUTH_TOKEN` and
`SUPATERM_SIMLOCK_HOST` (the address the devices use to reach this checkout).

```sh
vp run mobile:e2e                    # layout on each device profile except pending ones
vp run mobile:e2e --pose ipad-13-portrait
vp run mobile:behavior               # iPhone and iPad in parallel
vp run mobile:metrics run            # benchmark interactions on an iPhone
```

To use a dedicated simulator or emulator instead, open it in Supaterm's Device
panel and save the returned `agentDevice` object, including `command` and `targetArgs`, to a
private JSON file outside the repository. The file belongs to that open session. Keep the
session open until the command finishes.

```sh
vp run mobile:e2e --device-target <file> --seed
vp run mobile:behavior --device-target <file> --case control-send-reaches-server --samples 1
```

The seeded layout run and the iOS behavior suite start an isolated server, Metro and a scripted
provider. Test bundles use separate storage for connections and drafts. They remove their test
connection on exit. Run one command per device at a time from the same checkout.
On an attached ARM Android emulator pass `--abi arm64-v8a`. The layout check needs a visible software
keyboard. Start a fresh session if an earlier run activated a headless test keyboard.
For a remote device, pass `--host` with an address it can use to reach the checkout.

Use `mobile:e2e --list` to choose a generic viewport or a named device profile. A generic
viewport checks the current dimensions and leaves device settings alone. Pooled runs seed each profile. With `--device-target`, named profiles
require `--seed` and a dedicated matching simulator or emulator. They change appearance,
text size, orientation and, on foldables, fold state. Tablet and foldable journeys change
layout again while Usage is open. Add `--record` to measure tab transitions. For a prepared
environment, omit `--seed` and use `--thread-title` with a disposable thread. Keep the report
private because screenshots and accessibility snapshots can include message text. Layout
failures block the run. Accessibility findings are advisory unless you pass `--strict-audit`.

Use [`mobile:behavior --list`](../../scripts/mobile-behavior/README.md) for the available cases.
Use [mobile switch metrics](performance-regressions.md#mobile-switch-metrics) to compare builds.

## Agent evaluations

When changing agent instructions or tool definitions, run `pnpm dry-run` from
[`evals`](../../evals/README.md) to check the fixtures and graders offline. Live runs use model
quota and require explicit configuration. CI runs the grader tests only.
