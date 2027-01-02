# Glossary

Shared vocabulary across Supaterm. Architecture and lifecycle constraints belong in the
[architecture](./01_architecture.md).

## Workspace and conversation

| Term               | Meaning                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Environment        | One running server and the machine, credentials, workspace access, and state it owns.                                         |
| Client             | A web, desktop, or mobile UI connected to an environment. The desktop app can also host a server.                             |
| Project            | An environment-local workspace record rooted at a directory.                                                                  |
| Workspace root     | The project's base filesystem directory on the environment.                                                                   |
| Worktree           | A separate Git checkout a thread can use instead of the project's main checkout.                                              |
| Thread             | The durable conversation and work history for a project. Survives provider process exits.                                     |
| Captain            | A thread that only coordinates. The threads it starts or takes over are its subagents. Its chat hides its own work.           |
| Turn               | One user-to-agent cycle (a run). Provider work can end before checkpoint and diff work settles.                               |
| Supaterm home      | The base data directory. Runtime state normally lives under its `userdata` directory.                                         |
| Linked environment | Another environment this one signed in to as an outside agent, so its agents can work there. Code calls the link a peer link. |
| Fleet              | Computers and apps that trust each other through signed approvals. See [Fleet](./19_fleet.md).                                |
| Enrollment         | One approved membership in a fleet. Pairing the same device again makes another.                                              |

## Orchestration

| Term                    | Meaning                                                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command                 | A request to change domain state. Accepting it means intent committed, not that side effects finished.                                                                                |
| Event                   | A persisted fact produced by a command.                                                                                                                                               |
| Orchestrator            | The service that serializes commands and decides their events from current state.                                                                                                     |
| Projection / read model | A persisted view of current state, committed in the same transaction as the events that change it.                                                                                    |
| Command receipt         | A durable record of a command's result, used to make retries idempotent.                                                                                                              |
| Outbox effect           | Side-effect intent committed with the events, such as starting a provider turn or capturing a checkpoint.                                                                             |
| Effect worker           | The worker that runs outbox effects after commit and feeds their results back as commands.                                                                                            |
| Run stage               | The group `RUN_STAGE` in contracts puts a run status in: queued, setup, running, draining, or settled (final). Its predicates define an interruptible, in-progress, or unsettled run. |

## Providers and checkpoints

| Term              | Meaning                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Provider          | The agent runtime Supaterm controls, such as Codex or Claude Code.                                           |
| Driver            | The integration for a provider kind.                                                                         |
| Provider instance | One configured provider, with its own settings and lifecycle. Multiple instances can use the same driver.    |
| Adapter           | The boundary translating a provider's native protocol into Supaterm operations and events.                   |
| Session           | The provider runtime attached to a thread. A session can be stopped and resumed without deleting the thread. |
| Runtime mode      | The thread's permission policy. See [permission modes](../user/permission-modes.md).                         |
| Checkpoint        | A saved workspace state used for diffs and restore, stored as a hidden Git ref.                              |
