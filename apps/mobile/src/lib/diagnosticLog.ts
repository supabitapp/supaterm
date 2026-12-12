import { WS_METHODS, ORCHESTRATION_V2_WS_METHODS } from "@supaterm/contracts";
import {
  ConnectionBlockedReason,
  ConnectionTransientReason,
  ConnectionFailureCause,
  ConnectionHop,
} from "@supaterm/client-runtime/connection";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { levels, type Logger } from "react-native-nitro-loggerkit";

export const logLevels = ["error", "warn", "info", "debug", "trace"] as const;
const DiagnosticLevel = Schema.Literals(logLevels);
type DiagnosticLevel = typeof DiagnosticLevel.Type;
export const LogSettings = Schema.Struct({ enabled: Schema.Boolean, level: DiagnosticLevel });
export type LogSettings = typeof LogSettings.Type;

export function defaultLogSettings(variant: unknown): LogSettings {
  return {
    enabled: variant === "development" || variant === "preview",
    level: variant === "development" ? "debug" : "info",
  };
}

const events = {
  "app.started": "info",
  "app.background": "info",
  "app.active": "info",
  "logging.enabled": "info",
  "logging.level": "info",
  "connection.state": "info",
  "connection.stage": "debug",
  "connection.failed": "warn",
  "connection.blocked": "error",
  "socket.open": "debug",
  "socket.close": "info",
  "socket.error": "warn",
  "relay.path": "info",
  "rpc.slow": "warn",
  "rpc.completed": "trace",
  "sync.interrupted": "warn",
  "sync.subscribed": "debug",
  "storage.failed": "warn",
  "message.queued": "info",
  "message.sending": "debug",
  "message.acknowledged": "info",
  "message.retry": "warn",
  "message.failed": "error",
  "attachment.failed": "warn",
  "voice.failed": "warn",
  "pairing.connected": "info",
  "pairing.failed": "warn",
  "update.checking": "debug",
  "update.downloading": "info",
  "update.rollback": "warn",
  "update.restarting": "info",
  "update.failed": "warn",
  "render.failed": "error",
  "runtime.exception": "error",
  "runtime.rejection": "error",
} as const;

type DiagnosticEvent = keyof typeof events;

const DiagnosticMethod = Schema.Literals([
  ...Object.values(WS_METHODS),
  ...Object.values(ORCHESTRATION_V2_WS_METHODS),
]);
export const isDiagnosticMethod = Schema.is(DiagnosticMethod);
const numeric = Schema.optional(Schema.Finite);
const DiagnosticFields = Schema.Struct({
  durationMs: numeric,
  build: numeric,
  code: numeric,
  environment: numeric,
  attempt: numeric,
  generation: numeric,
  retryMs: numeric,
  platform: Schema.optional(Schema.Literals(["ios", "android"])),
  phase: Schema.optional(
    Schema.Literals(["available", "offline", "connecting", "backoff", "connected", "blocked"]),
  ),
  stage: Schema.optional(Schema.NullOr(Schema.Literals(["preparing", "opening", "synchronizing"]))),
  network: Schema.optional(Schema.Literals(["unknown", "offline", "online"])),
  reason: Schema.optional(Schema.Union([ConnectionBlockedReason, ConnectionTransientReason])),
  cause: Schema.optional(ConnectionFailureCause),
  hop: Schema.optional(ConnectionHop),
  route: Schema.optional(Schema.Literals(["relay", "direct", "iroh-relay", "iroh-direct"])),
  method: Schema.optional(DiagnosticMethod),
  threshold: Schema.optional(DiagnosticLevel),
});
const decodeFields = Schema.decodeUnknownOption(DiagnosticFields);

let sink: Logger | undefined;
let threshold: DiagnosticLevel = "info";

export function configureDiagnosticLog(logger: Logger | undefined, level: DiagnosticLevel) {
  sink = logger;
  threshold = level;
}

export function loggingEnabled() {
  return sink !== undefined;
}

export function logDiagnostic(event: DiagnosticEvent, fields?: typeof DiagnosticFields.Type) {
  const level = events[event];
  if (!sink || levels[level] < levels[threshold]) return;
  if (!fields) {
    sink.log(level, event);
    return;
  }
  const decoded = decodeFields(fields);
  if (Option.isSome(decoded))
    sink.log(
      level,
      event,
      Object.fromEntries(Object.entries(decoded.value).filter(([, value]) => value != null)),
    );
}
