import { HomeWidgetContent, HomeWidgetId, OrchestratorMcpFailure } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as HomeWidgets from "../../../homeWidgets.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    HomeWidgets.HomeWidgetService,
  ],
};

const WidgetSetTool = Tool.make("supaterm_widget_set", {
  ...shared,
  description:
    "Create or update a Supaterm widget for the user's own phone Home Screen, only when asked. For a widget in project source, edit the project. Omit id to create, supply id to replace. Use live elements for Supaterm metrics. Other values are static until set again. Phone syncs when the app connects.",
  parameters: Schema.Struct({
    id: Schema.optionalKey(HomeWidgetId.annotate({ description: "Update this widget." })),
    ...HomeWidgetContent.fields,
  }),
  success: Schema.Struct({
    widgetId: HomeWidgetId,
    title: Schema.String,
    placement: Schema.String,
  }),
})
  .annotate(Tool.Title, "Set Home Screen widget")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileHomeWidgetsOff)
  .annotate(Tool.Destructive, false);

const WidgetListTool = Tool.make("supaterm_widget_list", {
  ...shared,
  description:
    "List phone Home Screen widget ids and titles in this environment. Supply id to read one widget's elements before editing it.",
  parameters: Schema.Struct({ id: Schema.optionalKey(HomeWidgetId) }),
  success: Schema.Struct({
    widgets: Schema.Array(
      Schema.Struct({
        id: HomeWidgetId,
        title: Schema.String,
        elements: Schema.optionalKey(HomeWidgetContent.fields.elements),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "List Home Screen widgets")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileHomeWidgetsOff)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const WidgetDeleteTool = Tool.make("supaterm_widget_delete", {
  ...shared,
  description: "Delete a phone Home Screen widget, only when the user asks.",
  parameters: Schema.Struct({ id: HomeWidgetId }),
  success: Schema.Struct({ id: HomeWidgetId }),
})
  .annotate(Tool.Title, "Delete Home Screen widget")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileHomeWidgetsOff)
  .annotate(Tool.Destructive, true);

export const HomeWidgetToolkit = Toolkit.make(WidgetSetTool, WidgetListTool, WidgetDeleteTool);
