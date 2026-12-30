# Architecture

Supaterm keeps execution in the environment that owns the workspace. Web, desktop, and mobile
clients control it over authenticated RPC. A remote client must never substitute its own filesystem,
provider credentials, or machine state for the environment's. The desktop app bundles a server,
but its renderer follows the same boundary.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state,
  and project files. Provider CLIs run as its subprocesses.
- **Client runtime (`packages/client-runtime`).** Owns shared connection management and domain
  state across web, desktop, and mobile so reconnect and multi-environment behavior do not diverge.
  Clients supply platform services and UI. See [connection runtime](./09_connection-runtime.md) and
  [remote environments](./05_remote.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between independently versioned
  clients and servers. Subscriptions send only the state a client needs. Authentication of a socket
  does not authorize every method on it; see [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*` and the server's adapters).** Provider-specific protocols and
  quirks stay behind an adapter, which translates them into orchestration events. Orchestration and
  clients read capabilities, never provider names. See [providers](./03_providers.md).

## Mixed versions

Clients and environments upgrade independently, and every build with the same
[protocol version](./09_connection-runtime.md#protocol-version-gate) connects to every other. A client gates a newer server
feature on a capability the environment advertises. Everything else rests on how each side reads
what the other sends:

- A closed set the server sends (a literal or tagged union, or an array of either) decodes through
  the forward-compatible helpers in [`baseSchemas.ts`](../../packages/contracts/src/baseSchemas.ts),
  so an unknown value is dropped. A decode failure ends the whole subscription, and on the config
  stream it takes the connection down.
- A field added to a response is optional, because older servers omit it. A field a supported older
  client reads stays. A new value that such a client decodes as a closed set stays out of server
  output; carry it some other way, as pull request listings carry branch deletion in `deleteBranch`.
- Clients resend a project's whole settings override entry. A key added after a shipped client goes
  in `OVERRIDE_KEYS_OLDER_CLIENTS_OMIT` in
  [`serverSettings.ts`](../../packages/shared/src/serverSettings.ts), or that client erases it.
- An RPC an older server lacks fails only that request, and the socket stays up.

## Settings ownership

Client preferences live in the current client; environment defaults and project overrides live on
their owning server. An unavailable settings target must never fall back to another environment.
**All environments** is an explicit bulk edit of currently connected servers, not a durable global
default or sync promise.

## Durable intent and side effects

Clients send typed WebSocket requests, and the server turns each state change into a command.
Orchestration state is decided as events, and persisted projections are the source of truth once
applied. The [orchestrator](../../apps/server/src/orchestration-v2/Orchestrator.ts) serializes
commands and decides events from current state.
[EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events, persisted
projections, command receipts, and outbox effects in one database transaction, then notifies
subscribers.

The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs side effects after
commit and feeds results back as commands. A command acknowledgement therefore means intent
committed, not that provider, checkpoint, or follow-up work finished. Keep external I/O out of the database transaction.
Command decisions may make short local reads to validate the request. A move checks that the
destination exists. A rewind resolves real paths to exclude worktrees another thread shares.
Effects tied to a lost provider process are retired
on recovery rather than replayed. One thread's effects run in order, and different threads run in
parallel. A provider call can hang indefinitely: it keeps blocking its own thread, but its worker
slot moves on to other work after a short wait, and a Stop can still overtake a steer the provider
is holding.

The event log retains only a bounded replay window, so projections cannot be rebuilt from scratch
from the log. [ProjectionMaintenance](../../apps/server/src/orchestration-v2/ProjectionMaintenance.ts)
keeps only the old events current readers need, so a new reader of old events must add them to its
keep-list. Retained events must remain decodable across upgrades: schema changes affect stored
history at startup, not just live RPC traffic.

Projected steps (tool calls, their output, reasoning) are not permanent either. Where the Labs
setting `deleteOldToolCalls` is on,
[step retention](../../apps/server/src/orchestration-v2/StepRetention.ts) deletes them in the
background, without an event: the text a person or a later provider needs is in the messages. A
feature must not depend on an old step or its output, and a reader must not treat a missing one as
an error. Output that has to last belongs in a message, an attachment, or a row flagged
`inline_work_output`. The same pass drops a finished step's execution node, because it repeats the
step's item, so follow a step to its attempt through the item.

## Turn completion and checkpoints

A provider turn ending and follow-up work settling (checkpoints, diffs, PR sync) are separate
milestones. Late finalization must not keep the client showing provider work as active or extend
recorded provider duration.

A run is `completed` when its provider turn ends; the turn-end checkpoint is captured afterwards as
an outbox effect, ordered behind the thread's earlier effects. Until that capture commits, readers
treat the missing checkpoint as pending, and command decisions still see the run as `waiting`, so
steers, queued turns, rollback and restore line up behind the capture.

Checkpoints use hidden Git refs so workspace snapshots never add commits to the user's branch.
Reverting a checkpoint must coordinate workspace state with the provider conversation: if the
provider cannot roll back its conversation, reject the revert before touching the filesystem.

Marking threads done is server-owned. The
[thread done service](../../apps/server/src/orchestration-v2/ThreadDoneService.ts) applies the pull
request and inactivity rules without a connected client. Clients render the persisted done state
rather than deriving it from local clocks or PR caches.

## Desktop native modules

Native modules never load on the Electron main process startup path. Main imports each one lazily
with `import()` where a feature first needs it, never as a top-level import.

See the [glossary](./00_glossary.md) for shared terms and the
[development runbook](../operations/00_development.md) for setup and checks.
