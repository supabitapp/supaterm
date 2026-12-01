import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts";
import { useEffect } from "react";
import { usePaneThreadNavigation, usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { ChatPaneHeaderControls } from "../chatPanes/ChatPaneHeaderControls";
import { Button } from "../ui/button";
import { XIcon } from "@supaterm/icons";
import { useGT } from "gt-react";

import { isElectron } from "~/env";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { useEnvironment } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { LinkedThread } from "./LinkedThreadPane";

/**
 * A linked environment's thread on the main screen, read through `viaEnvironmentId`. Once this
 * client is connected to the thread's own environment, the thread opens there instead.
 */
export function LinkedThreadPage(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly label?: string;
  readonly title?: string | null;
  readonly autoConnect?: boolean;
}) {
  const { viaEnvironmentId, environmentId, threadId } = props;
  const gt = useGT();
  const own = useEnvironment(environmentId);
  const connected = own?.connection.phase === "connected";
  const linkedLabel = useLinkedEnvironments(connected ? null : viaEnvironmentId).get(environmentId);
  const pane = usePaneScope();
  const split = useChatPaneStore((state) => (state.layout?.cells.length ?? 0) > 1);
  const open = usePaneThreadNavigation();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- replaces this pane's linked read when its environment connects directly
  useEffect(() => {
    if (connected)
      void open(
        { kind: "server", threadRef: scopeThreadRef(environmentId, threadId) },
        { replace: true },
      );
  }, [connected, open, environmentId, threadId]);
  if (connected) return null;
  const surface = linkedThreadSurface({
    viaEnvironmentId,
    environmentId,
    threadId,
    label: own?.label ?? linkedLabel ?? props.label ?? gt("a linked environment"),
    title: props.title ?? null,
    autoConnect: props.autoConnect === true,
  });
  return (
    <LinkedThread
      key={surface.id}
      panelRef={null}
      surface={surface}
      visible
      renderHeader={(title) => (
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <ChatPaneHeaderControls title={title} />
          <WorkspaceBreadcrumb ariaLabel={gt("Thread breadcrumb")}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{title}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {split && pane ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Close pane")}
              onClick={() => useChatPaneStore.getState().close(pane.paneId)}
            >
              <XIcon />
            </Button>
          ) : null}
        </WorkspacePageHeader>
      )}
    />
  );
}
