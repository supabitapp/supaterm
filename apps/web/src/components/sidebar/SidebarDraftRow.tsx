import { SortableSidebarMarker } from "./SidebarListMarkers";
import { ThreadHoverCard, ThreadHoverCardPopup } from "../ThreadHoverCard";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import { EnvironmentId, ProjectId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ContextMenuSource } from "@supaterm/contracts/ipc";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { assistantCitationsToPlainText } from "@supaterm/shared/assistantCitations";
import { replaceComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@supaterm/shared/composerMentionTokens";
import { SquarePenIcon } from "@supaterm/icons";
import {
  memo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { terminalContextDisplayLabels } from "~/lib/terminalContext";
import { cn } from "~/lib/utils";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { useTerminalLabelsByThreadKey } from "~/state/terminalSessions";
import { isInSidebarScope, type SidebarScope } from "~/sidebarProjectGrouping";
import { draftRowKey, resolveSidebarRowAccessibility, setFileDragActive } from "../Sidebar.logic";
import type { SidebarListedDraft } from "../Sidebar.list";
import { usePendingKeyOwners } from "../chat/pendingKeys";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Tooltip, TooltipTrigger } from "../ui/tooltip";
import {
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
  type ComposerThreadDraftState,
  type DraftSessionState,
} from "../../composerDraftStore";
import { useChatPaneStore } from "../../chatPanes/store";
import { useShallow } from "zustand/react/shallow";
import { JumpHintBadge, SidebarDraftDiscardButton, draftPenClassName } from "./SidebarThreadRow";
import { useGT, useMessages, plural, part } from "gt-react";
import { makeWorkspaceFileDropHandlers } from "../chat/workspaceFileDrop";
import { SidebarRowContent, SidebarRowLine } from "./SidebarRowContent";
import { SIDEBAR_RESTING_ROW_CLASS_NAME } from "./sidebarRowLayout";

const EMPTY_COMPOSER_PARTS = {
  prompt: "",
  images: [],
  persistedAttachments: [],
  files: [],
  terminalContexts: [],
  previewAnnotations: [],
  reviewComments: [],
} as const;

const EMPTY_ENVIRONMENT_IDS: ReadonlyArray<EnvironmentId> = [];
const EMPTY_WANTED_THREAD_KEYS: ReadonlySet<string> = new Set();
const EMPTY_PROJECTS: ReadonlyArray<EnvironmentProject> = [];

/** Terminal labels for draft threads; an unsent draft stays listed while it has a terminal. */
export function useDraftTerminalLabels(): ReadonlyMap<string, string> {
  const draftRefsKey = useComposerDraftStore((store) => {
    const refs: Array<[EnvironmentId, ThreadId]> = [];
    for (const session of Object.values(store.draftThreadsByThreadKey)) {
      if (session.promotedTo == null) refs.push([session.environmentId, session.threadId]);
    }
    if (refs.length === 0) return "";
    refs.sort((left, right) =>
      left[0] === right[0] ? left[1].localeCompare(right[1]) : left[0].localeCompare(right[0]),
    );
    return JSON.stringify(refs);
  });
  const { environmentIds, wantedThreadKeys } = (() => {
    if (draftRefsKey === "") {
      return {
        environmentIds: EMPTY_ENVIRONMENT_IDS,
        wantedThreadKeys: EMPTY_WANTED_THREAD_KEYS,
      };
    }
    const refs = JSON.parse(draftRefsKey) as Array<[EnvironmentId, ThreadId]>;
    const envIds = new Set<EnvironmentId>();
    const threadKeys = new Set<string>();
    for (const [environmentId, threadId] of refs) {
      envIds.add(environmentId);
      threadKeys.add(`${environmentId}:${threadId}`);
    }
    return {
      environmentIds: [...envIds],
      wantedThreadKeys: threadKeys,
    };
  })();
  return useTerminalLabelsByThreadKey(environmentIds, wantedThreadKeys);
}

function draftTerminalLabel(
  session: DraftSessionState,
  terminalLabels: ReadonlyMap<string, string>,
): string | null {
  return terminalLabels.get(`${session.environmentId}:${session.threadId}`) ?? null;
}

export function draftPromptPreview(
  composer:
    | Pick<ComposerThreadDraftState, "prompt" | "terminalContexts">
    | typeof EMPTY_COMPOSER_PARTS,
  resolve: ReturnType<typeof useMessages>,
) {
  const terminalLabels = terminalContextDisplayLabels(composer.terminalContexts, resolve);
  return (
    assistantCitationsToPlainText(
      composerFileLinksToPlainText(
        replaceComposerContextReferences(
          composer.prompt,
          (occurrence) =>
            (occurrence.kind === "terminal"
              ? terminalLabels.get(occurrence.contextId)
              : undefined) ?? occurrence.label,
        ),
      ),
    )
      .trim()
      .split("\n", 1)[0] ?? ""
  );
}

// Clicking is a plain navigation to /draft/$draftId that touches none of the draft's settings.
// Each row reads its own draft, so typing in one renders no other row, and the open draft, which
// shows a frozen snapshot, renders nothing.
export const SidebarDraftRow = memo(function SidebarDraftRow(props: {
  draftId: DraftId;
  /** The open draft's content when it was opened. Null reads the live draft. */
  frozenComposer: ComposerThreadDraftState | null;
  terminalLabels: ReadonlyMap<string, string>;
  /** Shows a second line with the branch. */
  detailed: boolean;
  /** Off under a project group, whose header already shows the icon. */
  showProjectIcon: boolean;
  project: ProjectFaviconProject | null;
  projectIconFallbacks: ReadonlyArray<ProjectFaviconProject> | undefined;
  projectDisplayName: string | null;
  isActive: boolean;
  /** Open in a chat pane that is not focused. */
  inOtherPane: boolean;
  jumpLabel: string | null;
  onNavigate: (draftId: DraftId) => void;
  onContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onFileDrop: (draftId: DraftId, files: File[]) => void;
}) {
  const gt = useGT();
  const { draftId, frozenComposer, onContextMenu, onFileDrop, onNavigate } = props;
  const session = useComposerDraftStore((store) => store.draftThreadsByThreadKey[draftId]);
  const liveComposer = useComposerDraftStore((store) =>
    frozenComposer === null ? store.draftsByThreadKey[draftId] : undefined,
  );
  const pendingOwners = usePendingKeyOwners();
  const composer = frozenComposer ?? liveComposer ?? EMPTY_COMPOSER_PARTS;
  const fallbackLabel =
    (session ? draftTerminalLabel(session, props.terminalLabels) : null) ??
    (pendingOwners.has(draftId) ? gt`API key` : null);
  const resolve = useMessages();
  const promptPreview = draftPromptPreview(composer, resolve);
  // images mirrors persistedAttachments once rehydration finishes; before
  // that only the persisted list is populated, hence max not sum.
  const attachmentCount =
    Math.max(composer.images.length, composer.persistedAttachments.length) +
    composer.files.length +
    composer.terminalContexts.length +
    composer.previewAnnotations.length +
    composer.reviewComments.length;
  const preview =
    promptPreview.length > 0
      ? promptPreview
      : attachmentCount === 0 && fallbackLabel !== null
        ? fallbackLabel
        : gt`${plural(
            { count: attachmentCount },
            {
              one: part`${{ count: attachmentCount }} attachment`,
              other: part`${{ count: attachmentCount }} attachments`,
            },
          )}`;
  const accessibility = resolveSidebarRowAccessibility({
    title: preview,
    statusLabel: gt`Unsent draft`,
    projectDisplayName: props.projectDisplayName,
    isActive: props.isActive,
  });
  const handleActivate = () => onNavigate(draftId);
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    // Keys targeting the nested discard button belong to the button:
    // preventDefault here would swallow Space's synthesized click and
    // navigate instead of discarding.
    if ((event.target as HTMLElement).closest("button")) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onContextMenu(draftId, { x: rect.left, y: rect.bottom }, "keyboard");
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onNavigate(draftId);
    }
  };
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    onContextMenu(draftId, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const fileDropHandlers = makeWorkspaceFileDropHandlers({
    setDragActive: (active) => setFileDragActive(setIsFileDragOver, active),
    addFiles: (files) => onFileDrop(draftId, files),
    addFolders: () => {},
  });
  const handleDiscard = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    discardComposerDraft(draftId);
  };
  const branch = session?.branch ?? null;
  return (
    <SortableSidebarMarker id={draftRowKey(draftId)}>
      <Tooltip>
        <TooltipTrigger
          render={<div />}
          role="button"
          tabIndex={0}
          data-sidebar-row={`draft:${draftId}`}
          data-sidebar-parent="shelf:active"
          aria-label={accessibility.label}
          aria-current={accessibility.current}
          data-testid="sidebar-draft-row"
          className={cn(
            "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            props.isActive
              ? "bg-sidebar-row-active text-sidebar-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
              : props.inOtherPane
                ? "bg-sidebar-row-active/50 text-sidebar-foreground hover:bg-sidebar-row-hover"
                : SIDEBAR_RESTING_ROW_CLASS_NAME,
            isFileDragOver && "ring-1 ring-inset ring-primary/70",
          )}
          {...fileDropHandlers}
          onClick={handleActivate}
          onContextMenu={handleContextMenu}
          onKeyDown={handleKeyDown}
          onMouseDown={(event) => {
            if (event.button !== 1 || (event.target as HTMLElement).closest("button, a, input")) {
              return;
            }
            event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (event.button !== 1 || (event.target as HTMLElement).closest("button, a, input")) {
              return;
            }
            handleDiscard(event);
          }}
        >
          <SidebarRowContent
            icon={
              props.showProjectIcon && props.project ? (
                <ProjectFavicon
                  project={props.project}
                  fallbackProjects={props.projectIconFallbacks ?? EMPTY_PROJECTS}
                  className={cn(
                    "size-4",
                    !props.isActive &&
                      !props.inOtherPane &&
                      "opacity-60 group-focus-within/sidebar-row:opacity-100 group-hover/sidebar-row:opacity-100",
                  )}
                />
              ) : null
            }
          >
            <SidebarRowLine title>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-start text-sm group-hover/sidebar-row:text-foreground",
                  (props.isActive || props.inOtherPane) && "text-foreground",
                )}
                dir={markdownProseDirection(preview)}
              >
                {preview}
              </span>
              <SidebarDraftDiscardButton onClick={handleDiscard}>
                <SquarePenIcon aria-hidden className={draftPenClassName} />
              </SidebarDraftDiscardButton>
            </SidebarRowLine>
            {/* Under a project heading, the project's name would only repeat it. */}
            {props.detailed && (branch || props.showProjectIcon) ? (
              <SidebarRowLine>
                {branch ? (
                  <MiddleTruncate dir="ltr" value={branch} />
                ) : (
                  <span
                    dir={
                      props.projectDisplayName ? textDirection(props.projectDisplayName) : undefined
                    }
                    className="min-w-0 truncate"
                  >
                    {props.projectDisplayName}
                  </span>
                )}
              </SidebarRowLine>
            ) : null}
          </SidebarRowContent>
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </TooltipTrigger>
        <ThreadHoverCardPopup side="right" align="start" sideOffset={4}>
          <ThreadHoverCard title={preview}>
            <div>{gt`Unsent draft`}</div>
            {props.projectDisplayName ? (
              <div dir={textDirection(props.projectDisplayName)}>{props.projectDisplayName}</div>
            ) : null}
          </ThreadHoverCard>
        </ThreadHoverCardPopup>
      </Tooltip>
    </SortableSidebarMarker>
  );
});

