import { OrchestratorMcpFailure } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as DockSignals from "../../../dockSignals.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { DockToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(DockToolkit, {
  supaterm_dock_signal: McpToolAccess.actsAsCaller(({ effect, text }) =>
    Effect.gen(function* () {
      const dock = yield* DockSignals.DockSignals;
      if (effect !== "badge") return yield* dock.send({ effect });
      if (text === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "`badge` needs `text`.",
        });
      }
      return yield* dock.send({ effect, text });
    }),
  ),
});
