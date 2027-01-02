# Environment authentication

The environment issues its own sessions and authorizes every method itself. The
[Encrypted Relay](./06_encrypted-relay.md) only carries encrypted bytes and never issues, holds or
checks a session. A relay pairing link carries an ordinary pairing credential that the environment
redeems. See [SECURITY.md](../../SECURITY.md) for the threat model.

## Scoped sessions and delegation

- **Narrowing only.** Exchanging a bootstrap credential can narrow a grant, never widen it. Client
  labels and device metadata have no authorization role.
- **`access:write` hands out what the session holds and revokes anything.** Every route that
  returns a credential requires `access:write` and every scope that credential carries: a pairing
  link, an MCP sign-in approval, and a link code from a linked environment. Revoking is not capped
  by the caller's scopes.
- **Why the default grant includes management scopes.** `terminal:operate` and
  `orchestration:operate` already grant OS-user execution, which can run
  `supaterm auth session issue`, so withholding access management would not be a real boundary.
- **No recoverable secrets in read models.** Only the creation response returns a raw pairing
  credential.
- **Pairing-link sessions renew on use.** Bearer sessions from a plain pairing link, and
  [peer link](./05_remote.md#peer-links) sessions, never get a new token: the session row alone
  holds the deadline, and use, including an open WebSocket, moves it out. CLI, desktop, dev-token
  and cookie sessions keep the fixed lifetime their token carries
  ([`SessionStore.ts`](../../apps/server/src/auth/SessionStore.ts)). Revocation is permanent. The
  desktop app replaces its own expired or revoked local session from its server's bootstrap secret;
  paired remote clients need a new link.
- **Handshakes grant nothing extra.** Bearer clients mint short-lived tickets over HTTP so long-lived
  tokens never appear in socket URLs. A ticket names the route it opens, so a media ticket cannot
  open the RPC socket. Every RPC declares and checks its scope in
  [`RpcAuthorization.ts`](../../apps/server/src/auth/RpcAuthorization.ts).
- **Secret references need `providers:manage`** on top of the method's scope, whether saved in
  settings or used once to answer a secret request. Typed values need only the method's scope.
  Clients hide the secret picker from sessions without it.
- **Project scripts need `orchestration:operate`** on top of `settings:write`, on every path,
  because the host runs them itself. That covers a settings patch, a project update, writing a file
  named `supaterm.json` over RPC, and turning one of its scripts on or off. A scheduled task's gate
  script is the same kind of command; MCP `schedule_task` omits it so agents cannot set one.
- **`supaterm.json` setup and done scripts run by themselves only as a person approved them, from
  the project's checkout.** They share the approval rule and table of worktree layout commands
  below, and [`ProjectActions.automatic`](../../apps/server/src/project/ProjectActions.ts) checks it
  at every run. Unlike a layout command, an unapproved script is skipped and the thread still
  starts. The checkout's file counts, never the worktree's, so a branch cannot even ask for another
  command. A script a person runs from a menu or saved in settings is that person's choice. The
  approval covers the command, not the files it runs: `node scripts/setup.ts` runs a pull request's
  version in its worktree.
- **Scopes evolve without breaking old records.** Token exchange intersects requested scopes with
  the pairing grant, drops retired or unknown names, and fails before consuming a link if none
  remain. Stored grants never expand when scopes split, and unknown stored scopes are dropped, not
  rejected.

## Non-standard principals

- **MCP clients (`mcp-client`) are a separate audience.** Outside agents authenticate on `/mcp` via
  PKCE OAuth ([McpOAuth](../../apps/server/src/auth/McpOAuth.ts)), with stateless client
  registration so unauthenticated callers cannot grow server state. Users grant read-only access or
  a runtime-mode ceiling, not raw scopes. Every other HTTP and WebSocket route rejects these
  sessions, except the read-only thread relay and client-pairing routes for
  [peer links](./05_remote.md#peer-links). Every tool declares its access level in
  [`McpToolAccess.ts`](../../apps/server/src/mcp/McpToolAccess.ts), and thread-only tools still
  refuse outside callers in their handlers. Hiding a tool from listings is only discovery.
- **Local MCP commands belong to one provider session.** Only its current credential can use its
  gateway routes. Worktrees of a project share discovery replies on disk, so keep credentials,
  command arguments and environment settings out of those files.
- **Worktree layout commands run only as a person approved them.** They come from the project
  folder's `supaterm.json` and run as the server's OS user, so a client session holding
  `terminal:operate` must approve the exact text for that project.
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) is the only place they run, and it
  checks the approval, managed policy and caller at every run, again after waiting for another
  command. A refused command ran nothing, so the project's `remove` does not run for it either.
  Recording an approval is a client RPC only; `supaterm/no-layout-command-approval-writes` keeps it
  out of every other module.
- **Below Full access, an agent's own worktree request gets neither layout commands nor the setup
  script**, approved or not. The asking thread's modes are read when each is about to run. A thread
  recorded above the administrator's `maxRuntimeMode`, or one that can no longer be read, does not
  count as Full access.
- **Push hooks run for an agent below Full access only as a person approved them.**
  `pull_request_create` pushes as the server's OS user, and the agent may have written the
  checkout's `pre-push` and `reference-transaction` hooks. Every Git command of that call runs with
  hooks off (`GitVcsDriver.RepositoryHooks`), except the push once a person approved a digest of the
  hooks' contents.
  - Cover hook files and hooks Git's configuration defines (`hook.<name>.command`, Git 2.54 and
    later, from every file Git reads and its includes). Off means `core.hooksPath=/dev/null` and
    `hook.<name>.enabled=false` on the command line.
  - Read the hooks again as the last step before the push. Changed hooks push nothing and ask
    again. If none are left, push with hooks off. A hook file or setting that cannot be read, other
    than a missing file, fails the push.
  - The approved push gets its own hooks directory in the server's state directory, never in a
    checkout or the system temp directory, with one launcher per approved hook. Git skips a hook it
    may not execute and pushes anyway, so the driver first proves a script there runs, and pushes
    nothing if it does not. Windows has no such permission and is not checked.
  - The digest covers each configured hook's name, command and events, each hook file and, for the
    shim husky 9 and Vite+ install, its runner `h` and the script one directory up. It does not
    cover what those files run, edits after the last read, or other programs Git's configuration
    names, such as `core.sshCommand` or a credential helper.
