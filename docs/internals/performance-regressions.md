# Performance regression checks

One benchmark per surface, a CI gate on wire size, and a startup profiler:

| Checks                     | Run                               | Source                                                                                     |
| :------------------------- | :-------------------------------- | :----------------------------------------------------------------------------------------- |
| Server process             | `vp run report:server`            | [`scripts/metrics/server`](../../scripts/metrics/server)                                   |
| Web client                 | `vp run report:client`            | [`scripts/metrics/web`](../../scripts/metrics/web)                                         |
| Mobile client              | `vp run mobile:metrics`           | [`scripts/metrics/mobile`](../../scripts/metrics/mobile)                                   |
| Traffic in both directions | `vp run report:wire`              | [`scripts/metrics/wire`](../../scripts/metrics/wire)                                       |
| Thread payload budgets     | CI (`thread-transfer-report.yml`) | [`apps/server/benchmarks`](../../apps/server/benchmarks) `TransferBudget*`                 |
| Web startup chunks         | CI (`ci.yml` Build job)           | [`apps/web/scripts/verify-eager-chunks.ts`](../../apps/web/scripts/verify-eager-chunks.ts) |
| Cold start                 | `vp run profile:startup`          | [`scripts/profile-startup.mjs`](../../scripts/profile-startup.mjs)                         |

The server, web and mobile benchmarks take `run`, `ab <checkoutA> <checkoutB>` and `compare`, and `--help` says what
each case measures. Isolated runs on a loaded machine say nothing: compare refs with `ab` on one
machine, which alternates them (A B, then B A) so drift lands on both sides.

