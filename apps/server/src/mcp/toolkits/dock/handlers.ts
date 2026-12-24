import { OrchestratorMcpFailure } from "@supaterm/contracts";
import { compileDotFormula } from "@supaterm/shared/dotFormula";
import * as Effect from "effect/Effect";
import * as DockSignals from "../../../dockSignals.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { DockToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(DockToolkit, {
  supaterm_dock_signal: McpToolAccess.actsAsCaller((signal) =>
    Effect.gen(function* () {
      for (const name of ["formula", "hue"] as const) {
        const source = signal[name];
        const compiled = source === undefined ? undefined : compileDotFormula(source);
        if (compiled?.ok === false) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Nothing was played. \`${name}\`: ${compiled.problem}`,
          });
        }
      }
      return yield* (yield* DockSignals.DockSignals).send(signal);
    }),
  ),
});
