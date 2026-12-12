---
name: test-supaterm-mobile
description: Test Supaterm's native iOS and Android app through its Device panel and returned AgentDevice command. Use for mobile verification, native-client builds, Metro launch, and mobile pairing against isolated development state.
---

# Test Supaterm Mobile

## Open the device

Call `device_list`. Honor a requested host or device. Otherwise reuse a matching
device open in this thread. For a new target, follow `selectionHint` and prefer
an unbooted Simlock simulator or emulator, then an existing local one.

Before taking a Simlock lease, run `vp run mobile:install <ios|android> --prepare`
to keep build time off the lease. On Android, use the same ABI for preparation
and installation (`--abi arm64-v8a` for ARM, default `x86_64`).

Call `device_open` with the selected host and device IDs.
Supaterm boots the device and shows its live stream in the Device panel. Follow its
returned `quickStart`, using the exact `agentDevice.command` and all `targetArgs`
on every operation. Use `device_screenshot` to inspect the screen.

If Supaterm device tools or the selected device are unavailable, report the blocker
and stop verification. Do not install or switch to another automation system.

If you need to create a local simulator or emulator, end its name with
`__<worktree directory name>`, for example
`xcrun simctl create "relay__$(basename "$(git rev-parse --show-toplevel)")" <device-type>`.
When the thread is marked Done, the Clean Worktree action deletes those iOS
simulators and Android AVDs on its own machine. It skips a running Android
emulator, so close one you created with `device_close` and `shutdown: true` first.

## Use an isolated backend

Reuse this task's healthy backend. Otherwise run `vp run dev` from the
repository root, retain its terminal session, and read the actual backend port
from the dev-runner output. For a remote pool on a trusted network, use
`vp run dev --host 0.0.0.0` and the machine's device-reachable address for both
the backend and Metro. Use the worktree's ignored `.supaterm` state. Never run
against `~/.supaterm/userdata`. The Browser panel is not required for this workflow.

Test with meaningful project and thread data. Read the shared
[SQLite fixture reference](../test-supaterm-app/references/sqlite-fixtures.md) only
when inspecting or seeding SQLite. Stop the test server before fixture writes.

## Launch Supaterm Dev

For a local simulator or emulator, run from the checkout being tested:

```bash
vp run mobile:install <ios|android> <device-id>
```

This installs the dev client for the checkout's native fingerprint: from the
device or the local cache in seconds, building once only when this machine
has not built that fingerprint yet (5-15 minutes, logged to the file it
names). The device id may be omitted when exactly one device is booted. It
prints one JSON line; on failure it names the next command. Mobile verification
includes that step unless the user prohibits it.

For a Simlock lease or another cloud or remote device, run
`vp run mobile:install <ios|android> --agent-device <agentDevice.command>` from
this checkout instead. It installs this machine's cached build through that
session, building it here first on a cache miss (`--abi arm64-v8a` for an ARM
Android device; `--metro <url>` also opens it against Metro). iOS builds need a
Mac with Xcode.

Start `vp run dev:client` from `apps/mobile`, or reuse a healthy Metro belonging
to this checkout. Open its printed development-client URL with AgentDevice
`open com.supaterm.mobile.dev <url>` and all returned target arguments.
The device must be able to reach both Metro and the isolated backend.
Append `&disableAutoLaunch=1&disableFab=1` to the development-client URL query
when developer chrome would obscure screenshots or taps; the SDK 58 dev client
applies these preferences before the app loads.

## Pair and verify

Use the helper from the repository root, with the returned executable and target
arguments stored in `agent_device_command` and the Bash array
`agent_device_target_args`:

```bash
.agents/skills/test-supaterm-mobile/scripts/pair-client.sh \
  <server-port> <base-dir> <device-reachable-backend-origin> \
  "$agent_device_command" "${agent_device_target_args[@]}"
```

It issues a fresh credential and opens Supaterm Dev's existing pairing route
through AgentDevice. For a backend on the device host, use
`http://127.0.0.1:<server-port>` on iOS or `http://10.0.2.2:<server-port>`
on Android. For a remote backend, use its reachable origin.

Confirm the intended projects appear, exercise the affected flow, and capture
evidence. Retain the app and environment while iterating. At teardown, remove
the disposable connection, close the AgentDevice session, call `device_close`
(with `shutdown: true` to release a Simlock lease), and stop only your backend
and Metro processes.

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