[`scripts/metrics/core`](../../scripts/metrics/core) is what the benchmarks share: the alternating
rounds, the machine watcher that warns when other processes competed with a run, the bootstrap
comparison and A/A noise floors, the fake GitHub, and the 40-file branch the web and mobile runs seed. A
benchmark imports shared code from `core`, never from another benchmark. Mobile render counts
come from [`measure-renders.mts`](mobile-development.md#measuring-renders).

## Wire and payload budgets

Run `vp run report:wire run --out <path>` before and after changing RPCs, compression or
subscription behavior. Use `vp run report:wire compare <before> <after>` to see where traffic
changed. The server measures bytes sent and received through real handlers. The client measures
how often it subscribes, prefetches, acknowledges and refetches. CI enforces each set of limits
when its suite runs and includes the available measurements in the PR transfer report.

The v2 checks pin these invariants:

- Cold opens and history pages stop at about 1 MiB of encoded rows. A window that holds a user
  turn also stops at 10 user turns (20 on older pages) or 500 rows, so ordinary turns stay whole.
  Any other window, including the inside of one turn longer than 500 rows, stops at 75 rows. The
  snapshot query applies the same rule before it decodes payloads. Clients can opt into deferring
  large work groups until expansion. Messages and items outside those groups remain in normal
  history paging. Required control records, including interrupt requests and background work
  still running from before the window, and the at-least-one-row rule can exceed the byte target;
  it is not a hard cap.
- The bounded snapshot does not retain the full duplicate conversation-message table. Messages of
  a run that is still in progress are the exception: all of them accompany the window.
- Older activity is fetched in bounded HTTP pages and merged without disturbing the live scroll
  window.
- A jump far back leaves a gap. Reaching an old entry by loading every row after it costs seconds
  on a long thread, so a client that sends `detach` gets the page around the entry and records the
  rows it skipped as a gap
  ([`threadHistoryMerge.ts`](../../packages/client-runtime/src/state/threadHistoryMerge.ts)). A
  cold open whose newest turn is longer than the window does the same for a client that accepts
  `historyGapCursor`: it gets the turn's prompt, a gap, and the turn's latest rows. Only a timeline
  that draws gaps may ask: the web chat view and the mobile thread feed do. Pages beside a gap are
  placed by turn-item ordinal, so the server never detaches a thread that shows a fork's ancestry.
  Rows below a jump's gap can start mid-run, with their prompt unloaded.
- Clients with confirmed history paging opt into socket snapshot fallbacks that use the same
  bounded recent-history window and carry the cursor needed to fetch older history. Older clients
  and WebSocket-only starts retain the compatible full-snapshot fallback.
- Snapshot queries bound timeline reads per fork ancestor, not total rows: dependency and
  control records still accompany the window. Smaller socket frames alone do not establish a
  whole-server memory reduction.
- Resume catch-up checks the original 1 MiB persisted-payload budget before decoding, then
  replays at most 128 thread events and 1 MiB of projected event JSON before falling back to a
  snapshot. Raw JSON bytes are not a heap-memory cap. Raising this budget merely because output
  projects small can increase server allocations on repeated large tool updates.
- Raw command output, dynamic-tool result bodies, and inline file-change bodies are omitted at
  the wire boundary, including small outputs. Explicit failure flags and bounded result IDs
  preserve status and grouped action counts without shipping those bodies. Reasoning text,
  command lines, and search results ship when their work group loads. Subagent prompts and results
  and checkpoint control records still accompany the initial window.
  Persisted events remain complete; the existing diff endpoints still provide file content when
  requested.
  Explicit cross-environment transcript exports preserve full tool bodies so the destination
  agent can read the context. The export rejects timeline JSON above the file attachment limit
  before sending it, and before decoding any row when the tool output text alone is over that
  limit; the client still applies its attachment limit to the complete file.
- Live command output reaches a client only through `orchestration.subscribeCommandOutput`, which
  an expanded command row opens and closes with itself. Raw output deltas are never orchestration
  events: adapters send them to the
  [command output hub](../../apps/server/src/orchestration-v2/CommandOutputHub.ts) ahead of
  ingestion, which keeps one bounded tail per running command and throttles each subscriber. Do not
  route output deltas through `turn_item.updated`: a busy command would flood the event store and
  block ingestion for every other thread.
- The initial shell contains active navigation rows only. Archived rows use the dedicated archive
  query, and transcript message bodies stay in thread detail regardless of message size.
- Shell resume sends deltas plus compact repository-enrichment metadata, not another full project
  and thread snapshot. It finds changed aggregates with one grouped query over a covering index,
  never by decoding the event payloads in the gap. A cursor at the head sequence always resumes,
  so a client that just loaded the HTTP snapshot never downloads it again over the socket. That
  client also names the snapshot's project identities, and a server whose identities did not
  change since resends only the roots that resolved to no identity.
- Auto, steer, and restart sends resolve delivery from authoritative state inside the
  server's per-thread dispatch lock. Model selection also dispatches without first fetching a
  full thread projection when the server advertises support. Older servers retain
  projection-based validation. Explicit start sends already skipped that read, so this saving
  does not apply to every client send path.

When changing projection schemas, paging, shell synchronization, or thread state, run the transfer
budget test and the tests beside the code you touch, alongside `vp run check <paths>` and a
real-client pass on every affected surface. The transport performance fixtures validate contract encoding and compare pre-compression RPC JSON
for the same synthetic workload, preserving historical application-object counts separately.
These are neither compressed WebSocket captures nor measurements of server RSS, and command
fixtures exclude unrelated settings calls and subscription events. Payload budgets belong in
these tests so regressions fail locally. The transfer budget integration test
(`apps/server/benchmarks/transferBudgetV2.integration.test.ts`) sends the opt-ins current clients
send. Its opt-in objects are typed `Required` against the contracts, so an opt-in added to a
contract fails typecheck until the test sends it; give a fixture the data the opt-in saves. The
test caps decoded bytes and rows for a 900-row agent turn in both states: while the turn runs (the
bounded snapshot and one older page) and after it finishes (the deferred cold open over HTTP and
over the socket alone, and the first page of its deferred work). It caps the socket bytes of three
resumes that must not send a snapshot: a thread after one ordinary turn, an idle thread, and a
shell cursor the server cannot replay. It caps the cold-connect shell for a sidebar of done
threads and idle subagents, and the subscription a client opens from that snapshot with its
project identities. It caps both answers of the HTTP shell route to a client that holds rows and
names their cursor: the few bytes that keep them, and the snapshot that replaces rows the server
cannot replay. It also caps the bytes and the node, subagent, plan, provider turn and checkpoint
counts of the bounded snapshot for a thread of 40 finished runs behind one working run, so
finished runs cannot ride along with a window. The working run has a ready context handoff, so its
history cannot ride along either.

CI prints every row in the job summary. The pull request comment compares the budgeted rows with
`main`, lists the rows that changed or failed, and names each ceiling a pull request raises. A row
added to `scenarioRows` in `TransferBudgetReport.integration.ts` reaches the pass/fail check, the
summary and the comment.

The server config has its own budget in `apps/server/src/ws.test.ts`. A client that asks for
catalog digests and status deltas gets the provider list of its first config in under 1 KiB, for a
provider with 250 slash commands and 200 skills. The lists load with the first cwd snapshot, and a
machine refresh sends back an empty provider list.

## Server process metrics

`node scripts/metrics/server/server-metrics.ts run --out <file>` starts a checkout's server
against throwaway state, a fake Anthropic API and the real `claude` CLI, and records server CPU,
wakeups, RSS and heap at rest, with quiet Claude threads and with 5 streaming, plus how long a new
thread takes to reach the API. Only the server process is measured.

- Compare refs with `ab <checkoutA> <checkoutB>`, not with two files from different times. It
  alternates the two on one machine, and `compare` flags a metric only when the bootstrap interval
  of the median difference clears both the threshold and the noise floor. Single runs on a busy
  machine differ by more than most regressions.
- Read per-thread cost from `scaling`, a fit over 5 to 20 open threads. It separates what each
  open thread costs from the fixed cost of the server, which the absolute numbers mix.
- `--soak <minutes>` reports heap and RSS slopes in MB per hour and the constructors that grew.
  A rising heap floor is a leak; a high but flat one is not. A leak only shows in code the soak
  drives, so give a new subsystem with long-lived state a part in its workload.
- Measure server work with `working`: many worktree threads editing files at once with one client
  subscribed to all of them. Turns per minute that stay flat as threads are added mean the
  server, not the agents, is the bottleneck.
- Upper bounds no user hits daily, such as 20 clients reconnecting at once, run only with
  `--stress`; the default reconnect is a user's 3 devices holding 10 threads each.
- `--quick` shortens every window for a per-PR or nightly check; `compare` refuses to mix quick
  and full runs. `--help` says which scenario to trust for what.
- The quiet and streaming windows save a CPU and an allocation profile, so a regression comes with
  the functions that cost it.

Run it on macOS and Windows too, and on Linux with `--no-agent-scope`. Only Linux has agent
scopes, so other platforms take per-process paths a Linux server with a systemd user manager never
runs. A one-second `ps -A` poll per Claude session cost 0.1.11 about 18% of a core with 20 open
threads on macOS and went unnoticed on Linux.

## Client switch metrics

`report:client` builds the web app for production, seeds a server with replayed threads (no paid
model), a large diff, a pull request on a fake GitHub and a local page, and drives headless Chromium
like a person. `--help` lists the cases and groups `--cases` takes. It launches Playwright's
Chromium headless shell, which installing dependencies does not download; install it once per
machine for the pinned `playwright-core` with `node scripts/node_modules/playwright-core/cli.js
install --only-shell chromium`.

- The harness, seed and replay agent come from the script, so an older checkout works as A; a case
  it cannot run is skipped and named. `compare` refuses files whose workload (cases, rounds, long
  thread length) differs, and takes each run's median as one sample: samples from one page are not
  independent, so it gates only with 2+ runs a side.
- `--loads thread,welcome` measures cold and cached page loads. Compare script counts and
  unpacked KiB to catch bundle growth. Use `--loads none` to skip page loads.
- **Switches** are sidebar clicks from a small hub thread. A case's first visit and its revisits
  are separate metrics, since a first visit is the thread's first open in that page. Paints under
  Event Timing's 16 ms threshold count as 16 ms.
- The Device surface has no device stream in the harness, so its case measures the empty state, not
  a streaming device. Panel cases also record the open surface's DOM size, which is deterministic;
  `*.census.json` in the artifacts says what dominates it.
- Memory (heap and DOM after GC) is sampled on load, after the first visits, and after every
  measured round has run, not per switch. Renderer CPU is sampled while the working thread streams
  its replayed turn; a window the turn ended before or during is skipped and named. `--soak <n>` repeats every
  case n times and fits heap, DOM and listener growth per iteration over the soak's later half. It
  runs in a second browser with V8's compiling tiers off: compiled code keeps growing for dozens of
  iterations as more functions get hot, which reads as a leak when it is only warm-up.

`--renders` counts React commits and component renders per step, the subtrees React bailed out
of not counted, with the top components and a cause per render (`mount`, `state#<hook slot>`,
`props:<changed keys>`, `parent-same-props<-Parent`, `context`). It also counts them in the two
streaming windows, where nothing is clicked or typed; their CPU then includes the probe, so
`compare` leaves it out. Step and switch counts barely move between runs, so `compare` gates on
them and they catch what timing noise hides. A window's count follows how many of the replay's
bursts it catches, which varies run to run; `compare` gates on it all the same, so trust it only
across repeated runs or with `noise` floors.
The probe slows commits, so compare renders runs with renders runs. Names need `--unminified`;
`--slot-diff A,B` diffs those components' changed hook slots into `renders.ndjson`.

`--trace` traces one extra round with a CPU profile and maps it through the build's sourcemaps.
Per step, the task that ran its input splits into forced style and layout (top call sites at the
end) and JS: self time by package, then inclusive time by source file and by library, each counted
once per sample, since summing nested frames counts a library many times. Long tasks before the
step settled follow with their top sources. A keyboard shortcut usually renders in a later task,
so read its long tasks, not its input task.

`noise <ab dirs of one checkout against itself> --out floors.json` measures each metric's A/A
spread and writes a floor per metric, and which are too noisy to gate on; pass it to `compare` or
`ab` with `--floors`. Calibrate per machine; without floors, defaults apply.

## Mobile switch metrics

`mobile:metrics` is the mobile counterpart of `report:client`, built on [mobile:behavior](../../scripts/mobile-behavior/README.md)'s stack: a
Simlock iOS simulator, a server whose only provider is the scripted `evalbot`, a Metro serving the
checkout with the behavior probe, and the shared 40-file branch with its pull request on the
fake GitHub. Every step is a real tap, swipe or typed string through agent-device inside a
probe window that records the app's touches, React commits, the commit that first shows the target
thread's rows, composer keys, and JS and UI frames.

Start with `vp run mobile:metrics run --cases switch-short,thread-row-settings` on a [Simlock pool](testing.md#mobile-device-checks).

- The pool installs only the dev client. `--build dev` (default) runs the development bundle:
  commit and render counts (`--renders`) and A/B differences are representative, absolute times
  are not. `--build release` runs the production bundle as `hermesc -O` bytecode on that same
  client ([release-bytecode.ts](../../scripts/mobile-behavior/release-bytecode.ts)), with the
  probe kept by its env flag rather than `__DEV__`. It has no commit ms (React's profiling
  fields), no `--renders`, and minified component names in soak retention.
- `--device-target` takes the `command` and `targetArgs` returned by `device_open` for a
  [dedicated device session](testing.md#mobile-device-checks). The runner installs the
  checkout's dev client. Use the same model and native fingerprint for both checkouts.
  `--device` sets the label for comparing runs on the same device. The caller owns the
  device session. An attached Android emulator takes `--platform android --build dev` and defaults
  to `fling-home`, which also measures rendered-frame deadline misses from Android's native
  counters. On an ARM Android emulator pass `--abi arm64-v8a`. `UI dropped %` estimates dropped frames from Reanimated UI-worklet callbacks.
- `scroll-home` seeds 60 additional chats and measures scrolling the populated list. `fling-home`
  uses the same fixture and sends four swipes in one device command, so gaps between host
  commands do not dominate the frame sample. It checks that the visible rows advanced.
- `startup` (opt-in, on its own) relaunches the app each round (a JS reload in a dev build) and
  reports milestones from the probe's load: index imports, early startup, App module, navigation
  ready, Home rows laid out and the splash hidden. The dev build adds module counts per milestone
  and a breakdown by package. Time it with `--build release`.
- `compare` gates like the web one: each app launch's median is one sample, so gate only with `--ab-rounds 2` or more, on one
  simulator model. `noise` calibrates floors from A/A runs.
- Latency counts from the touch's end as JS sees it, so a JS thread too busy to take the touch
  hides part of the delay. A tap on a native menu item (the Git controls' Review changes, the
  list switcher's Issues) never reaches JS as a touch, so it counts from the item's JS handler,
  which the shared `Menu` and native header menu report to the probe: later than the finger.
- iOS XCTest can snapshot the accessibility tree around coordinate gestures. Those snapshots run on
  the app's main thread and can delay UI frame callbacks even before touch-down. Disabling
  post-gesture stabilization reduces this overhead, and Instruments stacks can identify the
  snapshots that remain. Treat simulator frame gaps around automated gestures accordingly.
- A side chat is seeded with one exchange, since an empty one shows a placeholder rather than a
  timeline and would never count as content.
- `--soak <n>` repeats `switch-short` and `switch-long` and samples the Hermes heap after each
  one, with growth per iteration after warm-up and per case. Each sample follows a full
  Hermes `gc()` when available. Soak with `--build release` on iOS. Development tools retain
  objects and can distort heap growth.
- `settled` is the last measured commit. The probe waits for a second of quiet or 1,200 ms
  after the target thread's rows appear. Any streaming thread keeps Home committing, so only
  `switch-working` streams, and it stops its thread when done.

## Event store and startup

Sequence cursors must seek an index rather than scan retained history. The application sequence
index contains project events and v2 thread events; the per-thread sequence index contains only v2
thread events. Legacy-only and unknown threads must return zero without scanning other threads.
Catch-up queries keep sequence ranges and optional thread or command predicates indexable.

Startup selects recovery candidates from current projection state before reading full thread
projections. Candidate selection includes queued runs, pending runtime requests, live provider
sessions, background work, and unfinished delegated deliveries. Archived threads still participate
where recovery requires them. Completed thread history is not loaded merely to discover that no
work remains.

Projection verification decodes canonical rows in bounded pages, including shared provider records
and fork ancestry. Rebuild replays event pages through a fixed sequence within its transaction;
it must not collect the entire event log before projecting it.

The focused regression coverage lives in `OrchestrationEventStore.sequence.test.ts`,
`ProjectionRecovery.test.ts`, and the provider runtime recovery tests under `apps/server/src`.

## Background work and navigation

The thread completion worker reads active, unpinned threads without explicit done overrides from
`ProjectionStore.getAutoMarkDoneCandidates`. It reads the latest run and user-message timestamps,
rejects active runs and pending requests, and checks background work using the same derivation as
the shell. It does not load archived histories, fork ancestry, transcript counts, or provider
sessions. The orchestrator still validates the current thread before marking it done.

Read receipts use `ProjectionStore.getThread` to load only canonical thread metadata. A visit
advances `lastVisitedAt` monotonically without changing `updatedAt` or decoding history. Shell
queries read item counts from a per-thread, per-run table that turn-item triggers keep exact, and
use a partial index for nonterminal background items, including idle items. Latest user-message
reads use an index ordered by update time.

A projection read that orders messages by their first user or assistant turn item groups those
items by `$.messageId` through a partial index on that expression (migration 020), so it does not
parse every message item's payload; the index's expression and `WHERE` must stay identical to the
query's. Migration 020 scans the turn-item table once on first start; a message item whose payload
is not valid JSON is left out of the index. Each message-item write re-parses the old and new
payload for the index, so its cost grows with the payload.

A read that names a partial index with `INDEXED BY` fails to prepare when the index's predicate
no longer implies the query's, and released builds keep their read after a downgrade. To change
such a predicate, create an index under a new name and leave the shipped one in place, as
migration 036 does for remote tasks.

Command palette results keep live VCS and linked pull-request queries leased to the visible
viewport, including a small overscan region. Cached badges remain available while leases are
released. Local Git status reads skip divergence calculations; callers that need ahead/behind
counts keep the full status path. Cached fetch failures share the existing backoff and log only
the actual failed attempt. Unchanged desktop environment bootstrap reads retain their array
identity so polling does not invalidate subscribers.

Local trace records and provider event logs use asynchronous, serialized file writes and rotation.
Batching synchronous appends still stalls the server event loop on slow storage, especially on
Windows. While a trace write is slow, producers keep up to one trace file of records, so the spans
that time a stall survive it; records drop only while the disk stays stuck. Provider logging
retains backpressure. Shutdown drains accepted writes before closing their scope.

Relay awareness queues one pending publication per thread and retains a follow-up when the thread
changes during a send. Transcript deltas and tool output do not enqueue awareness work. Run,
request, and relevant thread metadata events do. Configuration is checked before shell reads, and
connection changes invalidate published identities so relinking can publish unchanged state.
Failed publications retry the latest state up to five times with exponential delays. A new
relevant event resets the budget; successful publication, disabling, or unlinking cancels retries.
After the budget is exhausted, publication waits for another relevant event instead of generating
continuous traffic during an outage.

Focused coverage: `ProjectionDone.test.ts`, `ThreadDoneService.test.ts`,
`runtimeLayer.test.ts`, `GitVcsDriverCore.test.ts`, and `desktopLocal.test.ts`.

## Mobile looping animations

`apps/mobile/package.json` sets Reanimated's `DISABLE_COMMIT_PAUSING_MECHANISM` so keyboard avoiding
animates on iOS. Reanimated documents that flag as safe only alongside React Native's
`preventShadowTreeCommitExhaustion`, which defaults to off and needs React Native built from source,
so our builds run without it. Reanimated commits each animation frame to the shadow tree, and
without commit pausing those commits can starve React's: the JS thread keeps retrying its commit,
the screen freezes, and back does nothing. Release builds retry forever; dev builds abort with
`ShadowTree.cpp: assertion failed (attempts < 1024)`. Looping animations that stay on screen while
heavy content renders should use React Native's `Animated` with `useNativeDriver: true`, which
updates views without commits, not Reanimated's `withRepeat`. The running-thread shimmer in
`thread-work-log.tsx` is the example.
