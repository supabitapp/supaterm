import type { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { EditorId } from "@supaterm/contracts/editor";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";

import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";

import type { ProjectActions } from "@supaterm/shared/projectScripts";
import type { ComposerThreadTarget, DraftId } from "../../composerDraftStore";
import {
  shouldShowEnvironmentIndicator,
  type EnvMode,
  type EnvironmentOption,
} from "../BranchToolbar.logic";
import { BranchToolbar } from "../BranchToolbar";
import { BranchToolbarEnvironmentSelector } from "../BranchToolbarEnvironmentSelector";
import GitActionsControl from "../GitActionsControl";
import ProjectScriptsControl, { type ProjectScriptActionResult } from "../ProjectScriptsControl";
import { useState, type ComponentProps, type ReactNode } from "react";
import { ThreadArtifacts } from "./ThreadArtifacts";
import { ThreadDetailsCard } from "./ThreadDetailsCard";
import { OpenInPicker } from "./OpenInPicker";
import { editorIconOptions } from "../editorIcons";
import { useRemoteOpenState } from "../../remoteOpen";
import { ThreadDetailsMachineLoad } from "./ThreadDetailsMachineLoad";
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { ThreadDetailsUsage } from "./ThreadDetailsUsage";
import { ThreadDetailsForkControl } from "./ThreadDetailsForkControl";
import { ThreadRepositorySections } from "./ThreadRepositorySections";
import { ThreadServersPanel } from "./ThreadServersPanel";
import { ThreadDetailsLimits, type ThreadDetailsLimitsInput } from "./ThreadDetailsLimits";
import { ThreadDetailsTasks } from "./ThreadDetailsTasks";
import type { TaskListPlan } from "../../session-logic";
import { ThreadDetailsItemsMenuItems } from "./ThreadDetailsItemsMenu";
import { useProject } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { ThreadDetailsThreadIssueRows } from "./ThreadDetailsIssueRows";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";
import {
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  THREAD_DETAILS_ITEMS,
  withoutParentCheckoutItems,
  type ThreadDetailsBlockId,
} from "./threadDetailsItems";
import { ThreadDetailsPresence } from "./ThreadDetailsMotion";
import { ThreadDetailsBlocks } from "./ThreadDetailsBlocks";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useClientSettings } from "../../hooks/useSettings";
import { SlidersHorizontalIcon } from "@supaterm/icons";
import { serverEnvironment } from "../../state/server";
import { shortcutLabelForCommand } from "../../keybindings";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";
import { Menu, MenuPopup } from "../ui/menu";
import { T } from "gt-react";

interface ThreadDetailsPanelProps extends Pick<
  ComponentProps<typeof ThreadDetailsCard>,
  "anchor" | "handle"
> {
  forceNewWorktree?: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  worktreePath: string | null;
  isServerThread: boolean;
  /** A side chat or side chat draft, which works in its parent's checkout. */
  sideChat: boolean;
  draftId?: DraftId;
  composerDraftTarget: ComposerThreadTarget;
  activeProjectName: string | undefined;
  activeProjectActions: ProjectActions | undefined;
  onProjectActionsMenuOpen: () => void;
  preferredScriptId: string | null;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  showOpenInPicker: boolean;
  openInShortcutEnabled: boolean;
  gitCwd: string | null;
  workspaceMutationId: string | null;
  isGitRepo: boolean;
  /** False when no worktree can come from this folder, so it offers no workspace modes. */
  offersWorkspaceModes: boolean;
  envLocked: boolean;
  machineLocked?: boolean;
  availableEnvironments: readonly EnvironmentOption[];
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  onEnvModeChange: (mode: EnvMode) => void;
  envMode: EnvMode;
  activeThreadBranchOverride?: string | null;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  onCheckoutPullRequestRequest?: (
    reference: string,
    provider: SourceControlProviderKind | undefined,
  ) => void;
  onComposerFocusRequest: () => void;
  onOpenChanges?: (repositoryPath: string | null, scope: "branch" | "unstaged") => void;
  onRunProjectScript: (script: ProjectScript) => void;
  onAddProjectScript: ComponentProps<typeof ProjectScriptsControl>["onAddScript"];
  onUpdateProjectScript: ComponentProps<typeof ProjectScriptsControl>["onUpdateScript"];
  onDeleteProjectScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
  contextWindow?: ComponentProps<typeof ThreadDetailsUsage>["contextWindow"];
  forkSource?: ComponentProps<typeof ThreadDetailsForkControl>["source"] | null;
  forkDisabled?: boolean;
  onForkFromRun?: ComponentProps<typeof ThreadDetailsForkControl>["onForkFromRun"];
  usage: ThreadDetailsLimitsInput;
  taskList: TaskListPlan | null;
}

