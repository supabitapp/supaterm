# Server updates

## Launcher ownership and compatibility

A [stable launcher](../../apps/server/src/serviceLauncher.ts) owns the runtime selected by systemd,
launchd, or Task Scheduler and is the only runtime writer of durable service state. Server children
request updates over inherited IPC. Foreground CLI processes do not self-update.

- Remote updates replace only the server child, so every service keeps its old launcher after a
  launcher-protocol bump. Keep new runtimes compatible with the previous protocol unless impossible,
  and check it during preflight.
- Stage and preflight an exact version before publishing an immutable runtime, so restarts never
  depend on npm cache eviction or a moving tag.
- Only the running launcher can confirm that it extends the trial deadline during migrations. The
  protocol version and the service definition cannot tell, and the first launchers that did so never
  advertised it, so a missing flag means unknown. Without confirmation, the staged build refuses
  after a previous timeout, under a two-minute launcher, or for a large database with an expensive
  migration pending. It counts live SQLite pages, because a database keeps space it no longer uses.
- The 32 GiB threshold comes from an incomplete migration that took over 36 seconds per GiB outside
  the memory cache. Refusing leaves the server available for a local upgrade. Revisit the migration
  cutoff when a migration rebuilds indexes over all turn items, events, or messages.
- Older services omit the database path, and preflight derives it from the service's
  `SUPATERM_HOME`. Without either it can only verify protocol compatibility.
- A local `supaterm update` recovers a service that would time out, because it starts a new launcher
  and clears the inherited context. Older CLIs pass that context through, and an agent shell without
  a thread ID looks like a server request, so recovery instructions send users to a terminal outside
  Supaterm.

## Commit boundary and database rollback

1. **Record the pending update durably** (atomic rename and fsync) before stopping the old child.
2. **Snapshot the database**, and refuse the update if the snapshot will not fit on disk.
   - Copy the main file under a WAL read transaction while the server runs, as a reflink on Linux
     where the filesystem allows. A fragmented file can take as long to clone as to copy, and
     neither should count as downtime.
   - The space check only covers a clone, so a failed reflink falls back to the offline copy, not to
     a full copy beside the live server.
   - Before the clone, the launcher retries a best-effort checkpoint. A checkpoint that writes the
     main file mid-clone stalls every reader on XFS. A long-running reader can still prevent it, and
     the clone goes ahead because correctness comes from the WAL.
   - Clone after the stop where a live clone blocks every read: macOS `cp -c`, XFS before Linux 6.7
     and btrfs before 6.10.
   - After shutdown, copy the WAL and check that SQLite sees the same page count and latest event as
     the stopped database. A failed check falls back to an offline copy.
   - Never overwrite a published snapshot on retry. Files outside SQLite, such as attachments, are
     outside rollback.
3. **Start the new runtime as a trial.** It finishes migrations, acquires fallible dependencies,
   binds HTTP and holds long-running roots at the activation gate before reporting `prepared`. It
   reports `migrating` while migrations run, and the launcher restarts its deadline on each report.
4. **Activate only after the launcher commits the version and replies `committed`.** A failed or
   timed-out trial stops and restores the snapshot before the old version boots.
   - A durable restore marker makes an interrupted restore finish before either version boots.
   - Another process can have the database open, and copying over files it holds corrupts the
     restore. Copy in place only under SQLite's exclusive lock, and only as a copy into the same
     file, which macOS `cp -c` is not. If a process keeps the database open, restore into a new file
     and rename it into place.
   - Copy in place without the lock only when nothing shows another process: SQLite cannot lock the
     file at all (a full disk, not a database), or on Windows, where the lock is untested.
   - A restore that runs out of space retries inside the launcher. Exiting would use up the service
     manager's restart limit and leave the service down after space is freed.
   - Keep the snapshot across restarts and mark it `.retained` only after recording the outcome. The
     next valid update request reclaims it even if a reinstall cleared the update record.

## Client acknowledgement

An accepted update RPC is only pending. Clients match the launcher's update ID with the reconnected
ready state to tell commit from rollback. A desktop update prepares a token while connected and
commits after receiving it, because installing stops the bundled backend.

## Recovering interrupted threads

- Retire effects tied to the lost process before admitting new work.
- Keep restart-continuation intent in the durable outbox and run it only after activation, so slow
  providers never delay readiness or the launcher's commit.
- Cap consecutive crash recoveries per unfinished turn so a crashing turn cannot loop forever.
- Never auto-continue a turn that is archived, done, snoozed, user-stopped, or waiting on an
  approval, a question or a secret.
