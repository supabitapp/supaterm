import { DOCK_BADGE_TEXT_MAX_LENGTH, OrchestratorMcpFailure } from "@supaterm/contracts";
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
    "Signal the user on the Dock icon of their connected Supaterm macOS apps, only when they ask. `strike` animates it for a few seconds, `formula` animates the bolt's dots your way for 6 seconds, `bounce` bounces it once, and `badge` shows `text` until they next focus Supaterm. A focused app skips `bounce` and `badge`. Returns how many apps were listening.",
  parameters: Schema.Struct({
    effect: Schema.Literals(["strike", "formula", "bounce", "badge"]),
    formula: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(DOT_FORMULA_MAX_LENGTH)).annotate({
        description:
          "Math run for each of the bolt's 425 dots on every frame, like tixy.land. Variables: `t` seconds, `i` column 0-28, `j` row 0-52, `x` and `y` the same from 0 to 1, `along` 0 at the bolt's top to 1 at its bottom, `n` dot index 0-424. Functions: sin cos tan abs sqrt floor ceil round sign exp log fract min max pow mod hypot atan2, and `pi`. Operators: + - * / % ** comparisons ?:. The result runs from -1 to 1: above 0 the dot glows, below 0 it shrinks. Example: `sin(t*4 - along*6)`.",
      }),
    ),
    hue: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(DOT_FORMULA_MAX_LENGTH)).annotate({
        description:
          "With `formula`: a second formula for each dot's color, once around the color wheel per whole number (0 red, 0.33 green, 0.66 blue). Omit to keep Supaterm's blue.",
      }),
    ),
    text: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(DOCK_BADGE_TEXT_MAX_LENGTH)),
    ),
  }),
  success: Schema.Struct({ desktops: Schema.Int }),
})
  .annotate(Tool.Title, "Signal on the Dock")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DockToolkit = Toolkit.make(DockSignalTool);