const scratchWorkspaceRootAtomFamily = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): string | null | undefined => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    return config == null ? undefined : (config.scratchWorkspaceRoot ?? null);
  }).pipe(Atom.withLabel(`web-scratch-workspace-root:${environmentId}`)),
);

export function ThreadDetailsPanel(props: ThreadDetailsPanelProps) {
  const settingsVisibility = useClientSettings(resolveThreadDetailsVisibility);
  const visible = props.sideChat
    ? withoutParentCheckoutItems(settingsVisibility)
    : settingsVisibility;
  const order = useClientSettings(resolveThreadDetailsOrder);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  // Same rule as the composer strip: a lone remote machine still gets a row,
  // shown as a static label because there is nothing to pick.
  const canPickEnvironment = props.availableEnvironments.length > 1;
  const showEnvironment = shouldShowEnvironmentIndicator({
    activeEnvironment:
      props.availableEnvironments.find((env) => env.environmentId === props.environmentId) ?? null,
    canPickEnvironment,
  });
  const activeThreadRef = { environmentId: props.environmentId, threadId: props.threadId };
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const scratchWorkspaceRoot = useAtomValue(scratchWorkspaceRootAtomFamily(props.environmentId));
  const tracksFolders = (project?.trackedFolders?.length ?? 0) > 0;
  // A worktree thread reaches tracked repositories only through its own task folder.
  const taskFolderQuery = useEnvironmentQuery(
    // Asked whatever the project tracks now: a thread keeps its task folder when that changes.
    props.isServerThread && props.worktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: props.environmentId,
          input: { worktreePath: props.worktreePath },
        })
      : null,
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  const remoteOpenMode = useRemoteOpenState(props.environmentId).mode;
  const hasOpenInTarget =
    remoteOpenMode !== "local-exec" ||
    editorIconOptions(navigator.platform).some((option) =>
      props.availableEditors.includes(option.value),
    );
  // A task folder's plain project directory can sit inside someone else's repository.
  const folderIsRepo = props.isGitRepo && taskFolder?.projectIsWorktree !== false;
  // A No project thread's folder sits inside the shared scratch root, so it must never get git.
  // Until the config and project load, a No project thread looks like any other folder.
  const offersGit =
    props.gitCwd !== null &&
    scratchWorkspaceRoot !== undefined &&
    project !== null &&
    !isScratchProject(project, scratchWorkspaceRoot);
  // Until its new worktree exists, `gitCwd` is the project's checkout, whose changes it won't get.
  const awaitsNewWorktree =
    props.offersWorkspaceModes &&
    (props.forceNewWorktree || (props.envMode === "worktree" && props.worktreePath === null));
  const showChanges = visible.changes && !awaitsNewWorktree;
  const branchToolbarProps = {
    // Workspace modes follow the composer's rule, not this folder's own status.
    showGitControls: props.offersWorkspaceModes,
    environmentId: props.environmentId,
    threadId: props.threadId,
    projectId: props.projectId,
    worktreePath: props.worktreePath,
    isServerThread: props.isServerThread,
    ...(props.draftId ? { draftId: props.draftId } : {}),
    composerDraftTarget: props.composerDraftTarget,
    onEnvModeChange: props.onEnvModeChange,
    startFromOrigin: props.startFromOrigin,
    onStartFromOriginChange: props.onStartFromOriginChange,
    envMode: props.envMode,
    ...(props.activeThreadBranchOverride !== undefined
      ? { activeThreadBranchOverride: props.activeThreadBranchOverride }
      : {}),
    envLocked: props.envLocked,
    machineLocked: props.machineLocked ?? props.envLocked,
    forceNewWorktree: props.forceNewWorktree ?? false,
    onComposerFocusRequest: props.onComposerFocusRequest,
    ...(props.onCheckoutPullRequestRequest
      ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
      : {}),
  };

  return (
    <ThreadDetailsCard
      threadRef={{ environmentId: props.environmentId, threadId: props.threadId }}
      anchor={props.anchor}
      handle={props.handle}
      contentKey={`${order.join()}:${THREAD_DETAILS_ITEMS.filter((item) => visible[item.id])
        .map((item) => item.id)
        .join()}:${showChanges}`}
      onContextMenu={(event) => {
        // Popups the card opens bubble here through React; they, fields, links, and selected text
        // keep their own menus.
        const target = event.target;
        const selection = event.currentTarget.ownerDocument.getSelection();
        if (
          !(target instanceof Element) ||
          !event.currentTarget.contains(target) ||
          target.closest("input, textarea, [contenteditable], a[href]") ||
          (selection &&
            !selection.isCollapsed &&
            (event.currentTarget.contains(selection.anchorNode) ||
              event.currentTarget.contains(selection.focusNode)))
        )
          return;
        event.preventDefault();
        setMenuPosition({ x: event.clientX, y: event.clientY });
      }}
    >
      {(density) => {
        // Section flags follow the rows that will render, so no empty section steals the divider rule.
        const show = {
          environment: showEnvironment && visible.environment,
          openIn: visible.openIn && props.showOpenInPicker && hasOpenInTarget,
          scripts: visible.scripts && props.activeProjectActions !== undefined,
          branch: offersGit && folderIsRepo && visible.branch,
          // Without a branch selector, linked pull requests and issues still need somewhere to show.
          pullRequests: !(offersGit && folderIsRepo) && visible.branch,
          // A plain folder that tracks repositories is not asked to become one itself.
          git:
            offersGit &&
            props.activeProjectName !== undefined &&
            (folderIsRepo || (!tracksFolders && taskFolder === null)) &&
            (visible.gitActions || (showChanges && folderIsRepo)),
          // Also for a project that tracks nothing: a thread can change a submodule.
          repositories: offersGit && density !== "essential" && visible.repositories,
          context: !props.draftId && visible.context,
          details: density === "full" && !props.draftId,
        };
        const blocks: Record<ThreadDetailsBlockId, ReactNode> = {
          environment: show.environment ? (
            <BranchToolbarEnvironmentSelector
              displayMode="panel"
              autoEnvironmentLabel={props.autoEnvironmentLabel}
              onAutoEnvironment={props.onAutoEnvironment}
              envLocked={props.envLocked}
              environmentId={props.environmentId}
              availableEnvironments={props.availableEnvironments}
              {...(canPickEnvironment ? { onEnvironmentChange: props.onEnvironmentChange } : {})}
            />
          ) : null,
          openIn: show.openIn ? (
            <OpenInPicker
              openFavoriteEditorShortcutLabel={shortcutLabelForCommand(
                props.keybindings,
                "editor.openFavorite",
              )}
              environmentId={props.environmentId}
              availableEditors={props.availableEditors}
              openInCwd={props.gitCwd}
              enableShortcut={props.openInShortcutEnabled}
              displayMode="panel"
            />
          ) : null,
          scripts:
            show.scripts && props.activeProjectActions ? (
              <ProjectScriptsControl
                environmentId={props.environmentId}
                actions={props.activeProjectActions}
                onActionsMenuOpen={props.onProjectActionsMenuOpen}
                preferredScriptId={props.preferredScriptId}
                onRunScript={props.onRunProjectScript}
                onAddScript={props.onAddProjectScript}
                onUpdateScript={props.onUpdateProjectScript}
                onDeleteScript={props.onDeleteProjectScript}
              />
            ) : null,
          branch:
            show.branch || show.pullRequests ? (
              <>
                <ThreadDetailsPresence>
                  {show.branch ? (
                    <BranchToolbar layout="panel" panelSection="branch" {...branchToolbarProps} />
                  ) : null}
                </ThreadDetailsPresence>
                {show.pullRequests ? (
                  <>
                    <ThreadDetailsThreadPrRows
                      threadRef={activeThreadRef}
                      project={project}
                      composerTarget={props.composerDraftTarget}
                    />
                    <ThreadDetailsThreadIssueRows threadRef={activeThreadRef} />
                  </>
                ) : null}
              </>
            ) : null,
          git:
            show.git && props.gitCwd ? (
              <GitActionsControl
                compact={density !== "full"}
                showActions={visible.gitActions}
                showChanges={showChanges}
                gitCwd={props.gitCwd}
                name={props.activeProjectName ?? ""}
                workspaceMutationId={props.workspaceMutationId}
                activeThreadRef={activeThreadRef}
                {...(props.draftId ? { draftId: props.draftId } : {})}
                {...(props.onOpenChanges ? { onOpenChanges: props.onOpenChanges } : {})}
              />
            ) : null,
          repositories: show.repositories ? (
            <ThreadRepositorySections
              environmentId={props.environmentId}
              threadId={props.threadId}
              projectId={props.projectId}
              isServerThread={props.isServerThread}
              threadCwd={props.gitCwd}
              taskFolder={taskFolder}
              reachesTracked={props.worktreePath === null ? tracksFolders : taskFolder !== null}
              onTaskFolderChange={taskFolderQuery.refresh}
              explainsEmpty={!folderIsRepo}
              workspaceMutationId={props.workspaceMutationId}
              onOpenChanges={showChanges ? props.onOpenChanges : undefined}
              showActions={visible.gitActions}
            />
          ) : null,
          artifacts:
            props.isServerThread && visible.artifacts && !props.draftId ? (
              <ThreadArtifacts key={props.threadId} threadRef={activeThreadRef} />
            ) : null,
          context: show.context ? (
            <ThreadDetailsUsage contextWindow={props.contextWindow ?? null}>
              {props.forkSource && props.onForkFromRun ? (
                <ThreadDetailsForkControl
                  key={props.threadId}
                  source={props.forkSource}
                  disabled={props.forkDisabled ?? false}
                  onForkFromRun={props.onForkFromRun}
                />
              ) : null}
            </ThreadDetailsUsage>
          ) : null,
          servers:
            show.details && visible.servers ? (
              <ThreadServersPanel environmentId={props.environmentId} threadId={props.threadId} />
            ) : null,
          automations:
            show.details && visible.automations ? (
              <ThreadAutomationsPanel
                environmentId={props.environmentId}
                threadId={props.threadId}
              />
            ) : null,
          relationships:
            show.details && (visible.lineage || visible.sideChats) ? (
              <ThreadRelationshipsPanel
                environmentId={props.environmentId}
                threadId={props.threadId}
                showLineage={visible.lineage}
                showSideChats={visible.sideChats}
              />
            ) : null,
          tasks:
            visible.tasks && props.taskList ? (
              <ThreadDetailsTasks plan={props.taskList} compact={density !== "full"} />
            ) : null,
          usage: visible.usage ? (
            <ThreadDetailsLimits {...props.usage} environmentId={props.environmentId} />
          ) : null,
          machineLoad: visible.machineLoad ? (
            <ThreadDetailsMachineLoad environmentId={props.environmentId} />
          ) : null,
        };
        return (
          <>
            <div className="group/details-items">
              <ThreadDetailsBlocks order={order} blocks={blocks} />

              {/* Shown only when no section above has content, so an emptied card can be refilled.
                  `:not(:empty)` instead of `>*` makes WebKit restyle the page for each added icon. */}
              <div className="p-2 group-has-[[data-thread-details-block]>*]/details-items:hidden">
                <ThreadDetailsControl
                  size="xs"
                  variant="ghost"
                  part="row"
                  panel
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenuPosition({ x: rect.left, y: rect.bottom });
                  }}
                >
                  <SlidersHorizontalIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                  <span>
                    <T>Choose what to show</T>
                  </span>
                </ThreadDetailsControl>
              </div>
            </div>

            <Menu
              open={menuPosition !== null}
              onOpenChange={(open) => !open && setMenuPosition(null)}
            >
              <MenuPopup
                anchor={
                  menuPosition
                    ? {
                        getBoundingClientRect: () =>
                          new DOMRect(menuPosition.x, menuPosition.y, 0, 0),
                      }
                    : undefined
                }
                align="start"
                side="bottom"
              >
                <ThreadDetailsItemsMenuItems />
              </MenuPopup>
            </Menu>
          </>
        );
      }}
    </ThreadDetailsCard>
  );
}
