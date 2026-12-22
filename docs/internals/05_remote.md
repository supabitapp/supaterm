# Remote architecture

Each connection joins a client to one environment over HTTP and WebSocket. Direct access, Tailscale,
SSH, and the [Encrypted Relay](./06_encrypted-relay.md) change how the client reaches the server;
they do not introduce a different execution model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can
  correlate clones across environments (preferring the remote `gh repo set-default` marked as the
  base, else `upstream`, for PR features, and grouping forks by `origin`), but work never silently
  crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) publishes
  atomically and retains repair state so concurrent initializers choose the same winner; do not
  sweep that recovery state as temp cleanup.
- When a tunnel emits a synthetic HTTP connection, use `TunnelSocket` or call
  [`markTunnelSocket`](../../apps/server/src/relay/tunnelPeer.ts) before the connection reaches
  the server. LAN mode checks both socket addresses and closes unmarked tunnel connections.
- **Routes are untrusted hints.** Only the connecting client can prove reachability. Never fall back
  to loopback when a shareable endpoint is unavailable (loopback names the client's own machine).
  Verify a direct or learned route answers as the expected environment before sending credentials.
  A token paired over HTTPS or a tailnet never travels over plain HTTP off the tailnet, and a
  relay-paired token never takes plain HTTP at all
  ([`routes.ts`](../../packages/client-runtime/src/connection/routes.ts)).
- [Pull request routing trust](../../packages/client-runtime/src/connection/pullRequestRoutingPermissions.ts)
  covers the user-saved route set: adding or changing an address revokes trust; reordering and
  learned-address changes do not.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`supaterm-peer-link`). The
receiving side lists and revokes it in Sharing & access like any other session, and owns its
expiry/renewal.

- **No setting gates links.** The pairing code minted on the receiving environment is its consent:
  only a session that may create pairing links there can mint one, and the code carries the access
  the link gets.
- **Mode ceilings always narrow.** Forwarded calls carry the calling agent's modes in
  `Supaterm-Mode-Limit`, which the receiving `/mcp` can only intersect downward with the link's
  approved access.
- **Non-full-access links are fenced by `linkOrigin`.** Threads launched by a peer link (and their
  derived forks, subagents, and spawned threads) carry an immutable `linkOrigin` stamp enforced in
  shared access rules ([`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts)). Below full
  access, linked work can mutate only threads with the same origin, cannot touch projects, settings,
  scheduled tasks, or further links, and skips project setup scripts and worktree layout commands
  (in a project that declares a layout, a worktree launch or handoff for such a thread fails;
  restoring a missing folder brings back plain checkouts). Full-access links are not fenced because
  their agents already run as the receiving OS user. Being unfenced only answers who asked: a
  layout command still runs only with a person's approval of its text, and for an agent only from
  a thread in Full access, both checked in
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) at every run.
- **Namespace idempotency keys.** All callers on the linking side share one session on the receiving
  side, so idempotency keys must be hashed with the caller's namespace before forwarding.
- **The calling side holds who is waiting.** A `notifyOnCompletion` watch
  ([`ThreadCompletionWatches`](../../apps/server/src/mcp/ThreadCompletionWatches.ts)) is stored with
  the calling thread and only reads the linked one, so the flag never crosses the link and older
  peers still work. Across a link it follows the turn, not the message: a message that a linked turn
  ended without reading is not followed into the next turn.
- **Clients read linked threads as standard thread streams.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies the same stream format
  read-only so there is no second transcript schema to maintain.
- A link to a relay address goes through the Encrypted Relay; see
  [Peer links over the relay](./06_encrypted-relay.md#peer-links-over-the-relay).

## app.supaterm.com only forwards links

`app.supaterm.com` serves no client. A [Worker](../../apps/web/cloudflare/router.ts) forwards prompt
links and older `/pair?host=` pairing links to `supaterm://` and redirects everything else to the
website. A pairing link carries its secret in the URL fragment, which never reaches the Worker, so
the page builds the `supaterm://pair` link in the browser. Moving the secret into the query would
disclose it to that origin.

## Desktop previews tunnel loopback

A desktop webview for a remote environment keeps `localhost` URLs and tunnels loopback connections
through `/api/preview/tunnel` on the environment's own origin:

- **Fixed SOCKS5 proxy, not PAC.** Chromium ignores PAC scripts for loopback hosts. Use a fixed
  proxy that routes only loopback through the tunnel (excluding link-local addresses) and never
  falls back directly: a failed or disabled tunnel must error rather than silently load the
  reviewer's own localhost.
- **Media tickets and local-owner check.** Desktop main holds no environment credentials, so the
  renderer supplies a media ticket per connection (also tracking route switches). Because Chromium
  cannot authenticate to SOCKS5 and a forwarded port is a plain local port, on Linux and macOS both
  listeners serve only connections the system attributes to the current OS user (`/proc/net/tcp`
  on Linux, `lsof` on macOS), and a connection whose owner cannot be read is refused. On Windows
  the listeners do not check the owner.

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth remains the environment's responsibility.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started
  it; a server discovered already running must survive client disconnect.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity. Process replacement uses the
  [update protocol](./07_server-updates.md).
