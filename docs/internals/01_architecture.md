# Architecture

Run work in the environment that owns the workspace, even when the desktop app bundles a local
server. A remote client never substitutes its own filesystem, provider credentials or machine state.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state
  and project files.
- **Client runtime (`packages/client-runtime`).** Owns [connections](./09_connection-runtime.md) and
  domain state for every client, so reconnect and multi-environment behavior cannot diverge.
  Clients supply platform services and UI.
- **Contracts (`packages/contracts`).** The wire boundary between independently versioned clients
  and servers. An authenticated socket does not authorize every method on it; see
  [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*` and the server's adapters).** Protocol quirks stay behind an
  adapter. Orchestration and clients read capabilities, never provider names. See
  [providers](./03_providers.md).

## Mixed versions

Every build with the same [protocol version](./09_connection-runtime.md#protocol-version-gate)
connects to every other. Gate a newer server feature on a capability the environment advertises.
Everything else rests on how each side reads what the other sends:

- A closed set the server sends (a literal or tagged union, or an array of either) decodes through
  the forward-compatible helpers in [`baseSchemas.ts`](../../packages/contracts/src/baseSchemas.ts),
  which drop unknown values. A decode failure ends the whole subscription, and on the config stream
  it takes the connection down.
- A field added to a response is optional, because older servers omit it. A field a supported older
  client reads stays. Keep a new value out of a set such a client decodes as closed and carry it
  another way, as pull request listings carry branch deletion in `deleteBranch`.
- Clients resend a project's whole settings override entry. A key added after a shipped client goes
  in `OVERRIDE_KEYS_OLDER_CLIENTS_OMIT` in
  [`serverSettings.ts`](../../packages/shared/src/serverSettings.ts), or that client erases it.
- An RPC an older server lacks fails only that request, and the socket stays up.

## Settings ownership

Client preferences stay in the current client. Environment defaults and project overrides stay on
their server, and a write to an unavailable environment never goes to another one.
**All environments** edits the currently connected servers once. It is not a lasting default.

## Durable intent and side effects

- A command acknowledgement means intent committed, not that provider, checkpoint or follow-up work
  finished. [EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events,
  projections, receipts and outbox effects in one transaction, then notifies subscribers.
- Keep external I/O out of that transaction. A command decision may make short local reads to
  validate its request, such as checking that a move's destination exists or resolving the real
  paths a rewind would touch.
- The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs one thread's
  effects in order and different threads in parallel. A provider call can hang indefinitely. It
  blocks only its own thread, its worker slot moves on, and Stop can overtake a steer the provider
  is holding. Effects tied to a lost provider process are retired on recovery, never replayed.
- The event log keeps a bounded replay window, so it cannot rebuild projections.
  [ProjectionMaintenance](../../apps/server/src/orchestration-v2/ProjectionMaintenance.ts) keeps
  only the old events current readers need; a new reader of old events adds them to its keep-list.
  Retained events must stay decodable across upgrades, because startup decodes stored history.
- Steps (tool calls, their output, reasoning) are not permanent. With the Labs setting
  `deleteOldToolCalls` on,
  [step retention](../../apps/server/src/orchestration-v2/StepRetention.ts) deletes them without an
  event. A reader must not treat a missing step as an error. Output that has to last belongs in a
  message, an attachment or a row flagged `inline_work_output`. The same pass drops a finished
  step's execution node, so follow a step to its attempt through the item.

## Turn completion and checkpoints

- Provider duration and activity end with the provider turn. Late checkpoint, diff and PR work must
  not extend either.
- A run is `completed` when its provider turn ends, and its checkpoint is captured afterwards. Until
  that capture commits, readers show it as pending and command decisions still see the run as
  `waiting`, so steers, queued turns, rollback and restore line up behind it.
- Checkpoints use hidden Git refs and never add commits to the user's branch. If the provider cannot
  roll back its conversation, reject the revert before touching files.
- Only the server marks threads done. The
  [thread done service](../../apps/server/src/orchestration-v2/ThreadDoneService.ts) applies the pull
  request and inactivity rules without a connected client. Clients render the persisted state rather
  than deriving it from local clocks or PR caches.

## Desktop native modules

Electron main never loads a native module on the startup path. Import each one with `import()`
where a feature first needs it.
