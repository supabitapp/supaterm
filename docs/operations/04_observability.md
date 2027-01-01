# Observability

## Local traces and event-loop stalls

Choose the server's state directory first. Local traces are always on. Stdout is not saved, except for SSH launches (`~/.supaterm/ssh-launch/<state>/server.log`).

| Server                      | State directory                              |
| --------------------------- | -------------------------------------------- |
| Linked worktree             | `$PWD/.supaterm/userdata` from the repo root |
| Plain dev                   | `$HOME/.supaterm/dev`                        |
| Production or explicit home | `<home>/userdata`                            |

Summarize counts, rates and latency percentiles offline, even while the server is stalled. `supaterm trace summary` reads the production trace by default. For a linked worktree, run:

```sh
SUPATERM_TRACE_FILE="$PWD/.supaterm/userdata/logs/server.trace.ndjson" supaterm trace summary --since 30m --limit 40
```

- Stalls over two seconds write `server.eventLoop.stall` spans and append to `event-loop-stalls.ndjson` beside the trace. For SQLite, check `db.connection` (`writer` or `reader`) and subtract `db.lock_wait_ms`, the queue wait, before blaming query speed.
- At trace level Info or above (the default) with timing enabled, local traces and the Settings diagnostics view keep about one in 256 successful, event-free routine spans under 10 ms: SQLite and spans marked with `routineSpan`. Their counts and averages are a biased sample. `SUPATERM_TRACE_MIN_LEVEL=Debug` keeps everything. OTLP export is not sampled.
- The sampling key is the span's own ID, not its trace or parent, because background fibers share the boot trace and recurring ticks reuse one parent.
- Metrics stay in-process without OTLP export. Logs inside an active span become span events unless `SUPATERM_OTLP_LOGS_URL` exports them directly.

## Local OTLP stack (Grafana LGTM)

```sh
docker run --name lgtm -p 3000:3000 -p 4317:4317 -p 4318:4318 --rm -ti grafana/otel-lgtm
```

Open `http://localhost:3000` (`admin`/`admin`), export OTLP URLs in the shell, and restart the server from that same shell (packaged desktop apps launched from Finder/Dock/Start Menu do not inherit shell env vars):

```sh
export SUPATERM_OTLP_TRACES_URL=http://localhost:4318/v1/traces
export SUPATERM_OTLP_METRICS_URL=http://localhost:4318/v1/metrics
export SUPATERM_OTLP_LOGS_URL=http://localhost:4318/v1/logs
export OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=development
vp run dev
```

## OTLP configuration and kill switches

- **Endpoints:** `SUPATERM_OTLP_{TRACES,METRICS,LOGS}_URL` outrank standard `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT` and `OTEL_EXPORTER_OTLP_ENDPOINT`. `SUPATERM_OTLP_HEADERS` / `SUPATERM_OTLP_PROTOCOL` (`http/json` default) apply only to `SUPATERM_OTLP_*` endpoints; `OTEL_EXPORTER_OTLP_*` endpoints read `OTEL_EXPORTER_OTLP_*` headers/protocol (`http/protobuf` default). See [user telemetry](../user/telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver) for Settings precedence.
- **Service names are fixed:** `supaterm-server` (backend), `supaterm-desktop` (Electron main, traces/logs only), and `supaterm-web` (UI). `OTEL_SERVICE_NAME` is ignored; distinguish installs with `OTEL_RESOURCE_ATTRIBUTES` (e.g. `deployment.environment.name=staging`).
- **Kill switches:** `SUPATERM_OTEL_SDK_DISABLED` (outranks `OTEL_SDK_DISABLED`, accepts standard boolean spellings; `OTEL_SDK_DISABLED` only accepts `true`) disables all OTLP export in server and desktop while keeping local traces and stdout intact. `OTEL_{TRACES,METRICS,LOGS}_EXPORTER=none` disables a single signal unless overridden by `SUPATERM_OTLP_*_URL`.
- **Trace tuning:** `SUPATERM_TRACE_FILE`, `SUPATERM_TRACE_MAX_BYTES`, `SUPATERM_TRACE_MAX_FILES`, `SUPATERM_TRACE_MIN_LEVEL`, `SUPATERM_TRACE_TIMING_ENABLED`.
- **Instrumentation rules:** Trace operation boundaries via `Effect.fn("Service.operation")` (see [Effect services](../internals/02_effect-services.md)). Put high-cardinality IDs/paths on span attributes, never on metric labels.

## Heap snapshots

On macOS and Linux, choose the state directory above and verify the process before signaling it. Never signal Electron or the launcher.

```sh
state="$PWD/.supaterm/userdata"
pid="$(jq -er '.pid' "$state/server-runtime.json")" && ps -p "$pid" -o command=
```

Only after confirming the target server, run `kill -USR2 "$pid"` **once**. Writing can pause the server for over a minute and needs roughly one heap's worth of free RAM. Avoid it on a swapping host.

Open `$state/logs/server-<pid>-<timestamp>.heapsnapshot` in the Chrome DevTools Memory tab. It contains tokens, secrets and thread content. Never share it publicly, and delete it when finished.
