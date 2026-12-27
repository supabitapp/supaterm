# Connection runtime

Web, desktop, and mobile share one connection owner per environment in `packages/client-runtime`.
Platform code supplies storage, credentials, network signals, and lifecycle events; React views
consume the runtime. Keeping retry and session ownership here prevents competing reconnect loops.

## One transport retry owner

- The [supervisor](../../packages/client-runtime/src/connection/supervisor.ts) is the sole owner of
  transport retries. Endpoint resolution and opening an RPC session are single attempts. Transient
  failures use jittered exponential backoff that resets only after a connection stays up; offline
  and auth failures wait for an explicit wakeup. The cap matches the host's own relay
  reconnect cap: no signal reports a host becoming reachable while the network interface stays up,
  so the cap bounds how long a client sits idle. Jitter, not the cap, keeps every client of a
  restarted server from reconnecting in the same second.
- A better route connects beside the live session, which ends only once the new one is ready. That
  is what makes it safe to reconnect over the last working route first, whatever the saved order:
  otherwise a LAN address the device has left delays every reconnect. The saved order leads again
  once the user changes it, and while an SSH route sits above the last one, because no check can
  find an SSH route to move back to.
- Foregrounding, network changes, explicit retries, offline reports, and a request the socket
  leaves unanswered probe the established session rather than blindly reconnecting (OS offline
  reports are often wrong, especially for loopback). Only a failed probe replaces a suspect socket, with
  one exception: a socket that died during suspension can give no close event. After a mobile
  resume from a long stay in the background, a direct route races a replacement connection
  against the probe. A relay route races one only after the quick probe deadline, because relay
  sockets close when iOS suspends the native tunnel, and an SSH route never does, because its
  tunnel costs too much to open on speculation. A successful probe keeps the existing
  subscriptions because the socket has delivered all earlier updates. Desktop takes system wake
  from Electron's power monitor because the window can stay visible across sleep. Ordinary
  visibility changes still give a busy host time to answer.
- On an [Encrypted Relay](./06_encrypted-relay.md) route, probes after an unanswered request, a mobile
  resume or a network path change wait for the WebSocket itself. The
  tunnel carries HTTP and WebSocket replies on separate streams, so it can answer HTTP while
  WebSocket replies are delayed.
- Android stops JS timers while the app is in the background (iOS runs them only during its short
  background grace). Pings, debounces, and periodic checks go quiet there, so anything that must
  reach a host as the app backgrounds is sent from the AppState event, not behind a timer.
- During an [OS-scheduled refresh](../../apps/mobile/src/connection/background-refresh.ts),
  the task manager keeps the runtime awake. The [worker](../../packages/client-runtime/src/state/backgroundRefresh.ts)
  reads over HTTP and lets the existing shell and thread owners update their caches. Opening a
  new socket here could deliver queued commands or count the phone as a viewer. A replayable
  cursor can still be stale, so only an exact match against the event log and its head lets
  the worker skip a snapshot.
