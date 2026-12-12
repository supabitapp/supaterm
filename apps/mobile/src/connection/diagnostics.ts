import { EnvironmentRpcRequestObserver } from "@supaterm/client-runtime/rpc";
import { WS_METHODS } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Socket from "effect/socket/Socket";
import { isDiagnosticMethod, logDiagnostic, loggingEnabled } from "../lib/diagnosticLog";

const requests = Layer.succeed(EnvironmentRpcRequestObserver, {
  observe: Effect.fn("EnvironmentRpcRequestObserver.observe")(({ method }) => {
    if (
      !loggingEnabled() ||
      !isDiagnosticMethod(method) ||
      method === WS_METHODS.serverReportClientActivity
    )
      return Effect.succeed(Effect.void);
    const started = performance.now();
    return Effect.succeed(
      Effect.sync(() => {
        const durationMs = Math.round(performance.now() - started);
        logDiagnostic(durationMs >= 2000 ? "rpc.slow" : "rpc.completed", { durationMs, method });
      }),
    );
  }),
});

const synchronization = Logger.layer(
  [
    Logger.make(({ message }) => {
      const event = Array.isArray(message) ? message[0] : message;
      if (
        event === "Durable RPC subscription stream ended; resubscribing." ||
        event === "Thread subscription failed; resubscribing." ||
        event === "Could not synchronize the environment shell."
      )
        logDiagnostic("sync.interrupted");
    }),
  ],
  { mergeWithExisting: true },
);

export const layer = Layer.merge(requests, synchronization);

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
