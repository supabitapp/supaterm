import { EnvironmentRpcRequestObserver } from "@supaterm/client-runtime/rpc";
import { WS_METHODS } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import { isDiagnosticMethod, logDiagnostic, loggingEnabled } from "../lib/diagnosticLog";

export const layer = Layer.succeed(EnvironmentRpcRequestObserver, {
  // The enclosing RPC already owns the per-request span.
  observe: Effect.fnUntraced(function* ({ method }) {
    if (
      !loggingEnabled() ||
      !isDiagnosticMethod(method) ||
      method === WS_METHODS.serverReportClientActivity
    )
      return Effect.void;
    const started = yield* Effect.sync(() => performance.now());
    return Effect.sync(() => {
      const durationMs = Math.round(performance.now() - started);
      logDiagnostic(durationMs >= 2000 ? "rpc.slow" : "rpc.completed", { durationMs, method });
    });
  }),
});

export const withSocketLogging = Layer.updateService(
  Socket.WebSocketConstructor,
  (make) => (url, options) => {
    const started = performance.now();
    const socket = make(url, options);
    socket.addEventListener("open", () =>
      logDiagnostic("socket.open", { durationMs: Math.round(performance.now() - started) }),
    );
    socket.addEventListener("error", () => logDiagnostic("socket.error"));
    socket.addEventListener("close", ({ code }) => logDiagnostic("socket.close", { code }));
    return socket;
  },
);
