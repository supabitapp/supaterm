import { SortableSidebarMarker } from "./SidebarListMarkers";
import { ThreadHoverCard, ThreadHoverCardPopup } from "../ThreadHoverCard";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import type { ContextMenuSource } from "@supaterm/contracts";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { assistantCitationsToPlainText } from "@supaterm/shared/assistantCitations";
import { replaceComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@supaterm/shared/composerMentionTokens";
import * as Schema from "effect/Schema";
import { SquarePenIcon } from "@supaterm/icons";
import {
  memo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts";
import { terminalContextDisplayLabels } from "~/lib/terminalContext";
import { cn } from "~/lib/utils";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { useTerminalLabelsByThreadKey } from "~/state/terminalSessions";
import { isInSidebarScope, type SidebarScope } from "~/sidebarProjectGrouping";
import { resolveSidebarRowAccessibility, setFileDragActive } from "../Sidebar.logic";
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

const DRAFTS_SHELF_EXPANDED_KEY = "supaterm:sidebar:drafts-expanded";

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

// Clicking is a plain navigation to /draft/$draftId that touches none of the draft's settings.
// Memoized so per-keystroke block re-renders skip it while the open draft shows a frozen snapshot.
const SidebarDraftRow = memo(function SidebarDraftRow(props: {
  draftId: DraftId;
  composer: ComposerThreadDraftState | null;
  fallbackLabel: string | null;
  branch: string | null;
  project: ProjectFaviconProject | null;
  projectIconFallbacks: ReadonlyArray<ProjectFaviconProject>;
  projectDisplayName: string | null;
  isActive: boolean;
  /** Open in a chat pane that is not focused. */
  inOtherPane: boolean;
  jumpLabel: string | null;
  onNavigate: (draftId: DraftId) => void;
  onDiscard: (draftId: DraftId) => void;
  onContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onFileDrop: (draftId: DraftId, files: File[]) => void;
}) {
  const gt = useGT();
  const { draftId, onContextMenu, onDiscard, onFileDrop, onNavigate } = props;
  const composer = props.composer ?? EMPTY_COMPOSER_PARTS;
  const resolve = useMessages();
  const terminalLabels = terminalContextDisplayLabels(composer.terminalContexts, resolve);
  const promptPreview =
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
      .split("\n", 1)[0] ?? "";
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
      : attachmentCount === 0 && props.fallbackLabel !== null
        ? props.fallbackLabel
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
    onDiscard(draftId);
  };
  return (
    <li className="list-none">
      <Tooltip>
        <TooltipTrigger
          render={<div />}
          role="button"
          tabIndex={0}
          data-sidebar-row={`draft:${draftId}`}
          aria-label={accessibility.label}
          aria-current={accessibility.current}
          data-testid="sidebar-draft-row"
          className={cn(
            "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left text-sidebar-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            props.isActive
              ? "bg-sidebar-row-active forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
              : props.inOtherPane
                ? "bg-sidebar-row-active/50 hover:bg-sidebar-row-hover"
                : "bg-transparent hover:bg-sidebar-row-hover",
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
          <div className="relative z-10 h-12 px-2.5 pt-1.5">
            <div className="flex h-5 min-w-0 items-center gap-1.5">
              {props.project ? (
                <ProjectFavicon
                  project={props.project}
                  fallbackProjects={props.projectIconFallbacks}
                  className="size-4 shrink-0"
                />
              ) : null}
              <span
                className="min-w-0 flex-1 truncate text-start text-sm font-medium text-foreground/90"
                dir={markdownProseDirection(preview)}
              >
                {preview}
              </span>
              <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-end">
                <SidebarDraftDiscardButton onClick={handleDiscard}>
                  <SquarePenIcon aria-hidden className={draftPenClassName} />
                </SidebarDraftDiscardButton>
              </span>
            </div>
            <div className="mt-0.5 flex h-4 min-w-0 items-center text-xs text-secondary-label">
              {props.branch ? (
                <MiddleTruncate dir="ltr" value={props.branch} />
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
            </div>
          </div>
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
    </li>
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
  /** Every listed draft, newest first. */
  readonly draftIds: readonly DraftId[];
  /** The rows the shelf shows; a collapsed shelf keeps the open draft and drafts open in panes. */
  readonly shownDraftIds: readonly DraftId[];
  readonly routeDraftComposer: ComposerThreadDraftState | null;
  readonly terminalLabels: ReadonlyMap<string, string>;
  readonly paneDraftIds: ReadonlySet<DraftId>;
  readonly expanded: boolean;
  readonly toggleExpanded: () => void;
}

/**
 * Unsent drafts listed above the threads. The open draft keeps the row it had on
 * arrival (frozen content), so its row and jump number stay put while it is edited.
 */
export function useSidebarDrafts(
  scope: SidebarScope,
  routeDraftId: string | null,
  terminalLabels: ReadonlyMap<string, string>,
): SidebarDrafts {
  const [expanded, setExpanded] = useLocalStorage(DRAFTS_SHELF_EXPANDED_KEY, true, Schema.Boolean);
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
  const draftIds = useComposerDraftStore(
    useShallow((store) => {
      const listed: [string, DraftSessionState][] = [];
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
        if (isListed) listed.push([draftKey, session]);
      }
      listed.sort(([, left], [, right]) => right.createdAt.localeCompare(left.createdAt));
      return listed.map(([draftKey]) => DraftId.make(draftKey));
    }),
  );
  const paneDraftIds = new Set(paneDraftIdList);
  const shownDraftIds = expanded
    ? draftIds
    : draftIds.filter((draftId) => draftId === routeDraftId || paneDraftIds.has(draftId));
  return {
    draftIds,
    shownDraftIds,
    routeDraftComposer,
    terminalLabels,
    paneDraftIds,
    expanded,
    toggleExpanded: () => setExpanded((value) => !value),
  };
}

// Own store subscriptions keep per-keystroke composer updates
// inside this block. Vanishes at count 0.
export const SidebarDraftBlock = memo(function SidebarDraftBlock(props: {
  drafts: SidebarDrafts;
  jumpLabelByDraftId: ReadonlyMap<DraftId, string> | null;
  projectByKey: ReadonlyMap<string, EnvironmentProject>;
  projectIconFallbacksByKey?: ReadonlyMap<string, ReadonlyArray<EnvironmentProject>>;
  projectDisplayNameByKey: ReadonlyMap<string, string>;
  routeDraftId: string | null;
  onNavigateToDraft: (draftId: DraftId) => void;
  onDraftContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onFileDropDraft: (draftId: DraftId, files: File[]) => void;
}) {
  const gt = useGT();
  const { draftIds, shownDraftIds, routeDraftComposer, paneDraftIds } = props.drafts;
  const pendingOwners = usePendingKeyOwners();
  const draftThreadsByThreadKey = useComposerDraftStore((store) => store.draftThreadsByThreadKey);
  const draftsByThreadKey = useComposerDraftStore(
    useShallow((store) =>
      Object.fromEntries(
        // The open draft shows its frozen composer, so its keystrokes need no render here.
        shownDraftIds.flatMap((draftId) =>
          draftId === props.routeDraftId && routeDraftComposer !== null
            ? []
            : [[draftId, store.draftsByThreadKey[draftId]] as const],
        ),
      ),
    ),
  );
  const drafts = shownDraftIds.flatMap((draftId) => {
    const session = draftThreadsByThreadKey[draftId];
    const composer =
      (draftId === props.routeDraftId ? routeDraftComposer : null) ??
      draftsByThreadKey[draftId] ??
      null;
    return session ? [{ draftId, session, composer }] : [];
  });
  if (draftIds.length === 0) {
    return null;
  }
  return (
    <SortableSidebarMarker marker="drafts-block">
      <ul role="presentation" className="flex flex-col gap-px">
        <li data-thread-selection-safe className="mx-0.5 h-8 list-none">
          <CollapsibleSectionHeader
            expanded={props.drafts.expanded}
            onClick={props.drafts.toggleExpanded}
            weight="normal"
            data-testid="sidebar-drafts-shelf-toggle"
          >
            {props.drafts.expanded ? gt`Drafts` : gt`Drafts (${{ count: draftIds.length }})`}
          </CollapsibleSectionHeader>
        </li>
        {drafts.map(({ composer, draftId, session }) => {
          const projectKey = `${session.environmentId}:${session.projectId}`;
          return (
            <SidebarDraftRow
              key={draftId}
              branch={session.branch}
              draftId={draftId}
              composer={composer}
              fallbackLabel={
                draftTerminalLabel(session, props.drafts.terminalLabels) ??
                (pendingOwners.has(draftId) ? gt`API key` : null)
              }
              project={props.projectByKey.get(projectKey) ?? null}
              projectIconFallbacks={
                props.projectIconFallbacksByKey?.get(projectKey) ?? EMPTY_PROJECTS
              }
              projectDisplayName={props.projectDisplayNameByKey.get(projectKey) ?? null}
              isActive={draftId === props.routeDraftId}
              inOtherPane={draftId !== props.routeDraftId && paneDraftIds.has(draftId)}
              jumpLabel={props.jumpLabelByDraftId?.get(draftId) ?? null}
              onNavigate={props.onNavigateToDraft}
              onDiscard={discardComposerDraft}
              onContextMenu={props.onDraftContextMenu}
              onFileDrop={props.onFileDropDraft}
            />
          );
        })}
      </ul>
    </SortableSidebarMarker>
  );
});
