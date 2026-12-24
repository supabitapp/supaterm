import { OrchestratorMcpFailure } from "@supaterm/contracts";
import { compileDotFormula } from "@supaterm/shared/dotFormula";
import * as Effect from "effect/Effect";
import * as DockSignals from "../../../dockSignals.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { DockToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layer = McpToolAccess.toLayer(DockToolkit, {
  supaterm_dock_signal: McpToolAccess.actsAsCaller(({ effect, text, formula, hue }) =>
    Effect.gen(function* () {
      const dock = yield* DockSignals.DockSignals;
      if (effect === "badge") {
        if (text === undefined) return yield* invalid("`badge` needs `text`.");
        return yield* dock.send({ effect, text });
      }
      if (effect === "formula") {
        if (formula === undefined) return yield* invalid("`formula` needs `formula`.");
        for (const [name, source] of [
          ["formula", formula],
          ["hue", hue],
        ] as const) {
          const compiled = source === undefined ? undefined : compileDotFormula(source);
          if (compiled?.ok === false) {
            return yield* invalid(`Nothing was played. \`${name}\`: ${compiled.problem}`);
          }
        }
        return yield* dock.send({ effect, formula, ...(hue === undefined ? {} : { hue }) });
      }
      return yield* dock.send({ effect });
    }),
  ),
});
