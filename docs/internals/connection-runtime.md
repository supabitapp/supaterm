# Connection runtime

Web, the desktop renderer, and mobile share one connection owner per environment
in `packages/client-runtime`. Platform code supplies storage, credentials, network
signals, and application lifecycle events. React views consume the runtime.
Keeping retries and session lifetime here prevents competing reconnect loops when
several views need the same environment.

## One transport retry owner

The [supervisor](../../packages/client-runtime/src/connection/supervisor.ts) owns
transport retry policy; resolving an endpoint and opening an RPC session are single
attempts. Transient failures retry with jittered exponential backoff, capped at
30 seconds, that resets only after a connection stays up. Jitter, not the cap,
keeps every client of a restarted server from reconnecting in the same second.
The cap bounds how long a client stays idle after its host becomes reachable
again, which no signal reports while the network interface stays up; it matches
the host's own relay reconnect cap. Offline states and authentication failures
wait for a wakeup instead of spending attempts on unchanged conditions, so the cap
only paces failures that may clear on their own.

Foregrounding, a network change, an explicit retry, an offline report, and a
request the socket leaves unanswered probe the established session. A request
that sees no frame for about 2 seconds starts that probe. Any frame received
since the stall was detected gives the probe its full deadline. A failed probe
reconnects, and so does a replacement session that connects first after a long
mobile resume (below).

A probe cannot time out while the device reports offline, because a socket cannot
answer then. The session reads as offline while it waits, keeps its socket
through the outage, and gets the network-change deadline when the network comes
back. On Android a 2-second drop reads as offline for 3.5 seconds (measured), so
a shorter deadline replaced sessions that would have answered. The socket's own
ping timeout still ends a long outage.

Offline reports are often wrong, for example for a loopback server. Mobile resume
preserves a healthy session so its subscriptions can resume without downloading
another shell snapshot. On mobile, a passed probe also keeps shell and thread
subscriptions as they are: a socket that answers it has delivered every earlier
update.

On an Encrypted Relay route, unanswered requests, mobile resumes and network
path changes wait for the WebSocket probe itself. A long resume that gets no
answer in 3 seconds starts a replacement session alongside the old socket, and
the first to answer wins, up to the 15-second deadline. On a slow mobile link a
live socket answered after 3.2 seconds (measured), while the reconnect it would
have forced took over 10. Even on direct Wi-Fi, the tunnel can answer HTTP on a
separate stream while WebSocket replies are delayed. Web and desktop foreground
probes also skip the HTTP check because a busy host can answer it before a
queued probe.

The OS can kill a suspended socket without a close event. For other probes
still unanswered after 500 ms, the supervisor requests the host's public
descriptor on the session's own origin, retrying each second until it answers.
On resume the first 500 ms can contain frames queued before suspension.
If the host answers while the socket stays silent after that window, the
supervisor replaces the socket even while the network reports offline. It acts
immediately on loopback, on LAN and for host checks during a long resume.
Elsewhere it waits 2.5 seconds from the start of the check because one lost
packet can stall a live socket. The reconnect then skips that route's
reachability check.

Without that evidence the probe deadline decides. Unanswered requests get
15 seconds on every route. Resume probes get 3 seconds on loopback and LAN
routes and after at least 10 seconds in the background, when the data on
screen is stale. Other resumes allow 15 seconds because a live socket on a
tailnet over DERP, a VPN or the relay can take longer than 3 seconds to answer.
A failed resume probe permits one immediate connection attempt even while the
network reports offline. Returning to mobile also restarts an in-flight
connection attempt, whose routes may belong to the previous network. Desktop
foregrounding leaves ordinary in-flight attempts alone.

A desktop wake from sleep or unlock comes from Electron's power monitor, once per
sleep or lock. It gets the 3 second probe and restarts an in-flight attempt. The
wake and the page becoming visible both arrive before Wi-Fi, Tailscale, or a
captive portal is usable, and no later signal says when it is. So the first
attempt after a wake is retried once if no route has opened its socket within 3
seconds. An open socket keeps its snapshot budget, and a route that fails after
opening gives the next route its own 3 seconds.

After at least 10 seconds in the background, a mobile resume over a direct route
(LAN, tailnet, VPN, or public) opens a replacement session alongside the probe,
and the first to succeed wins. A live socket usually answers in one round trip,
before a new handshake finishes, so a healthy session is rarely swapped, and a
swap costs only a resubscription. A dead socket is replaced without waiting out
the silent check, about 2.5 seconds sooner on a tailnet. When the old lease ends first,
the reconnect adopts the replacement, including its progress toward the first
snapshot. A lease the replacement takes over closes in the background, because a
dead socket takes a second to close. Relay sockets close when iOS suspends the
native tunnel, and an SSH tunnel costs too much to open on speculation, so neither
one races at once; a relay session races only after its quick deadline passes.

