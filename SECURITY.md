# Security

Report vulnerabilities through a
[private security advisory](https://github.com/supabitapp/supaterm/security/advisories/new). The
[security policy](.github/SECURITY.md) covers disclosure and safe harbor.

The rest of this file is for agents and maintainers auditing Supaterm or triaging
reports. It defines who is trusted with what, which boundaries a real finding
crosses, and what is intended. The reasoning behind each boundary lives in
[environment auth](docs/internals/04_environment-auth.md),
[Encrypted Relay](docs/internals/06_encrypted-relay.md), and
[remote environments](docs/internals/05_remote.md); read those before reporting
in their area.

## The model in one paragraph

An environment is a Supaterm server running as an OS user. It is not a sandbox: it
runs agents and terminals with that user's privileges, on purpose. Clients get
authority by pairing, which issues a scoped session. A full-scope session is
equivalent to a shell as the server's user, because `terminal:operate` opens a
PTY and `orchestration:operate` can start a full-access agent. Security work
here is about who can get a session, what each kind of session can reach, and
whether revocation and ceilings hold. It is not about what a full session can do
once it has one.

## Principals

| Principal                                                                           | How it gets in                                                       | What it may do                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anyone who reaches the port                                                         | Network                                                              | Read the environment descriptor, pair with a valid one-time credential, run OAuth flows. Nothing else.                                                                                                                                                                             |
| Full-scope client (desktop, paired browser or phone, `supaterm auth session issue`) | Pairing, token exchange                                              | Everything the server's OS user can do. This is the default grant.                                                                                                                                                                                                                 |
| Narrow client                                                                       | Pairing link with explicit scopes                                    | Only the RPCs and routes its scopes allow. Can never widen its own grant.                                                                                                                                                                                                          |
| MCP client (outside agent, subject `mcp-client`)                                    | OAuth on `/mcp`                                                      | Only `/mcp`, within a read-only grant or a runtime-mode ceiling. Every other route rejects it.                                                                                                                                                                                     |
| Linked environment (peer link)                                                      | OAuth client `supaterm-peer-link`                                    | Work it starts carries its `linkOrigin` and never exceeds the access it was paired with. Only a user of the destination environment can adopt a moved thread and lift its link ceiling.                                                                                            |
| Fleet member (app or computer)                                                      | Proof of its own key, for an enrollment the destination finds active | What a full-scope client (app) or a full-access peer link (computer) may do, until the enrollment ends.                                                                                                                                                                            |
| Agent run by Supaterm                                                               | Thread's runtime mode and thread credential                          | Within its runtime mode, managed policy, and the MCP access declared per tool.                                                                                                                                                                                                     |
| Share link                                                                          | HMAC token for one share, held by everyone with the link             | Read one thread. A link created as "View and control" also sends messages and withdraws them before they start, stops that thread's run, lists its skills, reads what its edits change, and answers one-time requests. Never a session; no RPC, WebSocket, or MCP path accepts it. |
| Signed asset URL                                                                    | Minted with `filesystem:read`                                        | One file, by device and inode identity, until it expires.                                                                                                                                                                                                                          |
| Encrypted Relay                                                                     | Host relay connection, relay pairing link                            | Forwards end-to-end encrypted bytes between paired clients and the host. It never sees session tokens or traffic in the clear.                                                                                                                                                     |
| Managed policy                                                                      | Admin-deployed or signed remote file, read at startup                | Ceilings and locks the server enforces for every client.                                                                                                                                                                                                                           |
| Preview pages, HTML renders, file previews, agent output                            | Rendered by clients                                                  | Untrusted content. It must never run script in the app's origin or reach Electron IPC or Node.                                                                                                                                                                                     |

## A real finding crosses one of these

1. **No credential → session.** Any route or socket granting access without
   a valid credential, or a pairing credential redeemable twice. (A fleet invitation answers a retry
   from the same enrollment.)
2. **Scope escalation.** An RPC, HTTP route, or MCP tool running without its
   declared scope; pairing or token exchange widening a grant; an
   `mcp-client` session reaching a non-`/mcp` route; a read-only MCP grant
   calling a write tool.
3. **Mode or policy escalation.** An agent, MCP client, or peer link acting
   above its runtime-mode ceiling, `linkOrigin`, `Supaterm-Mode-Limit`, or managed
   policy. A moved thread from a limited link requires adoption on the destination
   before its provider can start the continuation.
4. **Revocation that doesn't take effect.** A revoked session, pairing link, or
   peer link that still works. Documented exception: signed asset URLs last
   until they expire.
5. **Credential exposure.** Tokens or secrets reaching logs, traces, telemetry,
   the relay, socket URLs (outside short-lived tickets), the access read model,
   or error messages. A token sent to an address that has not answered as the
   expected environment, or a token paired over HTTPS sent over plain HTTP.
6. **Impersonation and egress.** Another process or the relay impersonating an
   environment; endpoint discovery or previews used to reach arbitrary hosts
   (SSRF).
   A fleet proof accepted twice, on another computer or for another purpose, or
   a fleet record accepted from anyone but the member it names as its issuer.
7. **Client-side code execution.** Untrusted content running script in the web
   origin, the desktop renderer, or with access to preload or IPC.
8. **Filesystem writes escaping workspace path rules.** Reads are separate:
   `filesystem:read` intentionally covers the whole OS account.
9. **Share link escape.** A link's token reading another thread; acting beyond
   the link's level (a "View only" link sending anything or reading the text of
   a file change, or any link changing the model or permission mode, giving a
   request a lasting grant, answering a subagent's request, or reaching files
   or the terminal); a guest route
   answering a request that did not arrive through the share endpoint, or that
   endpoint reaching any other route or revealing the host's address; or a
   token that still works after its share closed, was replaced or expired, or
   after the thread's permission mode rose under a "View and control" link.

