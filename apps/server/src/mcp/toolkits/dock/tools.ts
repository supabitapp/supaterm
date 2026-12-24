import { DOCK_BADGE_TEXT_MAX_LENGTH, OrchestratorMcpFailure } from "@supaterm/contracts";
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
    "Signal the user on the Dock icon of their connected Supaterm macOS apps, only when they ask. `strike` animates it for a few seconds, `bounce` bounces it once, and `badge` shows `text` until they next focus Supaterm. A focused app skips `bounce` and `badge`. Returns how many apps were listening.",
  parameters: Schema.Struct({
    effect: Schema.Literals(["strike", "bounce", "badge"]),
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
