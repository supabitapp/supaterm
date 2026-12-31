# Testing

Rules for writing tests, and for asking for them in review.

## What to test

**Prove every fix.** Record a repro command, temporary test, [scenario](#scenarios), trace or
before/after captures in the PR's Verification section. Delete temporary tests before committing
unless they qualify below. A narrow fix can ship with zero new tests.

**Keep a test or table row only when both apply.**

1. It catches a realistic regression missed by types, schemas, lint and existing tests.
2. Ordinary users would hit it and we'd interrupt other work to fix it, or it protects security,
   permissions, secrets, data integrity, migrations, run completion, protocol correctness,
   git/worktree safety or a documented performance budget.

**Backend changes** to orchestration, persistence, auth, git/worktree safety or provider protocol
main flows ship with focused tests. Extend an existing case or table at the lowest layer that
fails on `main`. One representative caller covers a shared fix. A single bug rarely warrants a
new file.

- **Proof alone** covers cosmetic changes, copy, ordering, thresholds, focus and scroll-hide.
  Skip trivial guards, dev/CI scripts, smoke tests, mock or callback wiring, static prop checks,
  exotic encodings, harmless symlink swaps or races and rows repeating the same branch.
- **Client behavior across services** goes in a `*.story.ts` under
  [client stories](../../packages/client-runtime/stories). `Story.make` runs the client against
  in-memory hosts and platform storage. Keep protocol edges and pure projections beside the source.
- **No mocks in new tests** or Story helpers. Use real in-memory layers or pure logic. Avoid
  `vi.mock`, `vi.doMock` and `Layer.mock`. Remove a file from
  [the allowlist](../../oxlint-plugin-supaterm/legacy-mock-soup-allowlist.json) when its last mock
  is gone. In legacy `vi.mock` factories stub only needed exports. Spreading a real module can load
  the syntax highlighter or diff workers in every test that imports it.
- **Browser tests** must also require a real browser, such as a worker or critical hook integration.
  Each file pays a startup cost. Test pure logic nearby in `*.logic.test.ts`.
- **Reviewers** asking for a test must name the realistic future regression and why existing checks
  miss it. Never request tests for exotic edges, cosmetic/focus/threshold tweaks or optional review
  nits. Authors may decline optional coverage requests. Flag low-value additions with a concrete
  fix (delete, fold, deduplicate or move down a layer).

## Server test layout

Under [apps/server](../../apps/server), match the source filename and case for colocated unit and
boundary tests. Use PascalCase for shared fixtures and suites.

- Keep multi-step specs and `[#NNNN]` regressions together in `stories/<Domain>.story.ts`.
  `Story.make` drives commands and provider events through the worker, then asserts on persisted
  events or projections. Prefer it over new `*.integration.test.ts` files.
- Keep provider transcripts in `testkit/fixtures/` and suites in `replays/<Provider>.replay.test.ts`.
  [Testkit](../../apps/server/testkit) contains reusable harnesses, fixtures and the Story engine.
  Never put tests there.
- [CI](../../.github/workflows/ci.yml) runs the [wire and SQL benchmarks](../../apps/server/benchmarks).
  [Thread Transfer Report](../../.github/workflows/thread-transfer-report.yml) posts results on PRs.
  Run `vp run report:wire run --out /tmp/wire.json` for local wire checks.

## Waiting for work

Commands commit before side effects finish. Drain [the effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts)
with `OrchestrationEffectWorkerV2.drain`, await the persisted event or `Deferred`, or take from a
`Queue`. Never poll or sleep to wait for completion, including loops over `yieldNow`.

Use `TestClock.adjust` for time in `it.effect`. Reserve `it.live` for subprocess or network fixtures.
Assert events and counts. Never use elapsed time, retries or per-test timeouts. The project
timeout is the ceiling. Gate platform-specific tests with `skipIf` or `runIf`. Both `.skip` and
`.only` fail [lint](../../vite.config.ts).

## Web browser tests

In `*.browser.test.ts` or `*.browser.test.tsx`, use `await using screen = await render(...)` from
[render.tsx](../../apps/web/test/render.tsx). `supaterm/require-disposable-render` enforces this.
For whole-app tests, call `installFakeEnvironment(threads)` then
[`await using app = await openApp(path)`](../../apps/web/test/openApp.tsx).

- Resources dispose in reverse order. Acquire what the first render reads before mounting and what
  the test drives afterwards, so timers and spies release before unmount.
- A helper that waits or clicks after mounting must own the screen in an `AsyncDisposableStack`.
  Transfer ownership with `move()` only on success so a failed wait still unmounts.
- Reset shared mock state in `setup()` at each test's start. Never use lifecycle hooks
  (such as `beforeEach` or `afterEach`) or mutable state at module scope.
- Explain `router: false` in a one-line comment. Pass a fresh element to each `rerender`. Assert with
  `expect.element` or `vi.waitFor`, never `requestAnimationFrame` or `transitionend`.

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

Scenarios are [e2e](https://e2e.com/docs) tests in [`scripts/scenarios`](../../scripts/scenarios) (`*.e2e.ts`) that drive the real app (server, HTTP/WS, web browser, pooled iOS simulator or Android emulator) using the free `Replay (dev)` agent. Use one as real-app proof for a user-reproducible bug fix. [The runner](../../scripts/prove-scenario.ts) compares commits, with `HEAD` as the default head.

```sh
vp run scenarios                                                  # run all configured targets
vp run scenarios --target web                                     # every web scenario
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main
vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main --target android
```

- One test per file (`WEB` from `./supaterm.ts`, or `IOS` or `NATIVE` (iOS and Android) from `./supaterm-mobile.ts`). Seed a project with `supaterm.project` before `supaterm.open(...)` to bypass first-run setup. Use `supaterm.thread` for completed turns. For a pending approval or question on web, `supaterm.waitingThread` returns as soon as the server reports the request.
- In web scenarios, navigate directly with `supaterm.open(thread)` or `supaterm.open("/settings/...")` unless the scenario exercises sidebar navigation.
- Put `expect` assertions only on the behavior the bug breaks, and take `app.screenshot("label")` where the bug shows so `scenarios:prove` pairs base and head captures. Never call `agent.act` or `agent.assert` (no model is configured).
- The app starts with a minimal environment (`PATH`, `HOME`, temp directory). Pass more with `SUPATERM_SCENARIO_INHERIT_ENV='VAR,PREFIX_*'`. Run one scenario run at a time per checkout, and never edit `scripts/e2e.config.ts` during a run: its workers reload it and stop.
- The `ios` and `android` targets lease an iPhone 18 Pro and a Pixel 10 Pro from [Simlock](#mobile-device-checks). Without a pool, only explicitly configured native targets run. To use a dedicated device instead, set `SUPATERM_SCENARIO_IOS_DEVICE` (simulator UDID or name) or `SUPATERM_SCENARIO_ANDROID_DEVICE` (emulator serial); the scenario engine cannot drive it through this checkout's own device daemon, which refuses the engine's element references, so start an `agent-device` daemon of the Simlock pool's version with `--daemon-server-mode http` and name it in `AGENT_DEVICE_DAEMON_BASE_URL` and `AGENT_DEVICE_DAEMON_AUTH_TOKEN`, as the [Mobile Scenarios](../../.github/workflows/mobile-scenarios.yml) job does. A run reinstalls the dev app there and resets the iOS simulator's keychain, so give scenarios a simulator and an emulator of their own.
- `scenarios:prove` exits `0` only when the test fails on base and passes on head (`1` did not prove, `2` the app did not start, `3` the scenario stopped before its assertion). `--upload-command` takes any command that prints one URL per line for the captures it is given. If uploading fails, upload the local captures before posting the PR.
- [Web Scenarios](../../.github/workflows/scenarios.yml) runs on pull requests and pushes to `main`. All shards must pass to merge. A new commit cancels the previous run for that PR or branch.
- New web scenarios join the numbered shards automatically. Two tags isolate real waits. `scheduled-interval` waits for a scheduler tick and `sheet-timeout` waits for blocked worksheets to time out. Keep one worker per shard because the tests share a server. Check [CI timings](../operations/00_development.md#ci-timings) and Rust cache misses before adding runners.
- Desktop shell/IPC and provider-specific protocols need other proof because Replay speaks generic ACP. For timing regressions, [measure performance](./16_performance-regressions.md) before and after the change.

## Mobile device checks

`vp run mobile:e2e` checks layout. `vp run mobile:behavior` checks what the app does from its own state ([cases](../../scripts/mobile-behavior/README.md)). Both lease devices from a Simlock pool. With a local Simlock worker, run `simlock daemon start`; the runners read `~/.simlock/agent-device-profile.json`. For a remote pool, set `SIMLOCK_AGENT_DEVICE_URL` (`<gateway>/v1/agent-device`), `AGENT_DEVICE_DAEMON_AUTH_TOKEN` and `SUPATERM_SIMLOCK_HOST` (the address the devices use to reach this checkout). When the pool's Android emulators run on another architecture than this machine, set `SUPATERM_ANDROID_ABI` (`x86_64` or `arm64-v8a`) so the app is built for them.

To use a dedicated simulator or emulator instead, open it in Supaterm's Device panel and save the returned `agentDevice` object, including `command` and `targetArgs`, to a private JSON file outside the repository. The file belongs to that open session, so keep the session open until the command finishes. Pass it with `--device-target <file>`.

- The seeded layout run and the iOS behavior suite start an isolated server, Metro and a scripted provider, and remove their test connection on exit. Run one command per device at a time from the same checkout.
- Named device profiles (`mobile:e2e --list`) need `--seed` and a dedicated matching device, because they change its appearance, text size, orientation and fold state. A generic viewport leaves device settings alone.
- The layout check needs a visible software keyboard. Start a fresh session if an earlier run left a headless test keyboard active.
- Reports can hold message text in screenshots and accessibility snapshots. Keep them private.
- `mobile:e2e --help` lists the rest, such as `--abi arm64-v8a` for an ARM Android emulator and `--host` for a remote device.

Use [mobile switch metrics](./16_performance-regressions.md#mobile-switch-metrics) to compare builds.
