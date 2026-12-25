# Timeline renderer benchmark

This isolated page builds with the web client's production compiler. It uses generated conversations and the heavy dev replay fixture. No server, account or app data is required.

## Run

Use an Exact source build at `d6ce4089d5a1ed9532e382d28cd6fedf08e6dcb9` with `exact` on PATH. Follow the [toolchain setup](https://github.com/expo/exact/tree/d6ce4089d5a1ed9532e382d28cd6fedf08e6dcb9#install). Install the repository's pinned Chromium headless shell if needed. From the Supaterm root run

```sh
cd apps/web
SUPATERM_BUILT_DEV=1 vp build --config bench/exact-timeline/vite.config.ts
exact --static-web build "$PWD/bench/exact-timeline/contract" --embed --out "$PWD/node_modules/.timeline-bench/exact"
node_modules/.bin/playwright test --config bench/exact-timeline/playwright.config.ts
```

Each `TIMELINE` line is one fresh page. Group by mode, row count and renderer, then take medians across pages. Screenshots are in the output directory. Run with `-g '2000 heavy'` to isolate the table and code workload.

## Interpretation

- **current** mounts Supaterm's read-only timeline, including its projections, message controls and follow behavior. Deltas go directly into the streaming row's text atom. The other versions omit those controls and start with message strings.
- **lean** uses the same list library with simple rows. Plain replies are text. Rich replies use Supaterm's Markdown component.
- **exact** runs a compiled Contract list in a shadow root. Hidden inputs carry the initial history and the streaming reply. The delimiter and alternating roles only work for these fixtures.
- **hybrid** uses Exact for the list and prompts. A DOM observer puts named slots on mounted reply rows so React can render the same Markdown component as the lean version. This depends on generated markup. The adapter sends the internal `exact-retire` event before destroying the embed to release list subscriptions.

The fixture, router and modules load before the baseline. `opening.ready` measures elapsed milliseconds until the animation frame after the last message first intersects the viewport. Syntax highlighting can finish later. Heap figures are V8 bytes after forced collection. Subtract `base.heap` from `opened.heap` to isolate the first mount. The value excludes native and GPU memory.

`streamCost.task` and `scrollCost.task` measure Chromium main-thread task time in milliseconds. Streaming issues 60 updates, one per frame. Scrolling requests 60 upward moves, checks a background update and jumps to both ends. Inspect `seen` and `distance` because row heights and scroll corrections vary. Frame intervals include refresh pacing. `cycles` samples another 12 open/close cycles on the first large plain and Markdown pages. The bare lifecycle cases isolate the teardown behavior from React.
