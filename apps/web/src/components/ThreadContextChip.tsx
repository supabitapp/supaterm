import { textDirection } from "~/textDirection";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { ThreadContextRecord, ProjectId } from "@supaterm/contracts";
import { Link } from "@tanstack/react-router";
import { MessagesSquareIcon } from "@supaterm/icons";

import { useOpenSideThread } from "~/lib/sideThreadNavigation";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { sideThreadKindOf, sideThreadPairOf } from "@supaterm/client-runtime/side-thread";
import {
  useProject,
  useQuietThreadShell,
  useShellOmitsThreads,
  useThreadLinkMetadataSupported,
} from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ProjectFavicon } from "./ProjectFavicon";
import { ThreadChipHoverCard } from "./ThreadChipHoverCard";
import { ThreadHoverCardPopup } from "./ThreadHoverCard";
import { Tooltip, TooltipTrigger } from "./ui/tooltip";
import { useGT } from "gt-react";

export function ThreadContextChip(props: {
  record: Pick<ThreadContextRecord, "environmentId" | "threadId" | "title">;
  projectId?: ProjectId | null;
  copyMarkdown?: string;
  unreadable?: boolean;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.record;
  const shell = useQuietThreadShell({ environmentId, threadId });
  const openSideThread = useOpenSideThread();
  const trigger = useSideThreadTrigger();
  const canLookUp = useThreadLinkMetadataSupported(environmentId);
  const lookup = useEnvironmentQuery(
    shell === null && props.projectId === undefined && canLookUp
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId,
          input: { threadIds: [threadId] },
        })
      : null,
  );
  const metadata = lookup.data?.[threadId];
  const mayBeOmitted = useShellOmitsThreads(environmentId);
  const available =
    shell !== null ||
    props.projectId !== undefined ||
    (canLookUp ? metadata !== undefined || !lookup.isSuccess || lookup.isPending : mayBeOmitted);
  const projectId = shell?.projectId ?? props.projectId ?? metadata?.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const title = shell?.title?.trim() || metadata?.title.trim() || props.record.title;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="thread"
            {...(props.unreadable ? { state: "invalid" as const } : {})}
            render={
              sideThreadKindOf(shell) ? (
                <button
                  type="button"
                  {...trigger((intent) => {
                    const threadRef = scopeThreadRef(environmentId, threadId);
                    openSideThread({
                      threadRef,
                      intent,
                      pair: sideThreadPairOf(threadRef, shell),
                    });
                  })}
                />
              ) : (
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId }}
                  draggable={false}
                />
              )
            }
            aria-label={gt`Thread, ${{ title }}`}
            data-markdown-copy={props.copyMarkdown}
            className="no-underline"
          >
            {project ? (
              <ProjectFavicon project={project} className="size-[1.17em] self-center" />
            ) : (
              <MessagesSquareIcon />
            )}
            <ContextChipLabel dir={textDirection(title)}>{title}</ContextChipLabel>
          </ContextChip>
        }
      />
      <ThreadHoverCardPopup side="top">
        <ThreadChipHoverCard
          title={title}
          project={project}
          shell={shell}
          available={available}
          unreadable={props.unreadable === true}
        />
      </ThreadHoverCardPopup>
    </Tooltip>
  );
}
