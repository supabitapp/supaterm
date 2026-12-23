import { useAtomValue } from "@effect/atom-react";
import { contextMenuSourceOf } from "../contextMenuSource";
import { ThreadDetailsComboboxControl } from "./chat/ThreadDetailsControl";
import { ComposerContextLabel } from "./ComposerContextLabel";
import { useRightPanelStore } from "../rightPanelStore";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolveCheckoutBranch } from "@supaterm/client-runtime/checkout-branch";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  GitManagerError,
  trimAsciiWhitespace,
  type ContextMenuItem,
  type EnvironmentId,
  type VcsRef,
  type ScopedThreadRef,
  type SourceControlProviderKind,
  type ThreadId,
} from "@supaterm/contracts";
import { FolderPlusIcon, GitBranchIcon } from "@supaterm/icons";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from "react";

import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useShortcutLabel } from "../hooks/useShortcutLabel";
import { readLocalApi } from "../localApi";
import { useOpenPrLink } from "../lib/openPullRequestLink";
import { usePaginatedBranches } from "../state/queries";
import { environmentPresentations } from "../state/presentation";
import { useProjectClone } from "../state/projectClones";
import { readThreadShell, useProject, useProjects, useQuietThreadShell } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { threadEnvironment, useBranchPullRequestLinkedElsewhere } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { gitEnvironment } from "../state/git";
import { vcsEnvironment } from "../state/vcs";
import { cn } from "../lib/utils";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./chat/threadDetailsPanelStyles";
import { ThreadDetailsThreadPrRows } from "./chat/ThreadDetailsPrRows";
import { ThreadDetailsThreadIssueRows } from "./chat/ThreadDetailsIssueRows";
import { parsePullRequestReference } from "@supaterm/client-runtime/pull-request-link-input";
import { getSourceControlPresentation } from "../sourceControlPresentation";
import { useComposerMenuProps } from "./chat/composerEventScope";
import {
  type BranchHold,
  deriveLocalBranchNameFromRemoteRef,
  isBranchHoldCurrent,
  isWorktreeChangeBlocked,
  resolveBranchTriggerLabel,
  resolveBranchToolbarPrBranch,
  resolveBranchSelectionTarget,
  resolveBranchToolbarValue,
  resolveConfirmedSelectedRef,
  resolveDraftEnvModeAfterBranchChange,
  resolveEffectiveEnvMode,
  resolveEnvironmentSelectionAfterBranchChange,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
  toBranchActionErrorMessage,
} from "./BranchToolbar.logic";
import {
  ThreadLinkedIssueBadgeControl,
  ThreadPullRequestBadgeControl,
  resolveDisplayedThreadPr,
  useThreadDisplayedPullRequest,
} from "./ThreadStatusIndicators";

import { ComboboxItem } from "./ui/combobox";
import { ComposerControl } from "./chat/ComposerControl";
import { MiddleTruncate } from "./ui/middle-truncate";
import { closeOpenPopups } from "./ui/open-popups";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { PickerRowContent } from "./ui/picker-row-content";
import { BranchPicker, BranchPickerRefItem } from "./BranchPicker";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { msg, T, useGT, useMessages, Var, plural, part, select } from "gt-react";
import { changeRequestTermKind } from "./pullRequest/changeRequestTerm";
import { usePullRequestHandoffs } from "./pullRequest/usePullRequestActions";
import { ProjectFavicon } from "./ProjectFavicon";
import { openCommandPalette } from "../commandPaletteBus";
import { findProjectForChangeRequest } from "@supaterm/client-runtime/change-request-links";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";

export interface BranchToolbarBranchSelectorHandle {
  open: () => void;
}

interface BranchToolbarBranchSelectorProps {
  forceNewWorktree?: boolean;
  ref?: Ref<BranchToolbarBranchSelectorHandle>;
  className?: string;
  displayMode?: "toolbar" | "panel";
  environmentId: EnvironmentId;
  threadId: ThreadId;
  draftId?: DraftId;
  composerDraftTarget?: ScopedThreadRef | DraftId;
  envLocked: boolean;
  effectiveEnvModeOverride?: "local" | "worktree";
  activeThreadBranchOverride?: string | null;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  onCheckoutPullRequestRequest?: (
    reference: string,
    provider: SourceControlProviderKind | undefined,
  ) => void;
  onComposerFocusRequest?: () => void;
}

const isGitManagerError = Schema.is(GitManagerError);

const WORKTREE_CHANGE_BLOCKED_MESSAGE = msg("Stop the current turn to switch worktrees.");

// Both branch pickers for a draft share the latest selection.
const latestDraftPicks = new Map<DraftId, { token: symbol; stop: () => void }>();

// Picker checkouts by environment and checkout: null while in flight, then the branch it landed
// on. Shared because a draft thread mounts two selectors on one checkout, and the switch's own
// settle reloads refs for both.
const pickerCheckouts = new Map<string, string | null>();
const pickerCheckoutKey = (environmentId: string, cwd: string) => `${environmentId}\u0000${cwd}`;

