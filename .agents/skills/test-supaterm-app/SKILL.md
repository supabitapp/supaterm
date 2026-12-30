---
name: test-supaterm-app
description: Test Supaterm's web and desktop UI through its built-in Browser panel against isolated development state. Use for browser verification, browser pairing recovery, and test fixtures. Use test-supaterm-mobile for native mobile verification.
---

# Test Supaterm web and desktop

Use Supaterm's built-in Browser panel for verification. Follow the recovery steps
below before declaring it unavailable. Do not install or switch to another
automation system. For native mobile testing, use
[test-supaterm-mobile](../test-supaterm-mobile/SKILL.md).

## Start the app

Reuse this task's healthy dev server if it uses the checkout's isolated
`.supaterm` home. Otherwise run `vp run dev --home-dir .supaterm` from the repo
root and keep its terminal session. Read the actual ports and pairing URL from
the dev runner. Never serve from `~/.supaterm/userdata` or set `VITE_HTTP_URL`
or `VITE_WS_URL`.

Test with meaningful project and thread data. Read
[references/sqlite-fixtures.md](references/sqlite-fixtures.md) only when
inspecting or seeding SQLite. Stop the test server before direct fixture writes.

## Drive agent turns for free

Do not spend a paid model to see a turn render. `vp run dev` registers the
`Replay (dev)` provider, which replays recorded turns with simulated streaming
through the real adapter and orchestration. Its models are scenarios:
`showcase` covers thinking, a plan, tool calls, an approval, and markdown.
`worst-case` streams deep file paths, a long command, a long MCP tool name, and an
unbreakable URL and token, for layout checks against realistic worst-case data.
`typography` replies with every text kind Markdown renders: six heading levels,
inline styles, nested lists, quotes, alerts, code, a table, math, and footnotes.
Press `Ctrl+Alt+Shift+R` for a picker (GNOME takes that key for screen
recording), call `window.supatermDev.replay("showcase")`
with `preview_evaluate`, or run
`node apps/server/src/bin.ts thread start --base-dir .supaterm --provider devReplay --model showcase <project> "go"`.
When the test needs real provider behavior, use that provider's cheapest
model, such as Haiku for Claude or Luna for Codex.

## Use the Browser panel

Call `preview_status`. If no tab can be automated, call `preview_open`, including
when status reports `available: false` or `tabId: null`. Status can report
unavailable simply because no tab exists yet; opening a tab needs no user action.
Stop verification and explain the blocker only if the tools are absent or
`preview_open` reports unavailable or fails.

Use the startup pairing URL once unless it belongs to the user. Never open
the user's link. For a separate or replacement URL, run
`node apps/server/src/bin.ts pair --no-relay --base-dir .supaterm` from the same
repo root. Omitting `--base-dir` outside a linked worktree can pair the live
install. Use `preview_navigate` once per link, then `preview_snapshot` and
Supaterm's interaction tools in the same tab.

## Verify and retain

Exercise the affected flow and capture the state that proves it works. Actually
look at the rendered result and think as a user using the feature—check layout,
visual hierarchy, alignment, and end-to-end flow—and iterate on anything that
feels awkward or unfinished until you are satisfied before handing back. Keep
the server, state, and panel available while the user inspects or iterates.
An assistant turn ending is not teardown. Stop only processes you started,
using retained terminal sessions or captured PIDs.

For sharing, follow [Dev servers and test data](../../../AGENTS.md#dev-servers-and-test-data).
Keep other credentials out of screenshots, commits and replies.
