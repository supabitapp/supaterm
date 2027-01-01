# Performance regression checks

One benchmark per surface, a CI gate on wire size, and a startup profiler:

| Checks                 | Run                               | Source                                                                                     |
| :--------------------- | :-------------------------------- | :----------------------------------------------------------------------------------------- |
| Server process         | `vp run report:server`            | [`scripts/metrics/server`](../../scripts/metrics/server)                                   |
| Web client             | `vp run report:client`            | [`scripts/metrics/web`](../../scripts/metrics/web)                                         |
| Mobile client          | `vp run mobile:metrics`           | [`scripts/metrics/mobile`](../../scripts/metrics/mobile)                                   |
| Wire transfer (RX+TX)  | `vp run report:wire`              | [`scripts/metrics/wire`](../../scripts/metrics/wire)                                       |
| Thread payload budgets | CI (`thread-transfer-report.yml`) | [`apps/server/benchmarks`](../../apps/server/benchmarks) `TransferBudget*`                 |
| Web startup chunks     | CI (`ci.yml` Build job)           | [`apps/web/scripts/verify-eager-chunks.ts`](../../apps/web/scripts/verify-eager-chunks.ts) |
| Cold start             | `vp run profile:startup`          | [`scripts/profile-startup.mjs`](../../scripts/profile-startup.mjs)                         |

