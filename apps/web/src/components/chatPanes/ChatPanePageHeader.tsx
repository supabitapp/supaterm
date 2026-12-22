import type { ReactNode } from "react";

import { ChatToolsToggleSlot } from "./ChatToolsLayout";
import { usePaneScope, useSplitPaneId } from "../../chatPanes/paneScope";
import { isElectron } from "../../env";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ChatPaneActions } from "./ChatPaneActions";
import { ChatPaneHeaderControls } from "./ChatPaneHeaderControls";

export function ChatPanePageHeader({
  title = "",
  children,
  splitOnly = false,
}: {
  title?: string;
  children?: ReactNode;
  splitOnly?: boolean;
}) {
  const paneId = useSplitPaneId();
  const scope = usePaneScope();
  if (splitOnly && paneId === null) return null;
  return (
    <WorkspacePageHeader
      electron={isElectron}
      className="relative gap-1 bg-background pr-(--workspace-controls-right)"
    >
      {paneId ? <ChatPaneHeaderControls paneId={paneId} title={title} /> : null}
      {children}
      {paneId ? (
        <div className="relative ml-auto mr-px flex shrink-0 items-center">
          <ChatPaneActions paneId={paneId} />
        </div>
      ) : null}
      {scope?.topRight ? <ChatToolsToggleSlot /> : null}
    </WorkspacePageHeader>
  );
}
