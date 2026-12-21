# Environment authentication

The environment issues its own sessions and enforces their capabilities. The
[Encrypted Relay](./06_encrypted-relay.md) is a separate trust boundary: it carries encrypted bytes
between a client and the environment and never issues, holds, or checks a session. A relay pairing
link carries an ordinary pairing credential that the environment redeems itself. See
[SECURITY.md](../../SECURITY.md) for the overall threat model.

## Scoped sessions and delegation

- **Narrowing only.** Pairing delegates a set of scopes. Exchanging a bootstrap credential can
  narrow a grant, never widen it. Client labels and device metadata have no authorization role.
- **`access:write` hands out what the session holds and revokes anything.** Every route that
  returns a credential to the caller requires `access:write` and every scope that credential
  carries: a pairing link, an MCP sign-in approval, and a link code from a linked environment.
  Revoking is not capped by the caller's scopes.
- **Why the default grant includes management scopes.** `terminal:operate` and
  `orchestration:operate` already grant OS-user execution (which can invoke
  `supaterm auth session issue`), so withholding access management from the default grant would not
  be a real boundary. Narrower clients receive explicit scopes.
- **No recoverable secrets in read models.** Only the creation response returns a raw pairing
  credential; access listings expose metadata only.
- **Pairing-link sessions renew on use.** Browser cookies and bearer tokens share the scoped session
  model. Bearer sessions paired from a plain pairing link, and [peer link](./05_remote.md#peer-links)
  sessions, never get a new token: the session row alone holds the deadline, and use keeps moving it
  out. An open WebSocket counts as use, so a live socket renews its session instead of
  closing. An idle device still ends, and a revoke is final. CLI, desktop, dev-token, and cookie
  sessions keep the fixed lifetime their token carries, so rotating a credential cuts a device off
  ([`SessionStore.ts`](../../apps/server/src/auth/SessionStore.ts)).
- **WebSocket tickets and per-RPC authorization.** Bearer clients mint short-lived tickets over
  authenticated HTTP so long-lived tokens never appear in socket URLs. A ticket names the route it
  opens, the RPC socket or the media routes, so a media ticket handed to an `<img>` or to desktop
  main cannot open the RPC socket. A successful handshake grants no extra authority: every RPC
  declares and checks its required scope in
  [`RpcAuthorization.ts`](../../apps/server/src/auth/RpcAuthorization.ts).
- **Secret references need `providers:manage`.** A request that names a secret for the server to
  read needs `providers:manage` on top of its method's scope, whether the reference is saved in
  settings or used once, as in a secret request answered with a reference. Typed values need only
  the method's scope. Clients hide the secret provider picker from sessions without it.
- **Project scripts need `orchestration:operate`.** The host runs a saved project script itself,
  on worktree creation and when a thread is marked done, so saving one needs
  `orchestration:operate` on top of `settings:write`, whether it arrives in a settings patch or a
  project update. A scheduled task's gate script is the same kind of host command and rides on the
  task's `orchestration:operate` save; agents cannot set one because MCP `schedule_task` omits it.
- **Backward-compatible scope evolution.** Token exchange intersects requested scopes with the
  pairing grant, dropping retired/unknown names and failing before consuming a link if none remain.
  Stored grants are never expanded when scopes split, and unknown stored scopes are dropped rather
  than rejected, so clients and records from other versions keep working.

## Non-standard principals

- **MCP clients (`mcp-client`) are a separate audience.** Outside agents authenticate on `/mcp` via
  PKCE OAuth ([McpOAuth](../../apps/server/src/auth/McpOAuth.ts)), with stateless client
  registration so unauthenticated callers cannot grow server state. Users grant read-only access or
  a runtime-mode ceiling rather than raw scopes. Every non-`/mcp` HTTP and WebSocket route rejects
  `mcp-client` sessions (except the read-only thread relay and client-pairing routes restricted to
  [peer links](./05_remote.md#peer-links)). Every MCP tool must statically declare its access level in
  [`McpToolAccess.ts`](../../apps/server/src/mcp/McpToolAccess.ts), and thread-only tools must still
  refuse outside callers in handlers. Hiding a tool from listings is only discovery.
- **A project's worktree layout commands run only as a person approved them.** The commands come
  from the project folder's `supaterm.json` and run as the server's OS user, so each runs only after
  a client session holding `terminal:operate` approved its exact text for that project.
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) is the only place they run and
  checks the approval, managed policy, and who asked at every run. Recording an approval is a
  client RPC only: `supaterm/no-layout-command-approval-writes` keeps the write side out of every
  other module, MCP tools included. For an agent's own worktree request, a thread below Full access
  gets neither these commands nor the project's setup script, approved or not. The asking thread's
  modes are read when each is about to run, a thread recorded above the administrator's
  `maxRuntimeMode` is not in Full access, and neither is an asking thread that can no longer be
  read. A command that waited for another one's turn is checked again, who asked, file and
  approval, before it starts; one refused then ran nothing, so the project's `remove` does not run
  for it either.
- **A repository's push hooks run for an agent below Full access only as a person approved
  them.** `pull_request_create` pushes as the server's OS user, and Git would run the checkout's
  `pre-push` and `reference-transaction` hooks, which the agent may have written. By the rule
  above for who is in Full access, a thread below it gets every Git command of that call with
  hooks off (`GitVcsDriver.RepositoryHooks`), except the push itself once a person approved the
  hooks by a digest of their contents. Hooks are the files in the hooks directory and the ones
  Git's configuration defines (`hook.<name>.command` with `hook.<name>.event`, which Git 2.54 and
  later run, read from every configuration file Git reads and whatever those include). Off means
  `-c core.hooksPath=/dev/null` on the command line, which every supported Git honors, and
  `hook.<name>.enabled=false` for each configured hook. The driver reads the hooks again as its
  last step before starting that push. If they are not the approved ones, nothing is pushed and
  the person is asked about the hooks as they are now; if none is left to run, the push goes ahead
  with hooks off and no request. A hook file or a setting that cannot be read (anything but a
  missing file) fails the push: unknown never counts as no hook.
  The approved push gets a hooks directory of its own for as long as it runs, made under
  `push-hooks` in the server's state directory (outside every checkout, and not the system temp
  directory), holding one launcher per approved hook that starts the hook by its own path (so
  husky's `$0`-relative lookups still work); a file that appears among the repository's hooks
  during the push is not run, and every configured hook but the approved ones is disabled. Git
  skips a hook file it may not execute and pushes without it, so before Git starts the driver
  writes one more script there the same way and runs it. Unless that script ran and exited 0
  (the directory is on a `noexec` mount, the run was refused, or it did not end in time), nothing
  is pushed and the tool says the hooks could not be started. That is checked for the launchers
  only: a hook the launcher cannot start in turn fails the push in Git, as any failing hook does.
  Windows has no such permission and is not checked. The digest covers what it names and no more:
  each configured hook's name, command and the points of the push that start it, each hook file Git
  starts and, where that file is the shim husky 9 and Vite+ install (`. "$(dirname "$0")/h"`), the
  runner `h` beside it and the script of the hook's name one directory up, such as
  `.husky/pre-push`. A named file edited after that last read and before Git starts it runs as
  edited, as does a configured hook added in that time.
  Only hooks are limited: other programs Git's configuration can name for a push, such as
  `core.sshCommand`, a credential helper or a remote helper, run as configured.
  The tool asks by MCP elicitation
  ([`McpClientInput`](../../apps/server/src/mcp/McpClientInput.ts)): a sessionless client is
  answered with the request and calls the tool again with the reply, so a handler that asks must
  be safe to run from the start twice. It reads that reply before any push
  (`McpClientInput.answered`): a decline pushes nothing, whatever the hooks are by then. A call
  asks at most three times; the request's state carries the count, so it holds across a
  sessionless client's calls. A client that cannot be asked gets the push with hooks off.
  The Claude and Codex adapters never answer a request Supaterm's own tool made, whatever the
  turn's runtime mode and whatever was allowed for the session: it always reaches the person.
  In those threads the approval is the person's answer in the app, not the client's reply. The
  request is kept with the thread's MCP session under an id of its own and the state it was
  asked for; the adapter, which receives the person's pending-request response, leaves the
  answer with the thread's requests that ask that message; and the tool pushes only when the
  request the reply names (by the id in its state) holds an approval for that state. That reads
  the request once and ends it. A reply of "accept" for a request the person did not approve,
  or one that is gone because the server restarted or the thread's session was replaced, pushes
  nothing: the tool fails saying Supaterm has no approval from the person, and the next call
  asks again. A decline or cancel in the reply pushes nothing whatever the app recorded.
  For a client Supaterm shows no request for (an outside MCP client that declared elicitation,
  or a provider whose adapter does not pass on the person's answer), the client's reply is all
  there is and is taken as the person's answer.
  What those files go on to run, such as a package script or a file they source, is not part of
  the digest, so an approval is for the named files and not for everything the push executes.
- **Peer-link client pairing.** Only a full-access peer link may mint a one-time client pairing on
  the linked environment (since full-access agents can already run `supaterm auth pairing create`).
  The linked side enforces this itself, and the operation stays a human-triggered RPC/HTTP route
  rather than an MCP tool. The same route mints a code that links another environment at a chosen
  access level, and the linking side's RPC requires the caller to hold that level's scopes.

### Guest credentials are scoped to one share

A thread has one link with one permission, and anyone who has the link can join under a name they
choose. [GuestShareService](../../apps/server/src/guest/GuestShareService.ts) signs tokens for one
share on the thread projection. They are never `SessionStore` rows, so no RPC, WebSocket or MCP route
accepts one. Nothing about a guest is stored when they join: the link's credential is derived from the
share id with a server key, and the session a guest gets back is a signed statement of who they said
they are. Closing, resetting or archiving the share revokes every token for it, which is also the only
way to remove one person, since they could join again. Who is here now is the set of open streams.

The share id is stable so the owner can read the link again. Doing so hands out what the link allows,
so creating it, reading it and changing its permission each need `access:write`, plus
`orchestration:operate` when the link lets guests send. "Can send" lapses to "Can suggest" by the
clock, with no event, so ask `guestShareAccess` what a link allows and never read `permission`. A share
without a `permission` is a one-time link from before links were reusable. It must stay closed, because
its owner agreed to one guest.

A relay link opens a static viewer at `guest.supaterm.com/v1/`. Each share has its own relay-only
iroh endpoint derived from the server key and share id. The browser learns the endpoint, relay
and credential from the fragment. Its WebAssembly client authenticates the endpoint and speaks only
`supaterm/guest/1`. The helper forwards these streams to a separate listener that handles only guest
operations, and which share's endpoint carried a request comes from that listener. A session for a
Tailscale link is refused there, so holding one never replaces being on the tailnet. The browser's
own endpoint key means nothing; the session in each request says who the guest is.

A static host sees page requests and a relay sees connection metadata. Neither needs thread data
or invite credentials. The delivered JavaScript can see both. Treat control of the viewer deployment
as access to future guest sessions. Keep the viewer on its own origin without analytics or third-party
scripts.

For Tailscale HTTPS, [guestFront](../../apps/server/src/guest/guestFront.ts) answers a guest
route only for a request from loopback that carries the `Host` the guest dialed and
`X-Forwarded-Proto: https`, which is how the HTTPS front on the machine forwards. A request from the
relay tunnel or straight from the network gets a 404, and so does every guest if the front stops
sending those headers. Writes also need an `Origin` equal to that address, because the guest session
is a cookie. The share stores the host it was created for, and
[GuestAddress](../../apps/server/src/guest/GuestAddress.ts) is the one place that says whether this
server still serves that host.

A link that lets its guests send does not get a second message path. The guest's message is the
owner's `message.dispatch` command, and the fact that a guest sent it travels beside the command in
[GuestDispatch](../../apps/server/src/orchestration-v2/GuestDispatch.ts), which no wire schema can
set. The orchestrator checks the share again under the thread lock, so a link the owner ended or
lowered a moment earlier cannot start a turn. Raising the thread's runtime mode lowers such a link to
"Can suggest" instead of widening it.

What a guest may answer is one function,
[`guestRequestAction`](../../packages/contracts/src/guestStream.ts), used by the server to decide
and by the guest page to show buttons. It allows accept and decline on a single action and answers
to questions, only where the provider is known to treat a decline as refusing that one action (on
others a decline can end the run), and never for a request a subagent raised. A provider adapter
marks a request `ownerOnly` when it knows more than the request's node shows: a subagent asked
before its tool call was known, or an accept grants more than the action shown, as a Codex
permissions request does for the rest of the turn.

### Reusable dev credential

Web development servers can accept a fixed `SUPATERM_DEV_AUTH_TOKEN` across worktrees and ports on
one hostname (see the [development runbook](../operations/00_development.md#reusable-dev-credential)).
It grants administrative access and is ignored by desktop and non-development servers.

Each environment hashes the value into its own database record and keeps independent SQLite state,
signing keys, and revocation state. Normal credentials always take precedence: a rejected normal
credential never falls back to the reusable dev credential.

## The environment is the filesystem boundary

Projects are organizational boundaries, not filesystem sandboxes. `filesystem:read` permits reading
any file the server's OS user can read (for example, artifacts an agent writes in a temp directory,
or a folder a worktree links in from outside it). Writes stay inside the workspace root, symlinks
included; see [`WorkspaceFileSystem.ts`](../../apps/server/src/workspace/WorkspaceFileSystem.ts).

Signed asset URLs are bearer credentials for a single canonical file, rechecked by device/inode
identity on serve ([`AssetAccess.ts`](../../apps/server/src/assets/AssetAccess.ts)). They never
grant access to sibling files, with one exception: the URL of an HTML page opened from a workspace
also serves the files that page loads (styles, scripts, images, media, fonts and other pages) from
the page's own folder and the folders below it. It serves no hidden file, and no file that a link
in that folder points to outside it. Because `filesystem:read` is checked only at mint time, an
issued URL remains valid until it expires even if the session or grant is revoked.