export function BranchToolbarBranchSelector({
  forceNewWorktree = false,
  ref,
  className,
  displayMode = "toolbar",
  environmentId,
  threadId,
  draftId,
  composerDraftTarget,
  envLocked,
  effectiveEnvModeOverride,
  activeThreadBranchOverride,
  startFromOrigin,
  onStartFromOriginChange,
  onCheckoutPullRequestRequest,
  onComposerFocusRequest,
}: BranchToolbarBranchSelectorProps) {
  const gt = useGT();
  const messages = useMessages();
  const composerFloatingLayerProps = useComposerMenuProps();
  const branchShortcut = useShortcutLabel(displayMode === "toolbar" ? "composer.branch" : null);
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const stopThreadSession = useAtomCommand(threadEnvironment.stopSession, "thread session stop");
  const updateThreadMetadata = useAtomCommand(
    threadEnvironment.updateMetadata,
    "thread metadata update",
  );
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, {
    reportFailure: false,
  });
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, {
    reportFailure: false,
  });
  const refreshLocalStatusForPicker = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const createRefMutation = useAtomCommand(vcsEnvironment.createRef, {
    reportFailure: false,
  });
  const threadRef = scopeThreadRef(environmentId, threadId);
  const serverThread = useQuietThreadShell(threadRef);
  const serverSession = serverThread?.runtime ?? null;
  const draftThread = useComposerDraftStore((store) =>
    draftId ? store.getDraftSession(draftId) : store.getDraftThreadByRef(threadRef),
  );
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);

  const activeProjectRef = serverThread
    ? scopeProjectRef(serverThread.environmentId, serverThread.projectId)
    : draftThread
      ? scopeProjectRef(draftThread.environmentId, draftThread.projectId)
      : null;
  const activeProject = useProject(activeProjectRef);

  const activeThreadId = serverThread?.id ?? (draftThread ? threadId : undefined);
  const activeThreadBranch =
    activeThreadBranchOverride !== undefined
      ? activeThreadBranchOverride
      : (serverThread?.branch ?? draftThread?.branch ?? null);
  const activeWorktreePath = forceNewWorktree
    ? null
    : serverThread
      ? serverThread.worktreePath
      : (draftThread?.worktreePath ?? null);
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const branchCwd = activeWorktreePath ?? activeProjectCwd;
  const hasServerThread = serverThread !== null;
  const canUpdateThreadBranch = !hasServerThread || canOperateThread;
  const canChangeThreadBranch = canWriteSourceControl && canUpdateThreadBranch;
  const effectiveEnvMode =
    effectiveEnvModeOverride ??
    resolveEffectiveEnvMode({
      activeWorktreePath,
      hasServerThread,
      draftThreadEnvMode: draftThread?.envMode,
    });

  const isDraftOnCurrentProject = () => {
    const store = useComposerDraftStore.getState();
    const currentDraft = draftId
      ? store.getDraftSession(draftId)
      : store.getDraftThreadByRef(threadRef);
    return Boolean(
      currentDraft &&
      !currentDraft.promotedTo &&
      currentDraft.environmentId === environmentId &&
      currentDraft.projectId === activeProject?.id,
    );
  };

  const readLatestThreadState = () =>
    readThreadShell(threadRef) ??
    serverThread ?? { runtime: null, worktreePath: activeWorktreePath };

  const setThreadBranch = (
    branch: string | null,
    worktreePath: string | null,
    onMetadataFailure?: () => void,
    remoteBase = false,
  ) => {
    if (
      !activeThreadId ||
      !activeProject ||
      (hasServerThread && !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
    )
      return false;
    const latest = readLatestThreadState();
    if (
      isWorktreeChangeBlocked({
        runtime: latest.runtime,
        currentWorktreePath: latest.worktreePath,
        nextWorktreePath: worktreePath,
      })
    ) {
      toastManager.add(
        stackedThreadToast({ type: "warning", title: messages(WORKTREE_CHANGE_BLOCKED_MESSAGE) }),
      );
      return false;
    }
    if (latest.runtime && worktreePath !== latest.worktreePath) {
      void stopThreadSession({
        environmentId,
        input: { threadId: activeThreadId },
      });
    }
    if (hasServerThread) {
      void updateThreadMetadata({
        environmentId,
        input: {
          threadId: activeThreadId,
          branch,
          worktreePath,
        },
      }).then((result) => {
        if (result._tag !== "Success") onMetadataFailure?.();
      });
      return true;
    }
    if (!isDraftOnCurrentProject()) return false;
    const nextDraftEnvMode = resolveDraftEnvModeAfterBranchChange({
      nextWorktreePath: worktreePath,
      currentWorktreePath: activeWorktreePath,
      effectiveEnvMode,
    });
    setDraftThreadContext(draftId ?? threadRef, {
      branch,
      worktreePath,
      envMode: nextDraftEnvMode,
      environmentSelection: resolveEnvironmentSelectionAfterBranchChange({
        remoteBase,
        current: draftThread?.environmentSelection,
      }),
    });
    return true;
  };

  const [isBranchMenuOpen, setIsBranchMenuOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState("");

  const branchStatusQuery = useEnvironmentQuery(
    branchCwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: { cwd: branchCwd },
        }),
  );
  const connectionPhase = useAtomValue(environmentPresentations.connectionPhaseAtom(environmentId));
  // The send-owning view loads the default worktree base itself, so refs load here for the menu,
  // and for the cached current branch when an unreachable environment cannot report status.
  const shouldLoadBranches =
    isBranchMenuOpen ||
    (branchStatusQuery.data === null &&
      connectionPhase !== undefined &&
      connectionPhase !== "connected" &&
      connectionPhase !== "connecting");
  const projectStatusQuery = useEnvironmentQuery(
    activeProjectCwd !== null && (isBranchMenuOpen || activeProjectCwd === branchCwd)
      ? vcsEnvironment.status({ environmentId, input: { cwd: activeProjectCwd } })
      : null,
  );
  const activeProjectCheckoutRoot = projectStatusQuery.data?.workingTree.rootPath;
  const trimmedBranchQuery = trimAsciiWhitespace(branchQuery);
  const branchRefState = usePaginatedBranches(
    {
      environmentId,
      cwd: shouldLoadBranches ? branchCwd : null,
      // Substring search needs sanitized names to detect new-branch collisions; refs cannot contain ASCII
      // spaces.
      query: sanitizeNewRefName(trimmedBranchQuery),
    },
    messages,
  );
  const refs = branchRefState.refs;
  const branchByName = new Map(refs.map((refName) => [refName.name, refName] as const));
  const normalizedBranchQuery = trimmedBranchQuery.toLowerCase();
  const prReference = parsePullRequestReference(trimmedBranchQuery);
  const canCheckoutPullRequest =
    canChangeThreadBranch && prReference !== null && onCheckoutPullRequestRequest !== undefined;
  const linkedPullRequest = canCheckoutPullRequest
    ? sourceControlClients.parseChangeRequestUrl(prReference)
    : null;
  // Only the server knows the project's other remotes, renames and forks.
  const outsidePullRequest =
    linkedPullRequest !== null &&
    activeProject !== null &&
    !findProjectForChangeRequest([activeProject], linkedPullRequest.link)
      ? linkedPullRequest
      : null;
  const outsidePullRequestQuery = useEnvironmentQuery(
    outsidePullRequest !== null && prReference !== null && activeProjectCwd !== null
      ? gitEnvironment.pullRequestResolution({
          environmentId,
          input: { cwd: activeProjectCwd, reference: prReference },
        })
      : null,
  );
  const isPullRequestForeign =
    isGitManagerError(outsidePullRequestQuery.failure) &&
    outsidePullRequestQuery.failure.reason === "foreign_repository";
  const projects = useProjects();
  const pullRequestProject =
    isPullRequestForeign && outsidePullRequest !== null
      ? findProjectForChangeRequest(
          projects.filter((project) => project.environmentId === environmentId),
          outsidePullRequest.link,
        )
      : undefined;
  const { startHandoff } = usePullRequestHandoffs({
    environmentId,
    detail:
      pullRequestProject && prReference !== null
        ? {
            projectId: pullRequestProject.id,
            workspaceRoot: pullRequestProject.workspaceRoot,
            url: prReference,
          }
        : null,
  });
  const isCheckingPullRequest =
    outsidePullRequestQuery.isPending &&
    outsidePullRequestQuery.data === null &&
    outsidePullRequestQuery.failure === null;
  const isSelectingWorktreeBase =
    effectiveEnvMode === "worktree" && !envLocked && !activeWorktreePath;
  const isWorktreeChangeBlockedForRef = (refName: VcsRef) =>
    activeProjectCwd !== null &&
    isWorktreeChangeBlocked({
      runtime: serverSession,
      currentWorktreePath: serverThread ? serverThread.worktreePath : activeWorktreePath,
      nextWorktreePath: isSelectingWorktreeBase
        ? null
        : resolveBranchSelectionTarget({
            activeProjectCwd,
            activeProjectCheckoutRoot,
            activeWorktreePath,
            refName,
          }).nextWorktreePath,
    });
  const checkoutPullRequestItemValue =
    canCheckoutPullRequest && !isPullRequestForeign && !isCheckingPullRequest
      ? `__checkout_pull_request__:${prReference}`
      : null;
  const canCreateBranch =
    canChangeThreadBranch &&
    !isSelectingWorktreeBase &&
    trimmedBranchQuery.length > 0 &&
    // Git allows no colon in a ref name, so a pasted URL never becomes one.
    !trimmedBranchQuery.includes(":");
  const newRefName = sanitizeNewRefName(trimmedBranchQuery);
  const hasExactBranchMatch = branchByName.has(newRefName);
  const createBranchItemValue = canCreateBranch
    ? `__create_new_branch__:${trimmedBranchQuery}`
    : null;
  const pickerCreateBranchItemValue = hasExactBranchMatch ? null : createBranchItemValue;
  const foreignPullRequestItemValue = isPullRequestForeign
    ? `__foreign_pull_request__:${prReference}`
    : null;
  const pullRequestItemValue = checkoutPullRequestItemValue ?? foreignPullRequestItemValue;
  const pullRequestItems = pullRequestItemValue ? [pullRequestItemValue] : [];
  const branchPickerItems = [
    ...(hasExactBranchMatch ? [] : pullRequestItems),
    ...refs.map((refName) => refName.name),
    ...(hasExactBranchMatch ? pullRequestItems : []),
    ...(pickerCreateBranchItemValue ? [pickerCreateBranchItemValue] : []),
  ];
  const filteredBranchPickerItems =
    normalizedBranchQuery.length === 0
      ? branchPickerItems
      : branchPickerItems.filter((itemValue) =>
          shouldIncludeBranchPickerItem({
            itemValue,
            normalizedQuery: normalizedBranchQuery,
            createBranchItemValue: pickerCreateBranchItemValue,
            checkoutPullRequestItemValue: pullRequestItemValue,
          }),
        );
  const hasNextPage =
    branchRefState.data?.nextCursor !== null && branchRefState.data?.nextCursor !== undefined;
  const isFetchingNextPage = branchRefState.isFetchingNextPage;
  const isInitialBranchesLoadPending = branchRefState.isPending && branchRefState.data === null;
  const currentGitBranch = resolveCheckoutBranch(
    branchStatusQuery.data,
    refs.find((refName) => refName.current)?.name ?? activeThreadBranch,
  );
  const sourceControlPresentation = getSourceControlPresentation(
    branchStatusQuery.data?.sourceControlProvider,
  );
  const SourceControlIcon = sourceControlPresentation.Icon;
  const canonicalActiveBranch = resolveBranchToolbarValue({
    envMode: effectiveEnvMode,
    activeWorktreePath,
    activeThreadBranch,
    currentGitBranch,
  });
  const [branchHold, setBranchHold] = useState<BranchHold | null>(null);
  const branchHoldCurrent =
    branchHold !== null &&
    isBranchHoldCurrent(branchHold, {
      canonicalBranch: canonicalActiveBranch,
      environmentId,
      cwd: branchCwd,
    });
  if (branchHold !== null && !branchHoldCurrent) setBranchHold(null);
  const [resolvedActiveBranch, setOptimisticBranch] = useOptimistic(
    branchHoldCurrent ? branchHold.branch : canonicalActiveBranch,
    (_currentBranch: string | null, optimisticBranch: string | null) => optimisticBranch,
  );
  const listedActiveBranch =
    resolvedActiveBranch === null ? null : (branchByName.get(resolvedActiveBranch) ?? null);
  const needsRemoteBranchCheck =
    branchCwd !== null &&
    resolvedActiveBranch !== null &&
    listedActiveBranch === null &&
    effectiveEnvMode === "worktree" &&
    !activeWorktreePath &&
    startFromOrigin;
  const activeBranchRefQuery = useEnvironmentQuery(
    needsRemoteBranchCheck
      ? vcsEnvironment.listRefs({
          environmentId,
          input: {
            cwd: branchCwd,
            query: resolvedActiveBranch,
            limit: 10,
          },
        })
      : null,
  );
  const queriedActiveBranch = activeBranchRefQuery.data?.refs.find(
    (refName) => refName.name === resolvedActiveBranch,
  );
  const resolvedActiveBranchIsRemote =
    listedActiveBranch !== null
      ? listedActiveBranch.isRemote === true
      : queriedActiveBranch
        ? queriedActiveBranch.isRemote === true
        : null;
  const [isBranchActionPending, startBranchActionTransition] = useTransition();
  const totalBranchCount = branchRefState.data?.totalCount ?? 0;
  const branchStatusText = hasNextPage
    ? gt`${plural(
        { count: totalBranchCount },
        {
          one: part`Showing ${{ shown: refs.length.toLocaleString() }} of ${{ total: totalBranchCount.toLocaleString() }} refs`,
          other: part`Showing ${{ shown: refs.length.toLocaleString() }} of ${{ total: totalBranchCount.toLocaleString() }} refs`,
        },
      )}`
    : null;

  const copyBranchName = (branchName: string) => {
    void writeTextToClipboard(branchName, {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    }).then(undefined, (error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy branch name`,
          description: toBranchActionErrorMessage(error, messages),
        }),
      );
    });
  };

  const handleBranchContextMenu = (event: ReactMouseEvent, branchName: string | null) => {
    if (!branchName) return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem<"copy-branch-name">[] = [
      { id: "copy-branch-name", label: gt`Copy branch name`, icon: "copy" },
    ];
    void api.contextMenu
      .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
      .then((action) => {
        if (action === "copy-branch-name") copyBranchName(branchName);
      });
  };

  const runBranchAction = (action: () => Promise<void>) => {
    if (
      !readEnvironmentScope(environmentId, AuthSourceControlWriteScope) ||
      (hasServerThread && !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
    ) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action unavailable`,
          description: gt`This connection cannot change the thread's branch.`,
        }),
      );
      return;
    }
    if (!hasServerThread) {
      if (!isDraftOnCurrentProject()) return false;
      setDraftThreadContext(draftId ?? threadRef, { environmentSelection: "manual" });
    }
    startBranchActionTransition(async () => {
      await action();
      branchRefState.refresh();
    });
  };

  const latestSelectionRef = useRef<symbol | null>(null);
  const beginBranchPick = () => {
    const token = Symbol();
    latestSelectionRef.current = token;
    if (hasServerThread) return () => latestSelectionRef.current === token;
    const store = useComposerDraftStore.getState();
    const target = draftId ?? threadRef;
    const targetId = draftId ?? store.getDraftIdByRef(threadRef);
    if (!targetId) return () => latestSelectionRef.current === token;
    latestDraftPicks.get(targetId)?.stop();
    // Watches the draft for the pick's own lifetime, not the selector's: closing Thread Details
    // must not drop a checkout that lands later, but any workspace change in between must.
    let previous = store.getDraftThread(target);
    const stop = useComposerDraftStore.subscribe((state) => {
      const current = state.getDraftThread(target);
      if (
        current?.environmentId !== previous?.environmentId ||
        current?.projectId !== previous?.projectId ||
        current?.envMode !== previous?.envMode ||
        current?.worktreePath !== previous?.worktreePath ||
        current?.promotedTo !== previous?.promotedTo
      ) {
        stop();
        if (latestDraftPicks.get(targetId)?.token === token) latestDraftPicks.delete(targetId);
      }
      previous = current;
    });
    latestDraftPicks.set(targetId, { token, stop });
    return () => latestDraftPicks.get(targetId)?.token === token;
  };

  // The picker's list, and the server's coalesced ref listing, can predate a checkout an agent
  // ran itself. Only the claimed worktree's live HEAD confirms the claim; an unconfirmed one
  // falls back to a real checkout, which Git refuses if the branch is checked out elsewhere.
  const readSelectedRef = (worktreePath: string, listedRef: VcsRef) =>
    resolveConfirmedSelectedRef(listedRef, async (cursor) => {
      const result = await readRefs({
        environmentId,
        input: {
          cwd: worktreePath,
          query: listedRef.name.slice(0, 256),
          refKind: "local",
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      return result._tag === "Success" ? result.value : null;
    });

  const selectBranch = async (listedRef: VcsRef) => {
    if (!canUpdateThreadBranch || !branchCwd || !activeProjectCwd || isBranchActionPending) return;
    const isCurrentPick = beginBranchPick();
    const projectCheckoutRoot = activeProjectCheckoutRoot;
    const projectRefName = projectStatusQuery.data?.refName ?? null;

    let latest = readLatestThreadState();
    if (isSelectingWorktreeBase) {
      if (latest.worktreePath) return;
      setThreadBranch(listedRef.name, null, undefined, listedRef.isRemote === true);
      handleOpenChange(false);
      onComposerFocusRequest?.();
      return;
    }

    handleOpenChange(false);
    onComposerFocusRequest?.();

    const refName = listedRef.worktreePath
      ? await readSelectedRef(listedRef.worktreePath, listedRef)
      : listedRef;
    // A later pick made while this one was confirming its worktree wins.
    if (!isCurrentPick()) return;
    latest = readLatestThreadState();
    const selectionTarget = resolveBranchSelectionTarget({
      activeProjectCwd,
      activeProjectCheckoutRoot: projectCheckoutRoot,
      activeWorktreePath: latest.worktreePath,
      refName,
    });

    if (
      isWorktreeChangeBlocked({
        runtime: latest.runtime,
        currentWorktreePath: latest.worktreePath,
        nextWorktreePath: selectionTarget.nextWorktreePath,
      })
    )
      return;

    if (
      selectionTarget.reuseExistingWorktree &&
      !(selectionTarget.staysInActiveCheckout && canWriteSourceControl)
    ) {
      setThreadBranch(refName.name, selectionTarget.nextWorktreePath);
      return;
    }

    const selectedBranchName = refName.isRemote
      ? deriveLocalBranchNameFromRemoteRef(refName.name, refName.remoteName)
      : refName.name;

    runBranchAction(async () => {
      const previousBranch = resolvedActiveBranch;
      setOptimisticBranch(selectedBranchName);
      const checkoutKey = pickerCheckoutKey(environmentId, selectionTarget.checkoutCwd);
      pickerCheckouts.set(checkoutKey, null);
      const checkoutResult = await switchRef({
        environmentId,
        input: {
          cwd: selectionTarget.checkoutCwd,
          refName: refName.name,
        },
      });
      if (checkoutResult._tag === "Success") {
        const nextBranchName = refName.isRemote
          ? (checkoutResult.value.refName ?? selectedBranchName)
          : selectedBranchName;
        pickerCheckouts.set(checkoutKey, nextBranchName);
        const movesCheckout = selectionTarget.checkoutCwd !== branchCwd;
        let hold: BranchHold | null = null;
        const applied =
          (hasServerThread || isCurrentPick()) &&
          setThreadBranch(
            nextBranchName,
            selectionTarget.nextWorktreePath,
            // A failed move leaves the thread in its old checkout, which never had the new branch.
            movesCheckout
              ? () => setBranchHold((current) => (current === hold ? null : current))
              : undefined,
          );
        if (applied) {
          hold = {
            branch: nextBranchName,
            environmentId,
            // The thread keeps its old checkout until the metadata update moves it to the new one.
            checkouts: [
              { cwd: branchCwd, replaces: canonicalActiveBranch },
              ...(movesCheckout
                ? [
                    {
                      cwd: selectionTarget.checkoutCwd,
                      replaces: projectRefName,
                    },
                  ]
                : []),
            ],
          };
          setBranchHold(hold);
        }
        setOptimisticBranch(applied ? nextBranchName : previousBranch);
        return;
      }
      pickerCheckouts.delete(checkoutKey);
      setOptimisticBranch(previousBranch);
      if (!isAtomCommandInterrupted(checkoutResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to switch ref.`,
            description: toBranchActionErrorMessage(
              squashAtomCommandFailure(checkoutResult),
              messages,
            ),
          }),
        );
      }
    });
  };

  const createRef = (rawName: string) => {
    if (!canChangeThreadBranch) return;
    const name = sanitizeNewRefName(rawName);
    if (!branchCwd || !name || isBranchActionPending) return;
    const isCurrentPick = beginBranchPick();

    handleOpenChange(false);
    onComposerFocusRequest?.();

    runBranchAction(async () => {
      const previousBranch = resolvedActiveBranch;
      setOptimisticBranch(name);
      const checkoutKey = pickerCheckoutKey(environmentId, branchCwd);
      pickerCheckouts.set(checkoutKey, null);
      const createBranchResult = await createRefMutation({
        environmentId,
        input: {
          cwd: branchCwd,
          refName: name,
          switchRef: true,
        },
      });
      if (createBranchResult._tag === "Success") {
        const nextBranchName = createBranchResult.value.refName;
        pickerCheckouts.set(checkoutKey, nextBranchName);
        const applied =
          (hasServerThread || isCurrentPick()) &&
          setThreadBranch(nextBranchName, activeWorktreePath);
        if (applied) {
          setBranchHold({
            branch: nextBranchName,
            environmentId,
            checkouts: [{ cwd: branchCwd, replaces: canonicalActiveBranch }],
          });
        }
        setOptimisticBranch(applied ? nextBranchName : previousBranch);
        return;
      }
      pickerCheckouts.delete(checkoutKey);
      setOptimisticBranch(previousBranch);
      if (!isAtomCommandInterrupted(createBranchResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to create and switch ref.`,
            description: toBranchActionErrorMessage(
              squashAtomCommandFailure(createBranchResult),
              messages,
            ),
          }),
        );
      }
    });
  };

  const projectCloneDone = useProjectClone(activeProjectRef)?.phase === "done";
  const refreshStaleRefs = useEffectEvent(() => {
    if (branchCwd === null || !shouldLoadBranches) return;
    void refreshLocalStatusForPicker({
      environmentId,
      input: { cwd: branchCwd },
    });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- refs listed while the project was cloning are empty; reload them past the server's snapshot when the clone finishes
  useEffect(() => {
    if (projectCloneDone) refreshStaleRefs();
  }, [projectCloneDone]);
  // A checkout made outside Supaterm, such as a clone finishing, leaves refs listed before it.
  const statusBranch = branchStatusQuery.data?.refName ?? null;
  const refreshRefsMissingStatusBranch = useEffectEvent((branch: string | null) => {
    if (branch === null || branchCwd === null) return;
    // Kept until the checkout reports another branch, so every selector on it skips the refresh.
    const checkoutKey = pickerCheckoutKey(environmentId, branchCwd);
    if (pickerCheckouts.has(checkoutKey)) {
      const pickerBranch = pickerCheckouts.get(checkoutKey);
      if (pickerBranch === null || pickerBranch === branch) return;
      pickerCheckouts.delete(checkoutKey);
    }
    if (!shouldLoadBranches || isInitialBranchesLoadPending) return;
    if (branchByName.get(branch)?.current !== true) refreshStaleRefs();
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reloads refs from the server once per branch live status reports that they do not list as checked out
  useEffect(() => {
    refreshRefsMissingStatusBranch(statusBranch);
  }, [statusBranch]);

  const handleOpenChange = (open: boolean) => {
    setIsBranchMenuOpen(open);
    if (open && !isBranchMenuOpen && branchCwd !== null) {
      void refreshLocalStatusForPicker({
        environmentId,
        input: { cwd: branchCwd },
      });
    }
    if (!open) {
      setBranchQuery("");
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        if (isInitialBranchesLoadPending || isBranchActionPending || isBranchMenuOpen) return;
        closeOpenPopups();
        handleOpenChange(true);
      },
    }),
    [handleOpenChange, isBranchActionPending, isBranchMenuOpen, isInitialBranchesLoadPending],
  );

  const triggerLabel = resolveBranchTriggerLabel(
    {
      activeWorktreePath,
      effectiveEnvMode,
      resolvedActiveBranch,
      resolvedActiveBranchIsRemote,
      startFromOrigin,
    },
    messages,
  );

  const branchPrBranch = resolveBranchToolbarPrBranch({
    activeThreadBranch,
    resolvedActiveBranch,
  });
  const detectedBranchPr = resolveDisplayedThreadPr({
    threadBranch: branchPrBranch,
    gitStatus: branchStatusQuery.data,
    pullRequests: serverThread?.pullRequests,
  });
  const branchPr = useBranchPullRequestLinkedElsewhere(
    environmentId,
    serverThread ??
      (draftThread
        ? { projectId: draftThread.projectId, worktreePath: activeWorktreePath, pullRequests: [] }
        : null),
    detectedBranchPr,
  )
    ? null
    : detectedBranchPr;
  const {
    badge: prBadge,
    number: prNumber,
    url: prUrl,
    status: prStatus,
  } = useThreadDisplayedPullRequest(
    environmentId,
    serverThread,
    branchPr,
    branchStatusQuery.data?.sourceControlProvider,
  );
  const openPrLink = useOpenPrLink(threadRef);
  const linkedIssues = serverThread?.issues ?? [];

  function selectPickerItem(itemValue: string) {
    if (itemValue === checkoutPullRequestItemValue && prReference && onCheckoutPullRequestRequest) {
      beginBranchPick();
      handleOpenChange(false);
      onComposerFocusRequest?.();
      onCheckoutPullRequestRequest(
        prReference,
        branchStatusQuery.data?.sourceControlProvider?.kind,
      );
    } else if (itemValue === foreignPullRequestItemValue) {
      handleOpenChange(false);
      if (pullRequestProject) void startHandoff("checkout", null);
      else openCommandPalette({ open: "add-project", draftId: draftId ?? null });
    } else if (itemValue === createBranchItemValue) {
      createRef(trimmedBranchQuery);
    } else {
      const refName = branchByName.get(itemValue);
      if (refName) void selectBranch(refName);
    }
  }

  function isRefSelectable(itemValue: string) {
    const refName = branchByName.get(itemValue);
    return (
      refName !== undefined &&
      canUpdateThreadBranch &&
      !isWorktreeChangeBlockedForRef(refName) &&
      (canWriteSourceControl ||
        isSelectingWorktreeBase ||
        Boolean(
          activeProjectCwd &&
          resolveBranchSelectionTarget({
            activeProjectCwd,
            activeProjectCheckoutRoot,
            activeWorktreePath,
            refName,
          }).reuseExistingWorktree,
        ))
    );
  }

  function renderForeignPullRequestItem(
    itemValue: string,
    index: number,
    { definition, link }: NonNullable<typeof outsidePullRequest>,
  ) {
    const term = changeRequestTermKind(definition.changeRequest);
    return (
      <ComboboxItem
        hideIndicator
        key={itemValue}
        index={index}
        value={itemValue}
        onClick={() => selectPickerItem(itemValue)}
      >
        <PickerRowContent
          className="my-1"
          icon={
            pullRequestProject ? (
              <ProjectFavicon project={pullRequestProject} className="size-3.5" />
            ) : (
              <FolderPlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )
          }
          title={
            <span className="max-w-full truncate font-medium">
              {pullRequestProject
                ? gt`Check out in ${{ project: pullRequestProject.title }}`
                : gt`Add project`}
            </span>
          }
          description={
            <span className="text-muted-foreground text-xs wrap-anywhere">
              {gt`This ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} is from ${{ repository: link.repository }}`}
            </span>
          }
        />
      </ComboboxItem>
    );
  }

  function renderPickerItem(itemValue: string, index: number, jumpLabel: string | null) {
    if (checkoutPullRequestItemValue && itemValue === checkoutPullRequestItemValue) {
      return (
        <ComboboxItem
          hideIndicator
          key={itemValue}
          index={index}
          value={itemValue}
          onClick={() => selectPickerItem(itemValue)}
        >
          <PickerRowContent
            className="my-1"
            icon={<SourceControlIcon className="size-3.5 shrink-0 text-muted-foreground" />}
            title={
              <span className="max-w-full truncate font-medium">
                {gt`Checkout ${select({ term: changeRequestTermKind(sourceControlPresentation.terminology) }, { mr: "merge request", cr: "change request", other: "pull request" })}`}
              </span>
            }
            description={
              prReference ? (
                <span className="flex max-w-full text-muted-foreground text-xs">
                  <MiddleTruncate value={prReference} />
                </span>
              ) : undefined
            }
          />
        </ComboboxItem>
      );
    }
    if (outsidePullRequest !== null && itemValue === foreignPullRequestItemValue) {
      return renderForeignPullRequestItem(itemValue, index, outsidePullRequest);
    }
    if (createBranchItemValue && itemValue === createBranchItemValue) {
      return (
        <ComboboxItem
          hideIndicator
          key={itemValue}
          index={index}
          value={itemValue}
          onClick={() => selectPickerItem(itemValue)}
        >
          <span className="truncate">
            <T>
              Create new ref &quot;<Var>{newRefName}</Var>&quot;
            </T>
          </span>
        </ComboboxItem>
      );
    }

    const refName = branchByName.get(itemValue);
    if (!refName) return null;

    return (
      <BranchPickerRefItem
        branch={refName}
        projectCwd={activeProjectCwd}
        index={index}
        value={itemValue}
        disabled={!isRefSelectable(itemValue)}
        jumpLabel={jumpLabel}
        onClick={() => selectPickerItem(itemValue)}
        onContextMenu={(event) => handleBranchContextMenu(event, itemValue)}
      />
    );
  }

  return (
    <BranchPicker
      items={branchPickerItems}
      filteredItems={filteredBranchPickerItems}
      open={isBranchMenuOpen}
      onOpenChange={handleOpenChange}
      onSelectItem={selectPickerItem}
      value={resolvedActiveBranch}
      query={branchQuery}
      onQueryChange={setBranchQuery}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      onLoadNext={branchRefState.loadNext}
      statusText={branchStatusText}
      isLoadingRefs={branchRefState.isLoadingFirstPage || isCheckingPullRequest}
      notice={
        refs.some((refName) => isWorktreeChangeBlockedForRef(refName))
          ? messages(WORKTREE_CHANGE_BLOCKED_MESSAGE)
          : null
      }
      renderItem={renderPickerItem}
      isItemShortcutEnabled={isRefSelectable}
      getItemType={(item) =>
        item === pullRequestItemValue
          ? "checkout-pull-request"
          : item === createBranchItemValue
            ? "create-branch"
            : "branch"
      }
      originControl={
        isSelectingWorktreeBase && !isPullRequestForeign
          ? { checked: startFromOrigin, onCheckedChange: onStartFromOriginChange }
          : undefined
      }
      popupProps={{
        align: "start",
        side: displayMode === "panel" ? "bottom" : "top",
        className: cn("flex flex-col", displayMode === "panel" ? "w-(--anchor-width)" : "w-80"),
        ...(displayMode === "toolbar" ? composerFloatingLayerProps : {}),
      }}
    >
      <div
        className={cn(
          "flex min-w-0",
          displayMode === "panel" ? "w-full flex-col items-stretch" : "items-center gap-1",
          className,
        )}
      >
        {displayMode !== "panel" ? (
          <ThreadPullRequestBadgeControl
            render={<ComposerControl size="xs" />}
            badge={prBadge}
            environmentId={environmentId}
            projectId={serverThread?.projectId ?? null}
            pullRequests={serverThread?.pullRequests ?? []}
            number={prNumber}
            url={prUrl}
            status={prStatus}
            onOpenList={() => useRightPanelStore.getState().open(threadRef, "pull-requests")}
            onOpenPullRequest={(event, targetUrl = prUrl) => {
              if (targetUrl) openPrLink(event, targetUrl);
            }}
          />
        ) : null}
        {displayMode !== "panel" && linkedIssues.length > 0 ? (
          <ThreadLinkedIssueBadgeControl
            render={<ComposerControl size="xs" className="min-w-0 max-w-28 shrink" />}
            environmentId={environmentId}
            threadRef={threadRef}
            issues={linkedIssues}
            onOpenList={() => useRightPanelStore.getState().open(threadRef, "pull-requests")}
          />
        ) : null}
        <span
          className="flex min-w-0"
          onMouseDownCapture={(event) => {
            if (event.button !== 0 || event.ctrlKey) {
              event.stopPropagation();
            }
          }}
          onContextMenu={(event) => handleBranchContextMenu(event, resolvedActiveBranch)}
        >
          <Tooltip disabled={displayMode === "panel"}>
            <TooltipTrigger
              render={
                <ThreadDetailsComboboxControl
                  panel={displayMode === "panel"}
                  className="min-w-0 max-w-full active:scale-100"
                  disabled={isInitialBranchesLoadPending || isBranchActionPending}
                  // NVDA browse mode re-reads a combobox when its attributes change, not when its text does.
                  aria-label={gt`Branch: ${{ branch: triggerLabel }}`}
                />
              }
            >
              <GitBranchIcon
                className={cn(
                  "size-3 shrink-0 opacity-70",
                  displayMode === "panel" && THREAD_DETAILS_PANEL_ICON_CLASS,
                )}
              />
              <ComposerContextLabel displayMode={displayMode}>
                <MiddleTruncate
                  dir="ltr"
                  value={triggerLabel}
                  showTitle={displayMode === "panel"}
                  className="w-full"
                  aria-hidden
                />
              </ComposerContextLabel>
            </TooltipTrigger>
            <TooltipPopup shortcut={branchShortcut}>
              <bdi dir="ltr">{triggerLabel}</bdi>
            </TooltipPopup>
          </Tooltip>
        </span>
        {displayMode === "panel" ? (
          <ThreadDetailsThreadPrRows
            threadRef={threadRef}
            project={activeProject}
            branchPr={branchPr}
            branchSourceControlProvider={branchStatusQuery.data?.sourceControlProvider}
            composerTarget={composerDraftTarget ?? draftId ?? threadRef}
            onActed={() => branchStatusQuery.refresh()}
          />
        ) : null}
        {displayMode === "panel" ? <ThreadDetailsThreadIssueRows threadRef={threadRef} /> : null}
      </div>
    </BranchPicker>
  );
}
