import { createLogger } from "react-native-nitro-loggerkit";
import { createMemoryTransport } from "react-native-nitro-loggerkit/memory";
import { expect, it } from "vite-plus/test";
import { configureDiagnosticLog, defaultLogSettings, logDiagnostic } from "./diagnosticLog";

it("keeps production and unknown builds opt-in and limits diagnostic fields at every level", async () => {
  expect(defaultLogSettings("production").enabled).toBe(false);
  expect(defaultLogSettings(undefined).enabled).toBe(false);
  const nightly = defaultLogSettings("preview");
  expect(nightly).toEqual({ enabled: true, level: "info" });
  const transport = createMemoryTransport();
  const logger = createLogger({ level: "trace", transports: [{ transport }] });
  const failure = { attempt: 2, detail: "private server address", token: "private credential" };
  try {
    configureDiagnosticLog(logger, nightly.level);
    logDiagnostic("app.started", { build: Number.NaN, platform: "ios" });
    logDiagnostic("socket.open");
    logDiagnostic("connection.failed", failure);
    configureDiagnosticLog(logger, "error");
    logDiagnostic("connection.failed", failure);
    logDiagnostic("message.failed");
    configureDiagnosticLog(logger, "trace");
    logDiagnostic("rpc.completed", { durationMs: 9 });
    configureDiagnosticLog(undefined, "trace");
    logDiagnostic("message.failed");
    await logger.flush();
    expect(transport.getRecords().map(({ message, attributes }) => [message, attributes])).toEqual([
      ["app.started", { platform: "ios" }],
      ["connection.failed", { attempt: 2 }],
      ["message.failed", {}],
      ["rpc.completed", { durationMs: 9 }],
    ]);
  } finally {
    configureDiagnosticLog(undefined, "info");
    await logger.close();
  }
});
