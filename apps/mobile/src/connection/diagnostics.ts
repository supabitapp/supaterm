import { EnvironmentRpcRequestObserver, type SocketDiagnostic } from "@supaterm/client-runtime/rpc";
import { WS_METHODS } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Socket from "effect/socket/Socket";
import { currentIrohSession } from "../lib/irohClient";
import {
  type DiagnosticFields,
  diagnosticEnvironment,
  isDiagnosticMethod,
  isProbeTrigger,
  logDiagnostic,
  loggingSession,
} from "../lib/diagnosticLog";

export const layer = Layer.succeed(EnvironmentRpcRequestObserver, {
  // The enclosing RPC already owns the per-request span.
  observe: Effect.fnUntraced(function* ({ environmentId, method }) {
    const session = loggingSession();
    if (!session || !isDiagnosticMethod(method) || method === WS_METHODS.serverReportClientActivity)
      return Effect.void;
    const started = yield* Effect.sync(() => performance.now());
    return Effect.sync(() => {
      if (session !== loggingSession()) return;
      const durationMs = Math.round(performance.now() - started);
      logDiagnostic(durationMs >= 2000 ? "rpc.slow" : "rpc.completed", {
        environment: diagnosticEnvironment(environmentId),
        durationMs,
        method,
      });
    });
  }),
});

let nextSocket = 0;

interface Probe {
  readonly started: number;
  readonly plan: DiagnosticFields;
  hostCheck: DiagnosticFields["hostCheck"];
  sentMs?: number;
  hostAnsweredMs?: number;
  hostTransport?: number | undefined;
  serverTimeMs?: number;
  frames: number;
  maxDispatchMs?: number;
}

export function observeSocket(environmentId: string, socket: Socket.WebSocketLike) {
  const id = ++nextSocket;
  const opened = performance.now();
  const transportAtOpen = currentIrohSession();
  const fields = () => ({ environment: diagnosticEnvironment(environmentId), socket: id });
  let lastFrame: number | undefined;
  let ping: number | undefined;
  let probe: Probe | undefined;
  let session = loggingSession();
  const logging = () => {
    const current = loggingSession();
    if (current !== session) {
      session = current;
      lastFrame = ping = probe = undefined;
    }
    return session !== undefined;
  };
  const age = (start: number | undefined) =>
    start === undefined ? undefined : Math.round(performance.now() - start);
  const finish = (outcome: DiagnosticFields["outcome"]) => {
    if (!probe) return;
    const { started, plan, ...progress } = probe;
    probe = undefined;
    const failed =
      outcome === "silent" ||
      outcome === "timeout" ||
      outcome === "failed" ||
      outcome === "ping-timeout";
    logDiagnostic(failed ? "probe.failed" : "probe.finished", {
      ...plan,
      ...progress,
      outcome,
      durationMs: age(started),
      pingAgeMs: age(ping),
    });
  };
  socket.addEventListener("open", () =>
    logDiagnostic("socket.open", { ...fields(), durationMs: age(opened) }),
  );
  socket.addEventListener("error", () => logDiagnostic("socket.error", fields()));
  socket.addEventListener("close", ({ code }) => {
    if (!logging()) return;
    finish("closed");
    logDiagnostic("socket.close", { ...fields(), code });
  });
  socket.addEventListener("message", (event) => {
    if (!logging()) return;
    lastFrame = performance.now();
    ping = undefined;
    if (!probe) return;
    probe.frames++;
    if ("receivedAtMs" in event && typeof event.receivedAtMs === "number") {
      probe.maxDispatchMs = Math.max(
        probe.maxDispatchMs ?? 0,
        Math.round(Date.now() - event.receivedAtMs),
      );
    }
  });
  return (event: SocketDiagnostic) => {
    if (!logging()) return;
    switch (event.type) {
      case "ping":
        ping = performance.now();
        break;
      case "ping-timeout":
        finish("ping-timeout");
        logDiagnostic("socket.pingTimeout", {
          ...fields(),
          idleMs: age(lastFrame),
          pingAgeMs: age(ping),
        });
        break;
      case "probe":
      case "escalation": {
        const { trigger, generation, routeKind, route, budgetMs, checksHost } = event;
        const plan = {
          ...fields(),
          generation,
          routeKind,
          route,
          transport:
            route === "iroh-direct" || route === "iroh-relay" ? transportAtOpen : undefined,
          budgetMs: Math.round(budgetMs),
          trigger: isProbeTrigger(trigger) ? trigger : undefined,
          idleMs: age(lastFrame),
        };
        const hostCheck = checksHost ? "armed" : "skipped";
        if (event.type === "probe") {
          probe = { started: performance.now(), plan, hostCheck, frames: 0 };
          logDiagnostic("probe.started", { ...plan, hostCheck, pingAgeMs: age(ping) });
        } else {
          logDiagnostic("probe.escalated", { ...plan, hostCheck, durationMs: age(probe?.started) });
        }
        break;
      }
      case "probe-sent":
        if (probe) probe.sentMs = age(probe.started);
        break;
      case "probe-reply":
        if (probe) probe.serverTimeMs = event.serverTimeMs;
        break;
      case "host-check":
        if (probe) {
          probe.hostCheck = "pending";
          if (probe.plan.transport !== undefined) probe.hostTransport = currentIrohSession();
        }
        break;
      case "host-result":
        if (probe) {
          probe.hostCheck = event.result;
          if (event.result === "answered") probe.hostAnsweredMs = age(probe.started);
        }
        break;
      case "finished":
        finish(event.outcome);
        break;
    }
  };
}
