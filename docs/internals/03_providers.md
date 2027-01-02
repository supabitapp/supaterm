# Providers

Provider protocols, account ownership, permissions, and capabilities belong at the
[adapter boundary](../../packages/provider-core/src/server/ProviderAdapter.ts). Orchestration and
clients read declared capabilities, never provider names.

## Choose the integration shape

- **Generic [ACP](../user/providers-acp.md) follows the spec.** No per-agent branches, private vendor
  RPC or HTTP calls, and no readers for a vendor CLI's credentials or history. An agent that lacks
  part of the spec degrades through capabilities. Decline workarounds for violations and ask the
  author to report them to the agent's maintainer with a minimal protocol transcript and the spec
  section. Missing portable capabilities belong in the ACP spec; vendor-neutral primitives, such as
  shared ACP text generation, are welcome here.
- **A dedicated driver needs a maintainer's explicit decision to own it.** Existing ones set no
  precedent. ACP flavors over [`provider-acp`](../../packages/provider-acp) are for first-party
  drivers that need behavior outside the spec. Native adapters are for non-ACP protocols.
- **Package boundaries.** Providers live in `packages/provider-<name>`, with
  [Pi](../../packages/provider-pi) as the reference. Server code imports only
  `@supaterm/provider-core/server/*`, contracts and shared, and reaches host capabilities through
  `ProviderHost`. Client definitions (`./client`) stay browser- and React Native-safe.

## Identity

- App IDs are primary and provider IDs are refs. Never match a native ID without its provider,
  session and thread scope. A child's turn completion never closes its parent's run.
- Route by provider instance, not driver kind. Sessions, catalogs and credentials belong to an
  instance, so two accounts on one driver share no mutable state. Strip ambient credentials the
  instance did not configure.

## Honest capabilities and permissions

- **Declare only what the provider supports.** A capability left on that fails at runtime is a bug.
  Turning off fork, rollback, steering or subagents lets orchestration degrade cleanly, for example
  to a portable context handoff.
- **Never emulate a permission mode.** Expose only modes the provider enforces natively and never
  fake one by auto-answering approvals. A stored mode that is no longer offered falls back to
  Supervised. Pass native approval and question option IDs through unchanged, and make every request
  declinable. A misleading permission claim in Supaterm is a Supaterm bug: fix it in shared code.
- **A captain only talks and coordinates.** Leave out Supaterm's general instructions, because its
  brief comes with its messages, and remove the agent's own tools where the provider allows it. Its
  calls to Supaterm's tools ask for approval as in any thread of its mode. Limits set for the
  captain's own session must never narrow the modes of the threads it runs.
- **Startup phases come from real signals.** Report `startupPhase` only from a notification or an
  awaited request with one meaning, never a timer, and clear it once the provider can be doing
  something else. A session that serves several threads names the one it describes with
  `startupPhaseThreadId`. A live session with no process reports `launch` only while no turn is open,
  because an open turn, even one being stopped, would read as starting. Nothing emitted during
  `openSession` is visible. Turn start republishes `runtime.providerSession`, so a phase that spans
  it must be on that record.
- **Reject conversation rollback before touching files** when the provider cannot roll back (see
  [checkpoints](./01_architecture.md#turn-completion-and-checkpoints)).

## Process, setup, and security boundaries

- **Health checks stay passive.** A background status or model probe never starts MCP servers, runs
  hooks or launches a login flow. Keep heavier probes for explicit refresh or setup.
- **Share a process only when its sessions are isolated.** A
  [shared process](../../packages/provider-acp/src/server/SharedAcpProcess.ts) must isolate MCP
  headers, working directories and cancellation, and closing a session must end its background work.
  Never put a thread's credential in the shared environment. Antigravity threads each get their own
  process unless the instance opts in to sharing. A thread that needs an MCP command launched by the
  agent gets its own process either way, because the agent keeps those commands until it exits.
- **Update only a provably owned install.** Prove ownership from the resolved executable path, or use
  a self-updater that checks its own install. Ambiguous, pinned and read-only installs (such as Nix)
  stay manual.
- **Attachments stay outside the project workspace**, even when a provider's sandbox makes that
  inconvenient.
- **Supaterm MCP tools.** Pass the thread's authenticated MCP server to the provider, and keep turns
  working if it is unreachable.

## Model manifest

The bundled [`model-manifest.json`](../../apps/server/src/provider/model-manifest.json) and the copy
fetched from `main` are ranked by `updatedAt`, so **bump `updatedAt` on every edit**. Declare
broken-version minimums in the manifest policy, not as driver constants. Test with synthetic model
names so adding a model never means editing tests.

## Cross-provider traps and testing

Replay fixtures recorded from the real provider through the real orchestrator, adapter and
projections. Hand-written frames only guess at wire behavior; keep unit tests for pure logic and
failures a provider cannot produce on demand. Drive new adapters through
`@supaterm/provider-testing/adapterHarness`, register each in
`@supaterm/provider-testing/adapterContract`, and reuse `@supaterm/provider-acp/testing` across ACP
flavors.

These have broken more than one adapter:

- **Lazy config.** Options are often advertised only after a session opens or a model runs. Wait for
  them, and skip a stored option that is not offered.
- **`"Default"` is a sentinel.** Never send it. Clear the session's model selection instead.
- **Early Stop.** Cancelling before the provider registers the prompt can be ignored or strand the
  session. Gate Stop on the provider's turn-start signal.
- **Work outliving a turn.** Background tasks, subagents and continuations can report after the turn
  ends. Route them by subagent, not by active run, and report pending work so idle cleanup does not
  kill the session. Providers do not report detached servers, such as a dev server or a database,
  so check for listeners before replacing a process. A shared process ends with its last thread.
- **Terminal settlement.** Completion, Stop, provider error and process exit must all settle open tool
  calls, subagents and pending requests.
- **Usage limits.** Report quota limits as `usage_limit`, with the reset time when known. When the
  provider tells a short rate limit apart, keep the ordinary failure class and set `rateLimited` on
  the event.
- **Symlinked workspaces.** Test a symlinked path such as macOS `/tmp`. Providers that compare
  canonical paths break when cwd handling disagrees.
