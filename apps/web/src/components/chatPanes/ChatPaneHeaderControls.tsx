import { ChevronLeftIcon, ChevronRightIcon, GripVerticalIcon } from "@supaterm/icons";

import { orderedPanes } from "../../chatPanes/layout";
import { usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { textDirection } from "~/textDirection";
import { startPaneDrag } from "./paneHeaderDrag";
import { T, useGT, useMessages } from "gt-react";

/** Stands in for the chat header a maximized panel covers, giving way to the tabs when tight. */
export function MaximizedPaneLabel({ paneId, title }: { paneId: string; title: string }) {
  return (
    <>
      <div className="hidden shrink-0 @min-[20rem]/panel-tabbar:block">
        <ChatPaneHeaderControls paneId={paneId} title={title} />
      </div>
      <span
        className="hidden max-w-[min(30%,16rem)] shrink-0 truncate pr-1 text-sm font-medium group-data-[focused=false]/split-pane:text-muted-foreground @min-[30rem]/panel-tabbar:block"
        dir={textDirection(title)}
      >
        {title}
      </span>
    </>
  );
}

export function ChatPaneHeaderControls({ paneId, title }: { paneId: string; title: string }) {
  const gt = useGT();
  const m = useMessages();
  const scope = usePaneScope();
  const panes = useChatPaneStore((state) => state.layout?.cells.length ?? 1);
  const position = useChatPaneStore((state) =>
    scope?.collapsed && state.layout
      ? orderedPanes(state.layout).findIndex((pane) => pane.id === paneId)
      : -1,
  );
  const store = useChatPaneStore.getState;
  return (
    <div className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
      {scope?.collapsed ? (
        <div className="mr-2 flex items-center gap-1">
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Previous pane`}
            onClick={() => store().focusAdjacent(-1)}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">
            {position + 1}/{panes}
          </span>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Next pane`}
            onClick={() => store().focusAdjacent(1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Move pane`}
                className="relative inline-flex size-6 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground transition-colors before:absolute before:-inset-y-2 before:right-0 before:-left-2 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
                onPointerDown={(event) => startPaneDrag(event.nativeEvent, paneId, title, m)}
              />
            }
          >
            <GripVerticalIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="bottom">
            <T>Drag onto another pane to move it</T>
          </TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}