A replacement session to the same server process may resume the shell from the
in-memory cursor instead of reloading the HTTP snapshot. Resume covers only rows
with events after the cursor, but some thread rows read another thread's state: a
fork counts its source's items, threads bound to one provider session share its
last error, and a provider-thread move changes the previous owner. Neither resume
nor the live tail resends those rows. A reload on every reconnect used to repair
them, so a new session resumes only while the last authoritative snapshot is
younger than six hours.

The native mobile relay, not the supervisor, decides when a backgrounded tunnel
suspends. iOS suspends when its background task expires, so the tunnel lasts as
long as the OS grants. Android has no such deadline, so it suspends after a fixed
grace instead of holding the tunnel and its keepalives until the process is
frozen or killed, which can take hours on devices without the cached-app
freezer. Where the freezer runs, it usually ends the tunnel first. On foreground
the relay probes its tunnel before the RPC probe times out, because an RPC
session replacement alone cannot repair a dead native tunnel. While mobile is
backgrounded, the supervisor retains established
sessions but parks connection attempts and retries. Expected background
disconnects do not become connection failures in the foreground UI.

Android stops JS timers while the app is in the background (iOS runs them only
during its short background grace). Pings, debounces, and periodic checks go
quiet there, so anything that must reach a host as the app backgrounds is sent
from the AppState event, not behind a timer.

