# Maintenance, power, and diagnostics

Control how often Supaterm runs background checks, keep your computer awake while agents work, inspect server health, and analyze local trace files.

## Background activity and power

Configure these under **Settings → Maintenance** (per environment):

- **Background activity**: Choose **Balanced**, **Performance**, or **Battery saver**, or open **Advanced** to customize pausing on host lock, low power, or battery, the Git fetch interval, and the provider health interval.
- **Keep awake while agents work**: Keeps the host awake while an agent turn or background agent runs, and while a watched pull request waits for checks. The host can sleep while the agent waits for a reviewer. Closing a laptop lid still puts it to sleep.
- **Continue threads after restarts**: Resumes interrupted threads after an update, crash, or restart.
- **Provider update checks**: Checks for newer provider CLIs and updated model catalogs.
- **Artifacts and logs** and **Delete now**: Manage disk cleanup ([Storage cleanup](./project-settings.md#storage-cleanup)). Database repair is covered in [Reclaim database space](./background-service.md#reclaim-database-space).

## Diagnostics view

Open **Settings → Maintenance → Diagnostics** and select an environment to inspect:

- Live child processes of the server, with controls to signal or stop them
- CPU and memory resource history
- Trace spans: latest and most common failures, slowest spans, span logs, and top span names
- **OpenTelemetry export**, which sends traces, metrics, and logs to your own receiver ([Export diagnostics](./telemetry.md))

## Mobile diagnostics

Open **Settings → About → Diagnostics** and turn on **Enable logging** before reproducing a problem. Choose **Info** for everyday troubleshooting or **Debug** for connection details. **Trace** records request names and timings for routine calls. Slow requests are also recorded at **Warning**. Choose **Error** to keep only the most serious events. Your choice stays on this device across restarts.

Tap **Export logs** to share a text file. The file includes the app build, operating system version, and logging settings at export. Review it before sharing. Logs include app activity, connection changes, and delivery outcomes. They omit message content, credentials, and server addresses. Supaterm never uploads them automatically.

The app keeps up to 5 MB of logs for up to 7 days in its cache. Turning logging off stops new entries. **Clear logs** removes the app’s saved copies. Your device manages its own system log separately.

You can also copy a startup crash report from the last 7 days, even when logging is off.

## Inspect local trace files (`supaterm trace`)

Summarize counts, rates, latency, interrupts, and failures from the server's rotated trace files directly from the host terminal:

```sh
supaterm trace summary                    # Top 25 busiest spans
supaterm trace summary --since 30m        # Spans ended in the last 30 minutes
supaterm trace summary --since 2h --limit 50
```

Pass `--base-dir <path>` (or set `SUPATERM_HOME`) for a non-default data directory.
