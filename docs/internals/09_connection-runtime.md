# Connection runtime

Web, desktop, and mobile share one connection owner per environment in `packages/client-runtime`.
Platform code supplies storage, credentials, network signals, and lifecycle events. Keeping retry and
session ownership here prevents competing reconnect loops.

## One transport retry owner

- Only the [supervisor](../../packages/client-runtime/src/connection/supervisor.ts) retries
  transport. Endpoint resolution and opening an RPC session are single attempts. Transient
  failures back off with jitter, and a short-lived connection does not reset the backoff. Offline
  and auth failures wait for an explicit wakeup. A return to the app or a new network starts the
  backoff over, because the first attempt can fail while a VPN is still coming up. No signal
  reports a host becoming reachable while the network interface stays up, so the cap, which
  matches the host's relay reconnect cap, bounds how long a client sits idle. Jitter keeps clients
  of a restarted server from reconnecting together.
- Connect a better route beside the live session, which ends only once the new one is ready. That
  makes it safe to reconnect over the last working route first, whatever the saved order. The saved
  order leads again once the user changes it, and while an SSH route sits above the last one,
  because no check can find an SSH route to move back to.
- Within one attempt, a route that has not connected after a few seconds gets the next one started
  beside it. Once every route has had its turn, those that failed are checked again while others are
  pending, because a VPN or host can come up in the meantime. SSH is the exception: it waits for
  earlier routes to finish, and later routes wait for it.
- Foregrounding, network changes, explicit retries, offline reports and an unanswered request probe
  the session first. OS offline reports are often wrong, especially for loopback. Only a failed
  probe replaces the socket, with two exceptions on direct routes. A socket that died during
  suspension can give no close event, so after a long mobile suspension a replacement races the
  probe. A socket usually goes with its network, so a network change or a return online dials a
  replacement at once, and the old session stays until the new one is ready. After a mobile resume
  or a network change, a relay route starts one only at the quick probe deadline, and the old socket
  can still win until the standard deadline, because a live relay socket can answer that late. An SSH
  route never does, because its tunnel costs too much to open on speculation. Desktop takes system
  wake from Electron's power monitor, because the window can stay visible across sleep.
- On an [Encrypted Relay](./06_encrypted-relay.md) route, those probes wait for the WebSocket itself.
  The tunnel carries HTTP on separate streams, so it can answer HTTP while WebSocket replies are
  delayed.
- On phones, reconnects stop soon after the app goes to the background, where they only cost battery
  and data. A move to a better route still goes through. Background work that needs an environment,
  such as an unsent message, names it with
  [`setBackgroundUse`](../../packages/client-runtime/src/connection/backgroundUse.ts).
- React Native's timers stop on Android in the background, and on iOS once it suspends the app. Send
  anything that must reach a host as the app backgrounds from the AppState event, not behind a timer.
- The [registry](../../packages/client-runtime/src/connection/registry.ts) keeps the registration and
  cached projections through an involuntary disconnect. Explicit removal clears credentials, caches
  and drafts. A [fleet](./19_fleet.md#deciding-who-is-in) computer that loses access leaves the list
  at once with everything saved kept aside, because a later record can bring it back.
- A fleet route gets its token on demand, by proving the app's key to the host, and replaces one the
  host refuses once per attempt. A warm connect asks for nothing extra.

## Protocol version gate

Clients and servers must agree on `ORCHESTRATION_PROTOCOL_VERSION`. The `/ws` route rejects a
mismatch with HTTP 426 before any RPC or auth work, and the client checks the environment descriptor
([`compatibility.ts`](../../packages/client-runtime/src/connection/compatibility.ts)). Either side
names the machine to update. The client decodes the descriptor before comparing, so a descriptor
change must stay decodable by older clients, or they show a generic error instead.

## HTTP authorization vs. socket lifetime

RPC sockets authenticate at upgrade, while HTTP requests pull current credentials from the
[authorization service](../../packages/client-runtime/src/authorization/service.ts). Never tear down a
healthy socket because an HTTP refresh failed. The server closes a socket when its session is revoked
or expires, and an open socket [renews a pairing-link session](./04_environment-auth.md#scoped-sessions-and-delegation).
Session listings keep connected sessions after their credential expires so they stay manageable.

## Transport health and data freshness are separate

- An open socket does not mean the environment is usable. Shell and thread subscriptions keep their
  own sync state. Never label a failed subscription "reconnecting" when the transport is healthy.
- Cached projections stay readable offline, but must never imply a live connection or overwrite newer
  live data on reconnect.
- The desktop page can [open on saved projects](../../apps/web/src/earlyDesktopStart.ts) before its
  local server answers. Only the boot screen shows database work, so the page goes back to it when
  that work starts.
- **Shell snapshots are intentionally partial.** Servers omit idle subagent children and older done
  threads, so a missing row never proves a thread is deleted. Verify with the family or server before
  deleting data or worktrees. A `thread.removed` item proves it only when marked `deleted`, because
  archiving sends one too.
- **Ancestors come first.** Clients commit a cursor after each delta, so the shell stream sends a live
  child only after every row on its walk to a listed ancestor. When it cannot show that the client
  holds that chain, it sends an authoritative snapshot instead. A resumed stream trusts only the root.
- **Shell resume has an age limit.** Resume resends only rows with newer events, but some rows read
  another thread's state: a fork counts its source's items, and threads on one provider session share
  its last error. A session therefore resumes only while the last authoritative snapshot is younger
  than six hours ([`shell.ts`](../../packages/client-runtime/src/state/shell.ts)).

## Machines that are often offline

The server measures uptime locally, because relay availability says little about direct or SSH access.
Clients read `alwaysOn` from cached server configuration, so it is available while a machine sleeps.
Only an explicit `false` lowers priority, and busy machines and those with missing readings stay as
fallbacks. Automatic update downloads run only on an explicit `true`, because a wrong guess spends a
traveler's data.

A workspace may stop waiting for a sleeping machine only when another eligible machine is connected or
trying to connect. Retries, cached rows, explicitly opened threads and blocked connection errors do
not depend on that decision.

## Subscriptions, caching, and mutations

- [Thread detail](../../packages/client-runtime/src/state/threads.ts) separates subscription lifetime
  from cache lifetime. Mounted consumers share one live stream, and a short-lived cache keeps state
  and its replay cursor for fast back navigation.
- Commit cached state and cursor together, only after an update completes. Cancellation must not
  advance the cursor past applied data, and an old scope must not overwrite a newer scope's cache.
- A cursor is a sequence number plus its `eventLogId`. A restored database hands out the same numbers
  again, so keep, save and send the two together. The server answers a pair it does not hold with a
  snapshot.
- Loading a thread nobody is reading must not subscribe to it, because the server keeps a provider
  session loaded for every subscriber. A background load fetches the bounded snapshot over HTTP
  ([`saveLatestPage`](../../packages/client-runtime/src/state/environmentThreads.ts)).
- Shell completion can precede both socket readiness and the last detail update. Queue that download
  until the socket connects, and let an existing reader finish committing its projection and cursor
  before releasing it.
- A recently closed thread's resume snapshot takes precedence over disk. Advance an idle one only
  while it is unclaimed, and keep expanded history in memory so reopening preserves it. Another tab
  can save in between, so check the cursor at write time and use its copy if it is newer.
- Attachment bytes travel on their own HTTP request, and a running upload outlives a lost socket. Only
  its start needs the connection.
- Durable subscriptions follow replacement sessions. Reconnection never replays mutations; retry and
  idempotency belong to each operation.