Native tunnels ([iOS](../../apps/mobile/modules/supaterm-relay-tunnel/Sources/RelayTunnelCore/RelayTunnel.swift),
[Android](../../apps/mobile/modules/supaterm-relay-tunnel/android/src/main/java/expo/modules/supatermrelaytunnel/core/NativeTunnel.kt),
and the [helper's doorway](../../native/iroh/src/doorway.rs))
never retry on their own. A relay attempt that fails before its session is up
answers every waiting loopback request with a 5xx carrying `X-Supaterm-Relay-Error`,
and requests in the next two seconds get the same answer without dialing. After
that, the next loopback request dials again. A tunnel cannot see a client abandon
a loopback request, so a tunnel-side retry loop keeps dialing an offline host long
after the client gave up. Offline hosts answer 503 rather than 404, because a
declared 404 blocks the environment.

The [registry](../../packages/client-runtime/src/connection/registry.ts) scopes
connections by environment. An involuntary disconnect retains the registration
and cached data. Explicit removal closes the scope and clears credentials,
projections, and platform-owned state such as drafts.

An environment's name belongs to its server: the `environmentName` setting, else the
machine name, reported as the descriptor label. Clients never rename an environment
locally. A registration saves the label its server reported, and the supervisor follows
the label in each config snapshot, persisting it without reconnecting. A rename only
reaches connected clients because the server resends a config snapshot when the label
changes, so a new way to rename must go through that setting.

## Protocol version gate

Clients and servers must agree on `ORCHESTRATION_PROTOCOL_VERSION`. The client runtime appends
`orchestrationProtocol=<version>` to the socket URL, and the `/ws` route rejects a missing or
mismatched version with HTTP 426 (`orchestration_protocol_incompatible`) before any RPC or auth
work runs. The client checks the environment descriptor the same way. Either direction blocks the
connection as `unsupported` with a message naming the machine to update rather than running
half-upgraded. See `packages/client-runtime/src/connection/compatibility.ts` and
`apps/server/src/ws.ts`. The descriptor is decoded before the comparison, so it must read any newer
server's descriptor: a decode failure there replaces the update message with a generic error.

## HTTP authorization

RPC sessions authenticate at socket upgrade, while HTTP requests need current
credentials from the
[authorization service](../../packages/client-runtime/src/authorization/service.ts).
Replacing a healthy socket for HTTP renewal would interrupt conversations and
change the transport generation without a transport failure. Credential expiry
does not close the socket, and refresh failure belongs to the HTTP operation.

Session listings must retain unrevoked connected sessions after credential expiry
so an open connection does not disappear from connection management. This does
not extend the credential's lifetime. New HTTP requests and socket upgrades still
require valid credentials.

## Transport health and data freshness are separate

A socket opening is insufficient evidence that the environment is usable. The
[RPC session](../../packages/client-runtime/src/rpc/session.ts) waits for the
initial server configuration before becoming ready. Shell and thread data then
have their own synchronization state. A failed shell subscription can coexist
with a healthy connection; labeling that state "reconnecting" promises a
transport retry that will never happen.

Cached projections remain readable offline. They must neither imply a live
connection nor overwrite newer live data during a reconnect. Loading and
resuming snapshots belongs to the shared state services, so every view agrees
on which data is current.

The shell snapshot loads over HTTP, which needs only the prepared connection, so
the [shell state](../../packages/client-runtime/src/state/shell.ts) can ask for
it before the socket and the config are ready. Two constraints follow. The live
config stays the authority: rows loaded early with omissions it does not confirm
are replaced, never resumed, and only its server run decides whether held rows
the server called resumable still resume. And an HTTP answer must never
land on rows the socket has moved on: the subscription waits for the answer, and
when held rows can resume, it ends the request 3 seconds after the socket is
ready. A proxy that drops `/api` without an answer then does not hold the
connect for the HTTP timeout.

Each environment synchronizes at its own time, so a thread list that follows every
snapshot moves once per environment on each cold start and resume. Mobile lists read
[steady shells](../../packages/client-runtime/src/state/steadyShells.ts): an
environment's rows stay as shown until its connection's server snapshot arrives,
it is synchronized, or it disconnects, and environments that get there within two
seconds of each other show together. Only an environment that is connected or on
its first attempt, and still owes its snapshot, is waited for; a retry can take
minutes. A move in a list is refused while its rows wait, because its plan would
use order keys the server may have replaced. Every other row action looks up the
live row before it reads thread state, so an undo plan or a guard never uses a held
row. The hold stops only changes the user
did not cause: a command that moves or removes a row (mark done, snooze, pin, archive,
delete, and their reverses) makes that environment's rows follow the live snapshot
until it is live. Point reads (a
thread's own shell, route checks) keep the live snapshot, where a row the server just
sent must not look missing. The decision reads the snapshot's own sequence: a second
atom derived from the same shell state can be one update behind the rows. The mobile
splash screen also waits, for a bounded time, until every enabled environment has
read its cached shell and Home's list has laid out those rows, so the first frame
holds all cached rows.

Shell snapshots can leave rows out when the client asks. Servers that advertise
`shellThreadFamilies` leave out idle subagent children: a child stays while it
has a live or queued run, a pending request or background work, or a subagent
child of its own, so badge and working walks never meet a gap. Servers that also
advertise `shellOlderDone` keep only the 25 newest done top-level threads
(and any tied with the 25th, pinned, snoozed, live, or above a kept child); the
snapshot's `olderDone` names that cut and counts the rest per project. Left-out
rows load on demand and merge behind shell rows
([thread families](../../packages/client-runtime/src/state/threadFamilies.ts)):
the family a queued message mounts holds every active thread sharing the
thread's root; the Done shelf reads pages below the cut; searches return the
rows of older matches. A thread view loads only its own detail, so a thread
opened by link needs no shell row. A missing shell row therefore does not prove a thread is gone:
code that deletes data or a worktree on absence must check the family or the
server first, and a link or chip must not call the thread unavailable. Render
paths do not read families to settle that: a family read can hold the server's
shared database reader for seconds on a large history.

Clients commit a cursor after each delta, so the shell stream sends a live child
row only after every row its walk to a listed ancestor meets. Each row keeps its
own event's sequence. When the stream cannot show that the client holds a chain
(a dormant chain wakes, or a resumed stream has not sent it), it sends an
authoritative snapshot in place of the child. A resumed stream trusts only the
root.

The Done count is local Done rows, minus local rows below the cut, plus the
server's counts
([older done threads](../../packages/client-runtime/src/state/olderDoneThreads.ts)).
The counts are re-read when a removal or an old row's arrival or change could
move them, so archiving any thread costs one small read. A shelf lists an older
row only above the highest page frontier of the environments that can still
load, so the merged list stays a correct prefix while a page loads. An
environment with no snapshot this session, or a failed page, holds no one back.
On-demand reads wait for the session's first authoritative snapshot
(`generation > 0`), and each is keyed by generation. A resume that skips that
snapshot must still bump `generation` once verified, and may reuse a cached
snapshot only when its omissions match what the session asks for.

[Thread detail](../../packages/client-runtime/src/state/threads.ts) separates
subscription lifetime from cache lifetime. Mounted consumers share one live
stream, which stops when the last consumer unmounts; hidden mounted routes still
count. A registry-local cache retains state and its replay cursor for five idle
minutes so back navigation can resume without another snapshot download.

The desktop and mobile apps add one consumer: a shared
[keep-alive](../../packages/client-runtime/src/state/threadKeepAlive.ts) mounts every thread whose
session is starting or running, in each enabled environment. Opening a running
thread then needs no replay. The shell and detail streams are independent, so
the shell can report a stop before the detail loads or catches up. A stopped
thread stays mounted until its own stream is live and shows the stop, and the
stream then closes and saves the settled state.
The web client does not mount this keep-alive.

Retain state and cursor together only after an update finishes. Cancellation must
not advance the cached cursor beyond the applied data, and an old scope must not
overwrite its successor's cache. Preserve pagination data on reuse, but clear
canceled loading state.

The [RPC boundary](../../packages/client-runtime/src/rpc/client.ts) resolves
requests against the current session at execution time. Durable subscriptions
follow replacement sessions. After a transport failure they wait for the
supervisor; an expected domain failure may resubscribe on the same healthy
session. Reconnection does not automatically replay mutations, whose retry and
idempotency rules belong to the operation.