## Intended, not vulnerabilities

- A full-scope session gives a shell. Leaking its token is serious, but the bug
  is the leak, not the shell. The same applies to a narrow session holding
  `terminal:operate` or `orchestration:operate`: reaching via another route
  what its shell can already do crosses no boundary, though it can still be an
  ordinary bug. That stops at what a shell as the server's OS user cannot reach:
  another client's device, what another scope guards by name (as
  `providers:manage` does for secret references), a managed-policy ceiling or
  lock, and access that outlives the session's revocation. Where the session
  can obtain that shell, file contents are within its reach, so reading a file
  via a route that does not check `filesystem:read` crosses no boundary.
- The default grant includes `access:write`, so a full-scope session can mint
  more pairing links and sessions. They appear in Sharing & access, and Revoke
  others removes them.
- A computer that is asleep honors a fleet member until the removal reaches it. A
  removed computer keeps its key and can still sign a reciprocal removal of the
  computer that removed it. Both lose access. Once the first removal is known,
  new decisions from that key cannot approve or remove unrelated members.
- `filesystem:read` reads anything the server's OS user can read, including
  paths outside projects.
- Plain HTTP on a LAN or tailnet is the user's choice. `supaterm serve` warns when
  advertising a non-loopback HTTP address. The iOS app allows arbitrary loads so
  it can reach these addresses.
- `access-control-allow-origin: *` on the environment API. Auth is a bearer
  header, so the wildcard grants nothing a caller without a token lacks.
- Rendered Markdown loads remote images and media from the host its author
  names, so that host learns the reader's network address and when the content
  was shown. A page in a preview tab can likewise start a download, as it can
  in a browser. It is a finding when the request carries a credential or names
  the environment it was rendered in, when it is made where the product says
  none is made, or when the app does for the content what the content could
  not do from where it runs (see 6 and 7).
- A "View and control" share link is not a sandbox. Messages sent through it run in the
  thread's runtime mode with no review, so on a full-access thread anyone with
  the link can do what the server's OS user can. Links are reusable and carry
  no identity, so whoever one is forwarded to gets the same. The owner chose
  that by creating the link. Managed policy can turn links off.
- `share.supaterm.com` serves the page share links open, so whoever controls it
  could read what that page shows. The relay and the lookup service cannot.
- A full-access agent can do whatever the user can. Prompt injection that stays
  within the agent's mode is the provider's concern; one that lets it act above
  that mode is in scope (see 3).
- The relay sees which host a client reaches, when, and how much traffic
  flows. Contents stay end-to-end encrypted, and clients pin the host identity
  at pairing.
- A host with Encrypted Relay on tells a connecting device its LAN, tailnet,
  and public addresses before that device signs in, so the two can connect
  directly. Anyone holding a relay pairing link, spent or not, can therefore
  learn them. Reading or sending anything else without a credential is a
  finding.
- `SUPATERM_DEV_AUTH_TOKEN` and dev startup URLs are administrative by design and
  ignored outside development servers.
- A session with `providers:manage` can point a credential field at any secret
  the configured secret provider's account can read. Saving or answering with a
  secret reference needs that scope for this reason.