The server, web and mobile benchmarks take `run`, `ab <checkoutA> <checkoutB>` and `compare`.
`--help` says what each case measures and which to trust for what. Isolated runs on a loaded machine
say nothing: compare refs with `ab` on one machine, which alternates them so drift lands on both
sides. Shared code lives in [`scripts/metrics/core`](../../scripts/metrics/core); a benchmark never
imports from another benchmark. For render counts in a running dev client, use
[`measure-renders.mts`](./13_mobile-development.md#measuring-renders).

## Wire and payload budgets

Run the wire report in both checkouts when changing wire schemas, RPC streaming, compression,
config, settings or shell sync, or client subscriptions. CI enforces the budgets in
[`apps/server/benchmarks`](../../apps/server/benchmarks) and
[`wireEfficiency.test.ts`](../../packages/client-runtime/benchmarks/wireEfficiency.test.ts), and
[`thread-transfer-report.yml`](../../.github/workflows/thread-transfer-report.yml) posts the result.

```sh
vp run report:wire run --out /tmp/before.json
# In the changed checkout
vp run report:wire run --out /tmp/after.json
vp run report:wire compare /tmp/before.json /tmp/after.json
```

Core wire invariants:

- **Bounded windows.** Cold opens, history pages and resume catch-ups bound bytes and rows before
  decoding full payloads, and exclude finished runs outside the active window.
- **Skipped rows are a gap, not a load.** A client that sends `detach` gets the page around an old
  entry and records the rows it skipped
  ([`threadHistoryMerge.ts`](../../packages/client-runtime/src/state/threadHistoryMerge.ts)). A cold
  open whose newest turn is longer than the window does the same for a client that accepts
  `historyGapCursor`. Only a timeline that draws gaps may ask (`TimelineHistoryGaps`). The server
  never detaches a thread that shows a fork's ancestry. Rows below a jump's gap can start mid-run,
  with their prompt unloaded.
- **No raw tool bodies on thread snapshots.** Raw command output, dynamic-tool result bodies, and
  inline file-change bodies are omitted at the wire boundary (diffs and explicit transcript exports
  fetch full data on demand).
- **Live command output bypasses orchestration events.** Adapters stream raw command output to
  [`CommandOutputHub`](../../apps/server/src/orchestration-v2/CommandOutputHub.ts) ahead of event
  ingestion, and clients subscribe only while a command row is expanded. Never route output deltas
  through `turn_item.updated`: a busy command would flood the event store and stall every thread.
- **Incremental shell sync.** Initial shells send active navigation rows only (omitting archived
  rows, idle subagents, and older done threads). Resumes send deltas rather than full snapshots,
  and find the changed rows with one indexed query over the gap, never by decoding its event
  payloads.

## Server process metrics

`report:server` measures CPU, wakeups, memory and first-request latency against a fake Anthropic API
and the real `claude` CLI.

- Steer server work by `working`: many worktree threads editing files with one client subscribed to
  all of them. Turns per minute that stay flat as threads are added mean the server is the
  bottleneck. `scaling` separates per-thread cost from fixed overhead.
- `--soak <minutes>` finds leaks only in code it drives, so give a new subsystem with long-lived
  state a part in its workload.
- Run it on macOS and Windows too, and on Linux with `--no-agent-scope`: systemd agent scopes hide
  per-process polling that other platforms run.
- Upper bounds no user hits daily run only with `--stress`. `--quick` shortens every window, and
  `compare` refuses to mix quick and full runs.

## Client switch metrics

`report:client` builds the web app for production, seeds a server with replayed threads and drives
Playwright's Chromium headless shell. Install that once per machine:
`node scripts/node_modules/playwright-core/cli.js install --only-shell chromium`.

- The harness, seed and replay agent come from the script, so an older checkout works as A. A case it
  cannot run is skipped and named.
- Samples from one page are not independent. `compare` takes each run's median as one sample, so it
  gates only with two or more runs a side, and refuses files whose workload differs.
- A first visit is the thread's first open in that page, so it is a separate metric from revisits.
  Paints under Event Timing's 16 ms threshold count as 16 ms.
- The Device case measures the empty state, because the harness has no device stream.
- `--loads thread,welcome` measures cold and cached page loads and catches bundle growth.
- `--soak <n>` runs in a second browser with V8's compiling tiers off, because warm-up reads as a
  leak. `*.census.json` says what dominates a panel's DOM.
- `--renders` counts React commits and component renders per step with a cause for each. Step and
  switch counts barely move between runs, so they catch what timing noise hides. Streaming-window
  counts vary, so trust them only across repeated runs or with `noise` floors. The probe slows
  commits, so compare renders runs only with each other. Names need `--unminified`.
- `--trace` splits each step into style, layout and JS by source file. A keyboard shortcut usually
  renders in a later task, so read its long tasks, not its input task.
- `noise <ab dirs of one checkout against itself> --out floors.json` measures each metric's own
  spread. Pass it to `compare` or `ab` with `--floors`, and calibrate per machine.

## Mobile switch metrics

`mobile:metrics` drives real taps, swipes and typing on
[mobile:behavior](../../scripts/mobile-behavior/README.md)'s stack. Start with
`vp run mobile:metrics run --cases switch-short,thread-row-settings` on a
[Simlock pool](./15_testing.md#mobile-device-checks). Use one device model, matching native
fingerprints and `--ab-rounds 2` or more, because each app launch's median is one sample.

- `--build dev` (default) gives representative commit and render counts and A/B differences, but not
  absolute times. `--build release` runs the production bundle on the same client, without commit
  times or `--renders`.
- Soak with `--build release` on iOS. Development tools retain objects and read as heap growth.
- `--device-target` takes the `command` and `targetArgs` from `device_open` for a
  [dedicated device session](./15_testing.md#mobile-device-checks), and `--device` its model label.
  The caller owns that session. An attached Android emulator takes `--platform android --build dev`
  and defaults to `fling-home`, which also counts missed frame deadlines natively.
- `fling-home` sends four swipes in one device command, so gaps between host commands do not dominate
  the frame sample. `scroll-home` scrolls the same populated list.
- In `beside-stream`, row refreshes on Home swamp the totals, so compare the components a change
  targets.
- `startup` runs alone and relaunches the app each round. Time it with `--build release`.
- Latency counts from the touch's end as JS sees it, so a busy JS thread hides part of the delay. A
  native menu item never reaches JS as a touch and counts from its handler, later than the finger.
- XCTest can snapshot the accessibility tree on the app's main thread around coordinate gestures,
  which delays UI frames even before touch-down. Discount simulator frame gaps there.
- Any streaming thread keeps Home committing and delays `settled`, so only `switch-working` streams.

## Persistence and background work invariants

- Event-store sequence cursors and startup recovery candidate selection must seek indexes rather
  than scan retained history or decode completed threads just to discover no work remains.
- A read that names a partial index with `INDEXED BY` fails to prepare once the query's predicate
  no longer implies the index's, and a downgraded build keeps its old read. To change such a
  predicate, add an index under a new name and leave the shipped one in place.
- Trace and provider logs must use asynchronous, serialized writes and rotation. Synchronous
  appends stall the server event loop on slow disks (especially Windows).
- Automatic thread completion must coalesce work per thread and ignore high-frequency
  transcript/tool-output deltas.

## Mobile looping animations

`apps/mobile/package.json` enables Reanimated's `DISABLE_COMMIT_PAUSING_MECHANISM` for iOS keyboard
avoidance without React Native's `preventShadowTreeCommitExhaustion`. Continuous Reanimated frames
(`withRepeat`) commit to the shadow tree every frame and can starve React's JS commits, freezing the
screen (or aborting in dev with `ShadowTree.cpp: assertion failed`). Use React Native's `Animated`
with `useNativeDriver: true` for looping animations that run beside heavy content (see
[`thread-work-log.tsx`](../../apps/mobile/src/features/threads/thread-work-log.tsx)).