- **Asking by MCP elicitation** ([`McpClientInput`](../../apps/server/src/mcp/McpClientInput.ts))
  can restart a tool: a sessionless client calls again with the reply, so the handler must be safe
  to run twice and reads the reply before any side effect. A call asks at most three times, counted
  in the request's state. A decline or cancel always stops the push. A client that cannot be asked
  gets the push with hooks off.
- **In Supaterm's own threads the approval is the person's answer in the app**, not the client's
  reply. The Claude and Codex adapters never answer a request Supaterm's own tool made, whatever the
  runtime mode. The tool pushes only when the exact request the reply names holds a recorded
  approval for that state, and reading it uses it up. An "accept" without one, for example after a
  restart, pushes nothing and the next call asks again. Where Supaterm shows no request (an outside
  client that declared elicitation, or an adapter that does not pass the answer on), the client's
  reply is taken as the person's answer.
- **Peer-link client pairing.** Only a full-access peer link may mint a one-time client pairing on
  the linked environment, because its agents can already run `supaterm auth pairing create`. The
  linked side enforces this, and it stays a human-triggered route rather than an MCP tool. The same
  route mints a code that links another environment at a chosen access level, and the linking side's
  RPC requires the caller to hold that level's scopes.

### Share links are not sessions

Product text says share link. The code calls the people it lets in guests.

- [GuestShareService](../../apps/server/src/guest/GuestShareService.ts) signs one token per share,
  and everyone with the link carries it. It is never a `SessionStore` row, so no RPC, WebSocket or
  MCP route accepts it. The token is derived from the share ID with a server key, so closing,
  replacing or archiving the share revokes it for everyone.
- Creating a link needs `access:write` and what the link hands out: `orchestration:read`, plus
  `orchestration:operate` for a link that lets guests send.
- Guests have no identity. The ID that keeps one guest from using up the rate limit is whatever
  their connection claims, so nothing else may depend on it.
- The page ([GuestPage](../../apps/web/src/components/guest/GuestPage.tsx)) sends the token as a
  bearer header, never a cookie, so another site cannot act for a guest. It reaches the host only
  through the relay, on an
  [endpoint of its own](./06_encrypted-relay.md#share-links-get-their-own-endpoint), and
  [guestFront](../../apps/server/src/guest/guestFront.ts) answers nothing that came another way.
- There is no second message path. A guest's message is the owner's `message.dispatch` command, and
  [GuestDispatch](../../apps/server/src/orchestration-v2/GuestDispatch.ts) carries who sent it beside
  the command, where no wire schema can set it. The orchestrator checks the share again under the
  thread lock. Raising the thread's runtime mode ends a sending link instead of widening it.
- A captain's guests see what its chat shows its owner, because its hidden work names other threads
  and quotes them. Guests who can send also get its requests.
  [`isShownToGuest`](../../apps/server/src/guest/guestItems.ts) and `isShownByCaptain` in
  [`captain.ts`](../../packages/client-runtime/src/state/captain.ts) hold the same rule, so change
  them together.
- `ThreadGuestShare` still encodes `guestName` and `messages`, always empty: clients from before
  share links fail to decode a whole thread without them.
- [`guestRequestAction`](../../packages/contracts/src/guestStream.ts) alone decides what a guest may
  answer, for the server and the page's buttons: accept or decline on a single action, and answers
  to questions. It allows neither where a decline can end the run, nor for a request a subagent
  raised. An adapter marks a request `ownerOnly` when it knows more than the request's node shows,
  such as an accept that grants more than the action shown.

### Reusable dev credential

Web development servers can accept a fixed `SUPATERM_DEV_AUTH_TOKEN` across worktrees and ports on
one hostname (see the [development runbook](../operations/00_development.md#reusable-dev-credential)).
It grants administrative access. Desktop and non-development servers ignore it. Each environment
keeps its own database record, signing keys and revocation state. A rejected normal credential never
falls back to it.

## The environment is the filesystem boundary

Projects are not filesystem sandboxes. `filesystem:read` covers any file the server's OS user can
read, such as an artifact an agent writes in a temp directory. Writes stay inside the workspace root,
symlinks included; see
[`WorkspaceFileSystem.ts`](../../apps/server/src/workspace/WorkspaceFileSystem.ts).

Signed asset URLs are bearer credentials for one canonical file, rechecked by device and inode on
serve ([`AssetAccess.ts`](../../apps/server/src/assets/AssetAccess.ts)). `filesystem:read` is checked
only when they are minted, so a URL works until it expires even if the session is revoked. The URL of
an HTML page opened from a workspace also serves the files that page loads from its own folder and
below, but no hidden file and no file a link there points to outside the folder.