- After eviction, iOS can launch the app without a window. [Expo waits for a scene](https://github.com/expo/expo/issues/52878)
  to start JavaScript, so the [launch subscriber](../../apps/mobile/modules/supaterm-native-controls/ios/SupatermBackgroundLaunchSubscriber.swift)
  lets Expo Updates choose the bundle and starts the same React host without a view. A window
  that arrives during update selection must receive Expo's completion callback or it stays
  on the splash screen. Keep task registration in [the entry point](../../apps/mobile/index.ts)
  and UI services such as outbox delivery in the app loaded by the first view.
- The [registry](../../packages/client-runtime/src/connection/registry.ts) scopes connections by
  environment. An involuntary disconnect keeps the registration and cached projections; explicit
  removal closes the scope and clears credentials, caches, and drafts.

## Protocol version gate

Clients and servers must agree on `ORCHESTRATION_PROTOCOL_VERSION`. The `/ws` route rejects a
missing or mismatched version with HTTP 426 before any RPC or auth work runs, and the client checks
the environment descriptor the same way
([`compatibility.ts`](../../packages/client-runtime/src/connection/compatibility.ts)). Either side
blocks the connection with a message naming the machine to update rather than running
half-upgraded. The client decodes the descriptor before comparing, so a descriptor change must stay
decodable by older clients, or they show a generic error instead of the update message.

## HTTP authorization vs. socket lifetime

RPC sockets authenticate at upgrade, while HTTP requests pull current credentials from the
[authorization service](../../packages/client-runtime/src/authorization/service.ts). Never tear down
a healthy socket because an HTTP refresh failed: renewal failure belongs to the HTTP operation. The
server closes a socket when its session is revoked or expires; an open socket counts as use, so a
pairing-link session renews instead of closing (see
[environment auth](./04_environment-auth.md#scoped-sessions-and-delegation)). Session listings
retain unrevoked connected sessions after credential expiry so active connections stay manageable
without extending the credential's lifetime.

## Transport health and data freshness are separate

- An open socket does not mean the environment is usable. The RPC session waits for initial server
  configuration, and shell and thread subscriptions maintain their own sync state. Never label a
  failed subscription "reconnecting" when the transport is healthy.
- Cached projections stay readable offline, but must never imply a live connection or overwrite
  newer live data on reconnect.
- **Shell snapshots are intentionally partial.** Servers omit idle subagent children and older
  done threads on demand; left-out rows load via thread-family, Done shelf, and search queries. A
  missing shell row therefore never proves a thread is deleted: code that deletes data or worktrees
  on absence must verify with the family or server first. Clients commit a cursor after each
  delta, so the shell stream sends a live child row only after every row its walk to a listed
  ancestor meets. Each row keeps its own event's sequence. When the stream cannot show that the
  client holds a chain (a dormant chain wakes, or a resumed stream has not sent it), it sends an
  authoritative snapshot in place of the child. A resumed stream trusts only the root.
- **Shell resume has an age limit.** A replacement session to the same server process may resume
  the shell from its cursor instead of reloading the snapshot, but resume resends only rows with
  newer events. Some rows read another thread's state (a fork counts its source's items, threads on
  one provider session share its last error), so a session resumes only while the last
  authoritative snapshot is younger than six hours
  ([`shell.ts`](../../packages/client-runtime/src/state/shell.ts)).

## Machines that are often offline

The server measures uptime locally because relay availability says little about direct or SSH access. Clients read the optional `alwaysOn` flag from cached server configuration, so it remains available while a machine sleeps. Only an explicit `false` lowers priority. Keep busy machines and those with missing resource readings as fallbacks. Automatic update downloads treat an absent value the other way: they run only on `true`, because a wrong guess spends a traveler's data.

A workspace may stop waiting for a sleeping machine only when another eligible machine is connected or trying to connect. Keep retries, cached rows, explicitly opened threads and blocked connection errors independent of that decision.

## Subscriptions, caching, and mutations

- [Thread detail](../../packages/client-runtime/src/state/threads.ts) separates subscription
  lifetime from cache lifetime: mounted consumers share one live stream (stopping when the last
  unmounts), while a short-lived cache retains state and its replay cursor for fast back navigation.
- Commit cached state and replay cursor together only after an update completes. Cancellation must
  not advance the cursor past applied data, and an old scope must not overwrite a newer scope's
  cache.
- A replay cursor is a sequence number plus the `eventLogId` it came with. A database restored from
  a backup hands out the same numbers again, so a number alone can name a history the server no
  longer has. Keep, save and send the two together; the server answers a pair it does not hold
  with a snapshot.
- Loading a thread nobody is reading must not subscribe to it. The server counts each thread
  subscriber as a viewer and keeps that thread's provider session loaded for it, so a background
  load fetches the bounded snapshot over HTTP
  ([`saveLatestPage`](../../packages/client-runtime/src/state/environmentThreads.ts)).
- Shell completion can precede both socket readiness and the last detail update. Queue the
  download until the socket connects. If a reader already exists, let it finish committing
  the projection and replay cursor before releasing it. Observing the final message alone can
  still interrupt that commit.
- A recently closed thread can have a resume snapshot that takes precedence over disk.
  Invalidate it only after a newer page is saved and only if the same reader still owns that
  idle snapshot. The store checks the sequence at write time because another tab can save in
  between.
- Attachment bytes travel on their own HTTP request, so a running upload must outlive a lost socket:
  on a link that drops often, an upload that starts over each time never finishes. Only its start
  needs the connection.
- Durable subscriptions follow replacement sessions automatically. Reconnection never auto-replays
  mutations: retry and idempotency belong to each operation.