function listedDraftComposer(draftId: string | null): ComposerThreadDraftState | null {
  if (draftId === null || draftId.trim() === "") return null;
  const store = useComposerDraftStore.getState();
  const session = store.draftThreadsByThreadKey[draftId];
  const composer = store.draftsByThreadKey[draftId];
  return session &&
    session.promotedTo == null &&
    session.sideChatOf === undefined &&
    composer &&
    composerDraftHasUserContent(composer)
    ? composer
    : null;
}

export interface SidebarDrafts {
  /** Newest first. */
  readonly drafts: readonly SidebarListedDraft[];
  readonly routeDraftComposer: ComposerThreadDraftState | null;
  readonly paneDraftIds: ReadonlySet<DraftId>;
}

/**
 * Unsent drafts, listed with the threads that need the user. The open draft keeps the row it had
 * on arrival (frozen content), so its row and jump number stay put while it is edited.
 */
export function useSidebarDrafts(
  scope: SidebarScope,
  routeDraftId: string | null,
  terminalLabels: ReadonlyMap<string, string>,
): SidebarDrafts {
  const paneDraftIdList = useChatPaneStore(
    useShallow((state) =>
      (state.layout?.cells ?? []).flatMap((cell) =>
        cell.target.kind === "draft" ? [cell.target.draftId] : [],
      ),
    ),
  );
  const [frozenRoute, setFrozenRoute] = useState<{
    routeDraftId: string | null;
    composer: ComposerThreadDraftState | null;
  }>({ routeDraftId: null, composer: null });
  if (frozenRoute.routeDraftId !== routeDraftId) {
    setFrozenRoute({ routeDraftId, composer: listedDraftComposer(routeDraftId) });
  }
  const routeDraftComposer =
    frozenRoute.routeDraftId === routeDraftId ? frozenRoute.composer : null;
  const pendingOwners = usePendingKeyOwners();
  // Flat strings, so useShallow keeps the list while composers change.
  const listed = useComposerDraftStore(
    useShallow((store) => {
      const sessions: [string, DraftSessionState][] = [];
      for (const [draftKey, session] of Object.entries(store.draftThreadsByThreadKey)) {
        // Side chat drafts live in their parent's panes, like the side chats they become.
        if (session.promotedTo != null || session.sideChatOf !== undefined) continue;
        if (!isInSidebarScope(scope, session.environmentId, session.projectId)) continue;
        // Composer edits stay frozen while open; terminals come and go live.
        const isListed =
          pendingOwners.has(draftKey) ||
          draftTerminalLabel(session, terminalLabels) !== null ||
          (draftKey === routeDraftId
            ? routeDraftComposer !== null
            : composerDraftHasUserContent(store.draftsByThreadKey[draftKey]));
        if (isListed) sessions.push([draftKey, session]);
      }
      sessions.sort(([, left], [, right]) => right.createdAt.localeCompare(left.createdAt));
      return sessions.flatMap(([draftKey, session]) => [
        draftKey,
        session.environmentId,
        session.projectId,
        session.createdAt,
      ]);
    }),
  );
  const paneDraftIds = new Set(paneDraftIdList);
  const drafts: SidebarListedDraft[] = [];
  for (let index = 0; index < listed.length; index += 4) {
    const draftId = DraftId.make(listed[index]!);
    drafts.push({
      draftId,
      environmentId: EnvironmentId.make(listed[index + 1]!),
      projectId: ProjectId.make(listed[index + 2]!),
      createdAt: listed[index + 3]!,
      open: draftId === routeDraftId || paneDraftIds.has(draftId),
    });
  }
  return { drafts, routeDraftComposer, paneDraftIds };
}
