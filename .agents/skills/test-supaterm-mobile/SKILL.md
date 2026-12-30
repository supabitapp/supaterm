---
name: test-supaterm-mobile
description: Test Supaterm's native iOS and Android app through its Device panel and returned AgentDevice command. Use for mobile verification, native-client builds, Metro launch, and mobile pairing against isolated development state.
---

# Test Supaterm Mobile

## Open the device

Call `device_list`. Before leasing a remote device, prepare the build with
`vp run mobile:install <ios|android> --prepare` so the lease won't expire during
a build. Use the same Android ABI for preparation and installation (default
`x86_64`, or `--abi arm64-v8a` for ARM).

Call `device_open` with the selected host and device IDs. Supaterm boots the
device and shows its live stream in the Device panel. Follow the returned
`quickStart`. Store `agentDevice.command` in `agent_device_command` and all
`targetArgs` in the Bash array `agent_device_target_args`. Use both for each
operation. Inspect the screen with `device_screenshot`.

If Supaterm device tools or the selected device are unavailable, report the blocker
and stop verification. Do not install or switch to another automation system.

Prefer an existing simulator or emulator. Each one you create costs gigabytes, so
end its name with `__<worktree directory name>`, for example
`xcrun simctl create "relay__$(basename "$(git rev-parse --show-toplevel)")" <device-type>`.
When the thread is marked Done, the Clean Worktree action deletes those iOS
simulators and Android AVDs on its own machine. It skips a running Android
emulator, so close one you created with `device_close` and `shutdown: true` first.

## Use an isolated backend

Reuse this task's healthy backend if it uses the checkout's isolated
`.supaterm` home. Otherwise run `vp run dev --home-dir .supaterm` from the repo
root and keep its terminal session. Read the backend port from the dev runner.
Never serve from `~/.supaterm/userdata`. The Browser panel is optional.

Test with meaningful project and thread data. Read the shared
[SQLite fixture reference](../test-supaterm-app/references/sqlite-fixtures.md) only
when inspecting or seeding SQLite. Stop the test server before fixture writes.

## Install the client

From the checkout being tested on the selected device host, run:

```bash
vp run mobile:install <ios|android> <device-id>
```

Install before starting Metro unless the user prohibits installation. On a
local Android emulator use the running serial from `--serial` in `targetArgs`
(e.g. `emulator-5554`). Omit the device ID only with one booted device. The
installer reuses a matching native fingerprint or builds once on a cache miss
(5–15 minutes). Its JSON output names the log or the next command on failure.

For a cloud or remote host, run
`vp run mobile:install <ios|android> --agent-device <agentDevice.command>`
from the checkout where you opened the session. This installs the local build
through the session. Use `--abi arm64-v8a` for ARM Android. iOS builds need a
Mac with Xcode. Pass `--metro <url>` to open an existing Metro for this checkout.

## Launch and pair

Start `vp run dev:client` from `apps/mobile`, or reuse a healthy Metro belonging
to this checkout. Open its printed development-client URL with AgentDevice
`open com.supaterm.mobile.dev <url>` and all returned target arguments.
The device must be able to reach both Metro and the isolated backend.
Append `&disableAutoLaunch=1&disableFab=1` to the development-client URL query
when developer chrome would obscure screenshots or taps; the SDK 58 dev client
applies these preferences before the app loads.

From the repo root, pass the returned executable and target arguments to the
pairing helper. Keep credentials out of captures and replies.

```bash
.agents/skills/test-supaterm-mobile/scripts/pair-client.sh \
  <server-port> .supaterm <device-reachable-backend-origin> \
  "$agent_device_command" "${agent_device_target_args[@]}"
```

It issues a fresh credential and opens Supaterm Dev's existing pairing route
through AgentDevice. For a backend on the device host, use
`http://127.0.0.1:<server-port>` on iOS or `http://10.0.2.2:<server-port>`
on Android. For a remote backend, use its reachable origin.

## Verify

Confirm the intended projects appear, exercise the affected flow, and capture
evidence. Actually inspect the screenshots (`device_screenshot`) as a user using
the feature—check layout, visual hierarchy, touch ergonomics, and flow—and
iterate on anything that feels off until you are satisfied before handing back.
Retain the app and environment while iterating. At teardown, remove
the disposable connection, close the AgentDevice session, call `device_close`,
and stop only your backend and Metro processes.

## Accessibility audit

For mobile UI changes, run the local `mobile:audit` CLI on the touched screens
with the session's AgentDevice launcher:

```bash
vp run mobile:audit capture --platform <ios|android> --screen <name> \
  --out /tmp/mobile-audit/after --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"

# Compare against a base capture (exits non-zero on regressions):
vp run mobile:audit compare --before /tmp/mobile-audit/before \
  --after /tmp/mobile-audit/after --out /tmp/mobile-audit/diff \
  --fail-on-regression

# Or annotate a single capture when there is no baseline:
vp run mobile:audit report --dir /tmp/mobile-audit/after \
  --out /tmp/mobile-audit/report
```

Attach the generated `report.md` summary and annotated PNG(s) to your response
to the user (embedded by absolute file path) and to the PR description (uploaded
to GitHub; never commit generated audit artifacts).
