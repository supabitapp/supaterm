import { OrchestratorMcpFailure } from "@supaterm/contracts";
import { DOT_FORMULA_MAX_LENGTH } from "@supaterm/shared/dotFormula";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as DockSignals from "../../../dockSignals.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const DockSignalTool = Tool.make("supaterm_dock_signal", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DockSignals.DockSignals,
  ],
  description:
    "Animate the bolt on the Dock icon of the user's connected Supaterm macOS apps, only when they ask. It plays for 6 seconds and cannot be made longer; one sent while another plays is dropped. Returns how many apps were listening.",
  parameters: Schema.Struct({
    formula: Schema.String.check(Schema.isMaxLength(DOT_FORMULA_MAX_LENGTH)).annotate({
      description:
        "Math run for each of the bolt's 425 dots on every frame, like tixy.land. Variables: `t` seconds, `i` column 0-28, `j` row 0-52, `x` and `y` the same from 0 to 1, `along` 0 at the bolt's top to 1 at its bottom, `n` dot index 0-424. Functions: sin cos tan abs sqrt floor ceil round sign exp log fract min max pow mod hypot atan2, and `pi`. Operators: + - * / % ** comparisons ?:. The result runs from -1 to 1: above 0 the dot glows, below 0 it shrinks. Example: `sin(t*4 - along*6)`.",
    }),
    hue: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(DOT_FORMULA_MAX_LENGTH)).annotate({
        description:
          "A second formula for each dot's color, once around the color wheel per whole number (0 red, 0.33 green, 0.66 blue). Omit to keep the bolt's own color.",
      }),
    ),
  }),
  success: Schema.Struct({ desktops: Schema.Int }),
})
  .annotate(Tool.Title, "Animate the Dock bolt")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DockToolkit = Toolkit.make(DockSignalTool);
