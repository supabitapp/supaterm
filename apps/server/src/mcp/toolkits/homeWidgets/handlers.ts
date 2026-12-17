import { OrchestratorMcpFailure, type HomeWidgetError } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as HomeWidgets from "../../../homeWidgets.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { HomeWidgetToolkit } from "./tools.ts";

const PLACEMENT =
  "Open Supaterm on the phone to sync. Add Supaterm’s Custom widget to the Home Screen, then choose this title. On iOS use Edit Widget.";

const toFailure = (error: HomeWidgetError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

const linkedCallers = { refused: "change this environment's Home Screen widgets" } as const;

export const layer = McpToolAccess.toLayer(HomeWidgetToolkit, {
  supaterm_widget_set: McpToolAccess.writes(
    ({ id, title, elements }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const widgets = yield* HomeWidgets.HomeWidgetService;
        const widget = yield* widgets
          .set({ id, content: { title, elements }, threadId: scope.thread?.threadId })
          .pipe(Effect.mapError(toFailure));
        return { widgetId: widget.id, title: widget.title, placement: PLACEMENT };
      }),
    { linkedCallers },
  ),
  supaterm_widget_list: McpToolAccess.reads(({ id }) =>
    HomeWidgets.HomeWidgetService.pipe(
      Effect.flatMap((widgets) => widgets.list()),
      Effect.map(({ widgets }) => ({
        widgets:
          id === undefined
            ? widgets.map(({ id, title }) => ({ id, title }))
            : widgets
                .filter((widget) => widget.id === id)
                .map(({ id, title, elements }) => ({ id, title, elements })),
      })),
      Effect.mapError(toFailure),
    ),
  ),
  supaterm_widget_delete: McpToolAccess.writes(
    ({ id }) =>
      HomeWidgets.HomeWidgetService.pipe(
        Effect.flatMap((widgets) => widgets.delete(id)),
        Effect.mapError(toFailure),
      ),
    { linkedCallers },
  ),
});
