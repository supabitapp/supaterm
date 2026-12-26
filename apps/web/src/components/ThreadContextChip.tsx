import { referenceActions } from "./chat/referenceDrag";
import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import { useClientSettings } from "~/hooks/useSettings";
import { useProjectIconFallbacks } from "~/state/projects";
import { textDirection } from "~/textDirection";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ThreadContextRecord } from "@supaterm/contracts/composerContext";
import { Link } from "@tanstack/react-router";
import { MessagesSquareIcon } from "@supaterm/icons";

import { useOpenSideThread } from "~/lib/sideThreadNavigation";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { sideThreadKindOf, sideThreadPairOf } from "@supaterm/client-runtime/side-thread";
import {
  readThreadShell,
  useProject,
  useShellOmitsThreads,
  useThreadLinkMetadataSupported,
} from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { environmentThreadShells } from "~/state/threads";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ProjectFavicon } from "./ProjectFavicon";
import { ThreadChipHoverCard } from "./ThreadChipHoverCard";
import { ThreadHoverCardPopup } from "./ThreadHoverCard";
import { Tooltip, TooltipTrigger } from "./ui/tooltip";
import { useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";

const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title.trim();
const selectShellProjectId = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.projectId;

export function ThreadContextChip(props: {
  record: Pick<ThreadContextRecord, "environmentId" | "threadId" | "title">;
  projectId?: ProjectId | null;
  copyMarkdown?: string;
  unreadable?: boolean;
  hint?: (title: string | null) => string;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.record;
  const threadRef = { environmentId, threadId };
  const shellAtom = environmentThreadShells.quietThreadShellAtom(threadRef);
  const shellTitle = useAtomValue(shellAtom, selectShellTitle);
  const shellProjectId = useAtomValue(shellAtom, selectShellProjectId);
  const sideThreadKind = useAtomValue(shellAtom, sideThreadKindOf);
  const openSideThread = useOpenSideThread();
  const trigger = useSideThreadTrigger();
  const panelAvailable = useOwnerWindow() === window;
  const canLookUp = useThreadLinkMetadataSupported(environmentId);
  const lookup = useEnvironmentQuery(
    shellTitle === null && props.projectId === undefined && canLookUp
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId,
          input: { threadIds: [threadId] },
        })
      : null,
  );
  const metadata = lookup.data?.[threadId];
  const mayBeOmitted = useShellOmitsThreads(environmentId);
  const available =
    shellTitle !== null ||
    props.projectId !== undefined ||
    (canLookUp ? metadata !== undefined || !lookup.isSuccess || lookup.isPending : mayBeOmitted);
  const projectId = shellProjectId ?? props.projectId ?? metadata?.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, groupingSettings);
  const resolvedTitle = shellTitle || metadata?.title.trim() || null;
  const title = resolvedTitle ?? props.record.title;
  const hint = props.hint?.(resolvedTitle);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="thread"
            {...(props.unreadable ? { state: "invalid" as const } : {})}
            render={
              sideThreadKind ? (
                <button
                  type="button"
                  {...trigger(
                    (intent) => {
                      const ref = scopeThreadRef(environmentId, threadId);
                      openSideThread({
                        threadRef: ref,
                        intent,
                        pair: sideThreadPairOf(ref, readThreadShell(ref)),
                      });
                    },
                    {
                      panel: panelAvailable,
                      ...(props.copyMarkdown === undefined
                        ? {}
                        : { reference: { ...threadRef, title } }),
                    },
                  )}
                />
              ) : (
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId }}
                  {...(props.copyMarkdown === undefined
                    ? { draggable: false }
                    : referenceActions(
                        { type: "thread", ...threadRef, title },
                        gt`Add to message`,
                      ))}
                />
              )
            }
            aria-label={hint ?? gt`Thread, ${{ title }}`}
            data-markdown-copy={props.copyMarkdown}
            className={hint ? "me-1 max-w-[min(100%,16em)] no-underline" : "no-underline"}
          >
            {project ? (
              <ProjectFavicon
                project={project}
                fallbackProjects={iconFallbacks}
                className="size-[1.17em] self-center"
              />
            ) : (
              <MessagesSquareIcon />
            )}
            <ContextChipLabel dir={textDirection(title)}>{title}</ContextChipLabel>
          </ContextChip>
        }
      />
      <ThreadHoverCardPopup side="top">
        {hint ?? (
          <ThreadChipHoverCard
            threadRef={threadRef}
            title={title}
            project={project}
            available={available}
            iconFallbacks={iconFallbacks}
            unreadable={props.unreadable === true}
          />
        )}
      </ThreadHoverCardPopup>
    </Tooltip>
  );
}