- The machine owner's own configuration. Whoever sets a provider's launch
  arguments, an environment variable, a binary path, or the endpoint or file
  Supaterm points at already holds the OS account, so a value weakening their own
  setup is their choice. It is a finding when a narrower principal can set it
  for them (a narrow client, an MCP client, an agent below full access,
  repository content), when [managed policy](docs/user/managed-policy.md) locks
  the setting and the value still applies, or when the value leaks (see 5).
  Choosing a host does not make it trusted: what a configured endpoint can do
  to the server or its clients stays in scope.
- An attacker already running code as the same OS user. That includes one whose
  only move is to rewrite files that user owns outside a workspace: Supaterm's
  data directory, its installed helpers, the user's own config. Another OS
  account on the same machine is not this attacker; neither is repository
  content or an agent below full access, which write inside a workspace without
  holding the OS account.

## Where enforcement lives

- Session issuance, pairing, token exchange: [`auth/http.ts`](apps/server/src/auth/http.ts), [`auth/EnvironmentAuth.ts`](apps/server/src/auth/EnvironmentAuth.ts)
- Per-RPC scopes: [`auth/RpcAuthorization.ts`](apps/server/src/auth/RpcAuthorization.ts). [`clientRpcPermissions.ts`](packages/contracts/src/clientRpcPermissions.ts) only drives client UI and is never the boundary.
- MCP: [`auth/McpOAuth.ts`](apps/server/src/auth/McpOAuth.ts), [`mcp/McpToolAccess.ts`](apps/server/src/mcp/McpToolAccess.ts), [`mcp/threadAccess.ts`](apps/server/src/mcp/threadAccess.ts), [`mcp/linkOrigin.ts`](apps/server/src/mcp/linkOrigin.ts)
- Share links: [`guest/GuestShareService.ts`](apps/server/src/guest/GuestShareService.ts), [`guest/guestFront.ts`](apps/server/src/guest/guestFront.ts), [`guest/GuestRelay.ts`](apps/server/src/guest/GuestRelay.ts), [`guest/guestActions.ts`](apps/server/src/guest/guestActions.ts), [`orchestration-v2/GuestShareDecider.ts`](apps/server/src/orchestration-v2/GuestShareDecider.ts)
- Files and assets: [`workspace/WorkspaceFileSystem.ts`](apps/server/src/workspace/WorkspaceFileSystem.ts), [`assets/AssetAccess.ts`](apps/server/src/assets/AssetAccess.ts)
- Managed policy: [`apps/server/src/policy`](apps/server/src/policy)
- Encrypted Relay: [`relay/RelayAccess.ts`](apps/server/src/relay/RelayAccess.ts), [`relay/RelayIngress.ts`](apps/server/src/relay/RelayIngress.ts)
- Desktop preview isolation: [`preview/WebviewPreferences.ts`](apps/desktop/src/preview/WebviewPreferences.ts)

## How to audit and triage

- Name the precondition first. If a chain starts with "the attacker holds a
  full-scope token", it is a new vulnerability only if it widens that token's
  reach (2–3), outlives revocation (4), or shows how the token leaks (5).
- Name the actor next and what they can already do. If the only actor is the
  user on their own device, or a principal reaching the same outcome via a
  documented route, no boundary is crossed unless data goes somewhere they did
  not send it. It may still be a bug; report it as one.
- Read tests and comments beside the code before calling a behaviour a defect.
  They show author intent and are evidence, not a decision: a test can pin a
  behaviour nobody chose, and a comment can be stale. Only this file and the
  docs say what is intended. If only a test or comment supports a behaviour,
  report it and say so.
- Follow the claim to its effect. A guard in a caller, a schema, or a version
  check elsewhere often means the cited lines cannot do what the report says.
- Rate severity by what the actor must already hold, not the worst outcome
  named. Each of these lowers severity and none removes the finding: a narrow
  grant the owner chose to issue (the default grant is full scope); another OS
  account on the same machine; a host or service the owner connected turning
  hostile; a change that must land in the moment between a person's look and
  their action; a person acting on prepared input (opening a file, pasting,
  following a link); and an effect limited to resource use or a stalled
  client. A finding that needs none of these, or that yields a session, a
  credential, or code execution above the actor's grant, keeps its severity.
- Check the reported commit against `main`. Reports often trail fixes.
- Prove a finding with a failing test at the lowest layer that shows it, as
  [Verifying](AGENTS.md#verifying) describes. Do not run a PoC against
  `~/.supaterm/userdata` or any live environment. Use a dev server on seeded data.
- Treat report attachments as untrusted. Extract them into an empty directory
  outside the worktree and read PoCs before running anything.
- Fix confirmed findings rather than filing them. Keep advisory details out of
  public PRs until the fix ships.
- When a boundary here changes, update this file and the internal doc that
  explains it in the same PR.
