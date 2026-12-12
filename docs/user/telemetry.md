# Telemetry

Supaterm does not collect product usage data. You can export your own server diagnostics to an OpenTelemetry receiver you run.

## Product usage data

Servers send no usage events or identifiers to us, and the mobile app keeps its [diagnostic logs and crash reports](./diagnostics.md#mobile-diagnostics) on the device.

Earlier releases sent product usage events by default. To stop a server you have not updated, turn off **Product usage data** in that version's **Settings → About**, run `supaterm settings set telemetryEnabled false` on its machine, or set `SUPATERM_TELEMETRY_ENABLED=false` in its environment and restart it.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → View diagnostics**, select an environment, and enter each signal's OTLP HTTP endpoint under **OpenTelemetry export** (for example `http://localhost:4318/v1/traces`). Save, then restart that environment's server. The receiver must be reachable from the server's machine. Use **Test** to check an endpoint before or after saving.

- `SUPATERM_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override saved settings. An overridden signal shows **Set by environment** and names the variable.
- Saved endpoints are sent without authentication headers. For a receiver that needs them, set its endpoint with `SUPATERM_OTLP_*_URL` plus `SUPATERM_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
- Set `SUPATERM_OTLP_PROTOCOL=http/protobuf` (or `OTEL_EXPORTER_OTLP_PROTOCOL` for an `OTEL_*` endpoint) for receivers that do not accept JSON.
- `SUPATERM_OTEL_SDK_DISABLED=true` or `OTEL_SDK_DISABLED=true` turns off all export.
