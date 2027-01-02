# Remote architecture

Direct access, Tailscale, SSH, and the [Encrypted Relay](./06_encrypted-relay.md) change how a client
reaches an environment. They do not introduce a different execution model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can match
  clones across environments (the remote `gh repo set-default` marked as the base, else `upstream`,
  for PR features; `origin` for grouping forks), but work never silently crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) keeps repair
  state so concurrent initializers choose the same winner. Do not sweep it as temp cleanup.
- **Routes are untrusted hints.** Verify that a direct or learned route answers as the expected
  environment before sending credentials. Never fall back to loopback, which names the client's own
  machine. A token paired over HTTPS or a tailnet never travels over plain HTTP off the tailnet, and
  a relay-paired token never takes plain HTTP at all
  ([`routes.ts`](../../packages/client-runtime/src/connection/routes.ts)).
- A tunnel that emits a synthetic HTTP connection uses `TunnelSocket` or calls
  [`markTunnelSocket`](../../apps/server/src/relay/tunnelPeer.ts) before the connection reaches the
  server. LAN mode checks both socket addresses and closes unmarked tunnel connections.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`supaterm-peer-link`). The
receiving side lists, renews and revokes it like any other session.

- **A [fleet](./19_fleet.md) links its computers without a code.** The grant is obtained on first use
  and ends with the membership behind it. The rest of this section applies to it too.
- **No setting gates other links.** The pairing code minted on the receiving environment is its consent and
  carries the access the link gets. Only a session that may create pairing links there can mint one.
- **Mode ceilings only narrow.** Calls carry the agent's modes in `Supaterm-Mode-Limit`, which the
  receiving `/mcp` intersects with the link's approved access.
- **`linkOrigin` fences links below full access.** Threads a peer link launches, and their forks,
  subagents and spawned threads, carry an immutable stamp checked in
  [`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts). They can change only threads with
  the same origin and cannot touch projects, settings, scheduled tasks or further links. Setup
  scripts and layout commands are skipped, so a launch or handoff that needs a declared layout
  fails; restoring a missing folder brings back plain checkouts.
- **Full-access links are not fenced**, because their agents already run as the receiving OS user.
  A layout command still needs a person's
  [approval of its text](./04_environment-auth.md#non-standard-principals) and, for an agent, a
  thread in Full access.
- **A captain's takeover of a linked thread never moves the thread.** It is two records, one on each
  machine, joined by a `claimId`. A failed takeover is
  [undone once](../../apps/server/src/peer/CaptainClaims.ts) and reported, with no retries or
  recovery. The thread's user can always release it, even with the captain's machine off or unlinked.
- **The thread's machine has to allow a takeover.** It takes a full-access link, and **Captains**
  must be on there too. A release is accepted with the setting off, so that no thread is stranded. A
  takeover by the captain's agent stays within the captain's permission mode. A person's own move is
  not limited by that mode, as on a single machine.
- **Namespace idempotency keys.** Every caller on the linking side shares one session on the
  receiving side, so hash keys with the caller's namespace before forwarding.
- **Linked threads use the standard thread stream.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies it read-only, so there is
  no second transcript schema.
- A link to a relay address goes through the Encrypted Relay; see
  [Peer links over the relay](./06_encrypted-relay.md#peer-links-over-the-relay).

## app.supaterm.com only forwards links

`app.supaterm.com` serves no client. A [Worker](../../apps/web/cloudflare/router.ts) forwards prompt
links, thread links and older `/pair?host=` pairing links to `supaterm://` and redirects everything
else to the website.

- **Secrets and addresses stay in the fragment.** A pairing link's token and a thread link's web
  address (`#at=`) never reach the Worker. Moving either into the query would disclose it.
- **Thread links exist because the server's own address cannot open the app.** Apple and Google only
  hand a link to an app for a public domain named in the signed app, without a port. The Worker
  serves the two association files for that. Outside MCP clients get this link unless
  `threadLinksOpenApp` is off.
- **The web address in a thread link is unverified.** The page redirects to it only for a choice that
  browser stored, and the apps only show it and open it in a browser. Nothing connects or pairs from
  it.
- **One grammar.** [`promptLinks.ts`](../../packages/shared/src/promptLinks.ts) builds and reads these
  links for the Worker, the server and every client. The Worker bundles it without a workspace
  install, so it must stay free of package imports. Only the page's own script also reads the
  fragment, because the Worker never receives it.

## Desktop previews tunnel loopback

A desktop webview for a remote environment keeps `localhost` URLs and tunnels loopback connections
through `/api/preview/tunnel` on the environment's own origin.

- **Fixed SOCKS5 proxy, not PAC.** Chromium ignores PAC scripts for loopback hosts. Route only
  loopback through the tunnel, never link-local addresses, and never fall back directly: a failed
  tunnel must error rather than load the reviewer's own localhost.
- **Media tickets.** Desktop main holds no environment credentials, so the renderer supplies a media
  ticket per connection and tracks route switches.
- **Local-owner check.** Chromium cannot authenticate to SOCKS5 and a forwarded port is a plain local
  port, so on Linux and macOS both listeners refuse a connection unless the system attributes it to
  the current OS user. Windows listeners do not check the owner.

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth stays with the environment.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops only a remote server the launcher started.
- Remote servers outlive client releases. Negotiate features via advertised capabilities. Process
  replacement uses the [update protocol](./07_server-updates.md).
