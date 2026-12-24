import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useEffect } from "react";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { ChatPanePageHeader } from "../chatPanes/ChatPanePageHeader";
import { useGT } from "gt-react";

import { textDirection } from "~/textDirection";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { useEnvironmentConnected, useEnvironmentLabel } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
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
  const ownLabel = useEnvironmentLabel(environmentId);
  const connected = useEnvironmentConnected(environmentId);
  const linkedLabel = useLinkedEnvironments(connected ? null : viaEnvironmentId).get(environmentId);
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
    label: ownLabel ?? linkedLabel ?? props.label ?? gt`a linked environment`,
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
        <ChatPanePageHeader title={title}>
          <WorkspaceBreadcrumb ariaLabel={gt`Thread breadcrumb`}>
            <WorkspaceBreadcrumbItem
              current
              className="group-data-[focused=false]/split-pane:text-muted-foreground"
            >
              <h1 className="truncate" dir={textDirection(title)}>
                {title}
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </ChatPanePageHeader>
      )}
    />
  );
}
