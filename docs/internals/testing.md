# Testing

Rules for writing tests, and for asking for them in review. AGENTS.md carries the same writing rules under Verifying; change both together.

## What to test

- Test behavior that can break, such as orchestration and event-sourcing, provider protocol translation, auth and permission guards, persistence and migrations, external-format parsing, race fixes, and the logic a bug fix changed. Leave out tests for what types already guarantee, trivial logic, copy text, smoke runs, mock-call mirrors, callback wiring, and props rendered to static markup.
- Extend before you add. When an existing test or table covers the behavior, add a row or an assertion there. Write a new `it` only when no case fits.
- Test at one layer: the lowest one that fails on `main`. Do not repeat the case in a wrapper test, at each call site, or in web and mobile copies of the same logic.
- For orchestration flows, extend a `*.story.ts` under `apps/server/src/orchestration-v2/story`. Use `Story.make` to drive commands and provider events through the worker, then assert on persisted events or projections. Keep pure logic in unit tests and user journeys in scenarios.
- New tests and Story helpers must avoid `vi.mock`, `vi.doMock` and `Layer.mock`. Use real in-memory layers or test the pure logic directly. Remove a file from `oxlint-plugin-supaterm/legacy-mock-soup-allowlist.json` when its last mock is gone.
- Write a browser test only for behavior that needs a real browser: layout and scrolling, focus and pointer input, real workers, or a component wired to its hooks. Logic a component calls gets a unit test beside it (`*.logic.test.ts`). A browser test file spends seconds in CI loading its module graph before its first test runs; a unit test takes milliseconds.
- In review, ask for a missing test only when it would catch a real regression. Do not ask for one assertion per constant, label, or `switch` case. Flag a new test that breaks the rules above, and name the fix: fold it into the existing case or table, delete it, keep one layer, or move a browser test whose assertions would pass without rendering into a unit test.
- Backend behavior changes ship with focused tests for that behavior.
- Proof for a bug fix depends on the bug. Logic, data, state, and protocol bugs get a failing test first (the fewest that fail on `main` for that reason, in an existing case of the module's test file where one fits), then the fix. Purely visual bugs (spacing, colour, alignment, a layout shift) get before/after captures as their proof and no test: do not add UI tests for nitpicks, and do not ask for one in review when a capture already shows it. A server-only fix with no visible surface ships the test plus a short runtime transcript.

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

Scenarios are [e2e](https://www.npmjs.com/package/e2e) tests in [`scripts/scenarios`](../../scripts/scenarios) (`*.e2e.ts`) that drive the real app (server, HTTP and WebSocket, and a web browser, iOS simulator or Android emulator) with the free `Replay (dev)` agent. Use one as real-app proof for a bug fix a user can reproduce:

```sh
vp run scenarios --target web                                     # every web scenario
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main --target android   # a native scenario on Android
```

- One test per file: `WEB` from `./supaterm.ts`, or `IOS` or `NATIVE` (iOS and Android) from `./supaterm-mobile.ts`. Seed projects and threads with `supaterm.project` and `supaterm.thread` before `supaterm.open(...)` so the app does not land on first-run setup.
- In web scenarios, open the screen directly with `supaterm.open(thread)` or `supaterm.open("/settings/...")` unless the scenario exercises navigation.
- Assert only the behavior the bug breaks, and call `app.screenshot("label")` where it shows, so `scenarios:prove` pairs base and head captures. Never call `agent.act` or `agent.assert`: no model is configured.
- The app starts with a minimal environment (`PATH`, `HOME`, temp directory). Pass more with `SUPATERM_SCENARIO_INHERIT_ENV='VAR,PREFIX_*'`. Run one scenario run at a time per checkout, and never edit `scripts/e2e.config.ts` during a run: its workers reload it and stop.
- The `ios` and `android` targets exist only when `SUPATERM_SCENARIO_IOS_DEVICE` or `SUPATERM_SCENARIO_ANDROID_DEVICE` names a device (simulator UDID or name, emulator serial). A run reinstalls the dev app there and resets the iOS simulator's keychain, so give scenarios a simulator and an emulator of their own. The first run builds the dev client if `vp run mobile:install` has not cached it.
- `scenarios:prove` exits `0` only when the test fails on base and passes on head (`1` did not prove, `2` the app did not start, `3` the scenario stopped before its assertion). `--upload-command` takes any command that prints one URL per line for the captures it is given.
- Scenarios cannot cover the desktop shell and IPC, provider-specific protocol behavior (replay speaks generic ACP), or timing and performance regressions.

## Mobile device checks

Use a dedicated simulator or emulator. Open it in Supaterm's Device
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
On an ARM Android emulator pass `--abi arm64-v8a`. The layout check needs a visible software
keyboard. Start a fresh session if an earlier run activated a headless test keyboard.
For a remote device, pass `--host` with an address it can use to reach the checkout.

Use `mobile:e2e --list` to choose a generic viewport or a named device profile. A generic
viewport checks the current dimensions and leaves device settings alone. Named profiles
require `--seed` and a dedicated matching simulator or emulator. They change appearance,
text size, orientation and, on foldables, fold state. Tablet and foldable journeys change
layout again while Usage is open. Add `--record` to measure tab transitions. For a prepared
environment, omit `--seed` and use `--thread-title` with a disposable thread. Keep the report
private because screenshots and accessibility snapshots can include message text. Layout
failures block the run. Accessibility findings are advisory unless you pass `--strict-audit`.

Use `mobile:behavior --list` for the available cases. A control or regression guard that fails
or produces insufficient samples fails the run. Cases marked `bad` track known problems.
Use [mobile measurements](performance-regressions.md#mobile-measurements) to compare builds.

## Agent evaluations

When changing agent instructions or tool definitions, run `pnpm dry-run` from
[`evals`](../../evals/README.md) to check the fixtures and graders offline. Live runs use model
quota and require explicit configuration. CI runs the grader tests only.
