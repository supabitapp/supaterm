import { ORCHESTRATION_V2_WS_METHODS } from "@supaterm/contracts/orchestrationV2";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import {
  ConnectionBlockedReason,
  ConnectionTransientReason,
  ConnectionFailureCause,
  ConnectionHop,
} from "@supaterm/client-runtime/connection";
import * as Schema from "effect/Schema";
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
  "push.activity": "warn",
  "push.gateway": "warn",
  "push.enrollment": "warn",
  "push.revocation": "warn",
  "push.clear": "warn",
  "push.route": "warn",
  "push.tap": "warn",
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
  "socket.pingTimeout": "warn",
  "probe.started": "debug",
  "probe.escalated": "info",
  "probe.finished": "info",
  "probe.failed": "warn",
  "iroh.started": "debug",
  "iroh.networkChange": "info",
  "iroh.exited": "info",
  "relay.path": "info",
  "rpc.slow": "warn",
  "rpc.completed": "trace",
  "sync.interrupted": "warn",
  "sync.backgroundFailed": "warn",
  "sync.backgroundLocked": "debug",
  "sync.backgroundTimeout": "debug",
  "sync.backgroundFinished": "debug",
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
const ProbeTrigger = Schema.Literals([
  "RequestUnanswered",
  "offline",
  "RetryRequested",
  "short-resume",
  "long-resume",
  "network-changed",
  "application-active",
  "system-resumed",
]);
export const isProbeTrigger = Schema.is(ProbeTrigger);
const DiagnosticFields = Schema.Struct({
  socket: numeric,
  source: Schema.optional(Schema.Literals(["path", "foreground"])),
  dispatchMs: numeric,
  transport: numeric,
  hostTransport: numeric,
  budgetMs: numeric,
  idleMs: numeric,
  pingAgeMs: numeric,
  sentMs: numeric,
  hostAnsweredMs: numeric,
  serverTimeMs: numeric,
  frames: numeric,
  maxDispatchMs: numeric,
  trigger: Schema.optional(ProbeTrigger),
  routeKind: Schema.optional(
    Schema.Literals(["loopback", "lan", "tailnet", "vpn", "public", "relay", "ssh"]),
  ),
  hostCheck: Schema.optional(
    Schema.Literals(["skipped", "armed", "pending", "answered", "silent", "unchecked"]),
  ),
  outcome: Schema.optional(
    Schema.Literals([
      "answered",
      "failed",
      "timeout",
      "silent",
      "replaced",
      "interrupted",
      "background",
      "closed",
      "ping-timeout",
    ]),
  ),
  updatedHosts: numeric,
  savedPages: numeric,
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
  route: Schema.optional(Schema.Literals(["relay", "direct"])),
  method: Schema.optional(DiagnosticMethod),
  threshold: Schema.optional(DiagnosticLevel),
});
export type DiagnosticFields = typeof DiagnosticFields.Type;
const fieldChecks = Object.entries(DiagnosticFields.fields).map(
  ([key, schema]) => [key, Schema.is(schema)] as const,
);

const environments = new Map<string, number>();

export function diagnosticEnvironment(id: string) {
  if (!sink) return undefined;
  const existing = environments.get(id);
  if (existing !== undefined) return existing;
  const ordinal = environments.size + 1;
  environments.set(id, ordinal);
  return ordinal;
}

let session: symbol | undefined;
let sink: Logger | undefined;
let threshold: DiagnosticLevel = "info";

export function configureDiagnosticLog(logger: Logger | undefined, level: DiagnosticLevel) {
  if (sink !== logger) {
    environments.clear();
    session = logger ? Symbol() : undefined;
  }
  sink = logger;
  threshold = level;
}

export function loggingSession() {
  return session;
}

export function logDiagnostic(event: DiagnosticEvent, fields?: DiagnosticFields) {
  const level = events[event];
  if (!sink || levels[level] < levels[threshold]) return;
  if (!fields) {
    sink.log(level, event);
    return;
  }
  const attributes: Record<string, unknown> = {};
  for (const [key, valid] of fieldChecks) {
    const value = fields[key as keyof typeof fields];
    if (value != null && valid(value)) attributes[key] = value;
  }
  sink.log(level, event, attributes);
}
