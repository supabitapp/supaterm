import { ChevronLeftIcon, ChevronRightIcon, GripVerticalIcon } from "@supaterm/icons";

import type { ReactNode } from "react";
import { isElectron } from "../../env";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ChatPaneActions } from "./ChatPaneActions";
import { isSplit, orderedPanes } from "../../chatPanes/layout";
import { usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { startPaneDrag } from "./paneHeaderDrag";
import { T, useGT, useMessages } from "gt-react";

export function ChatPaneHeaderControls({ title }: { title: string }) {
  const gt = useGT();
  const m = useMessages();
  const scope = usePaneScope();
  const paneId = scope?.paneId ?? null;
  const panes = useChatPaneStore((state) => state.layout?.cells.length ?? 1);
  const position = useChatPaneStore((state) =>
    state.layout && paneId
      ? orderedPanes(state.layout).findIndex((pane) => pane.id === paneId)
      : -1,
  );
  if (paneId === null || panes < 2) return null;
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

export function ChatPaneFallbackHeader({
  title = "",
  children,
  reserveTitleBar = false,
}: {
  title?: string;
  children?: ReactNode;
  reserveTitleBar?: boolean;
}) {
  const scope = usePaneScope();
  const paneId = useChatPaneStore(({ layout }) => (isSplit(layout) ? scope?.paneId : null));
  if (!paneId && !children && !reserveTitleBar) return null;
  return (
    <WorkspacePageHeader
      electron={isElectron}
      className="relative gap-1 bg-background pr-(--workspace-controls-right)"
    >
      <ChatPaneHeaderControls title={title} />
      {children}
      {paneId ? (
        <div className="relative ml-auto mr-px flex shrink-0 items-center">
          <ChatPaneActions paneId={paneId} />
        </div>
      ) : null}
    </WorkspacePageHeader>
  );
}
