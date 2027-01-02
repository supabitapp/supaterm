import { useOwnerWindow } from "~/lib/ownerWindow";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { requestCustomSnooze } from "../components/customSnoozeDialogStore";
import { openGuestShareDialog } from "../components/chat/guestShareDialogState";
import {
  joinableGroups,
  openThreadGroupDialog,
  ungrouped,
  useSetThreadGroups,
} from "../components/ThreadGroupDialog";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  canSnooze,
  effectiveSnoozed,
  type SnoozePreset,
} from "@supaterm/client-runtime/state/thread-snooze";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ContextMenuSource } from "@supaterm/contracts/ipc";
import { useRouter } from "@tanstack/react-router";

import { pickSnoozePreset, resolveSnoozePresets } from "../components/Sidebar.snooze";
import {
  buildThreadActionMenuItems,
  canMarkLatestRunUnread,
  isThreadTriageAction,
  threadActionRequiresOperate,
  type ThreadActionMenuId,
  type ThreadActionMenuState,
} from "../components/threadActionMenu.logic";
import { titleRegenerationToast } from "../components/threadTitleRegenerationToast";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { copyThreadReference } from "../lib/copyThreadReference";
import { threadChipCopyTarget } from "@supaterm/client-runtime/thread-reference";
import { threadCanStartHandoff } from "@supaterm/client-runtime/state/peerLinks";
import { canMoveThreadWorkspace, openThreadWorkspaceDialog } from "../state/threadWorkspace";
import { openThreadHandoffDialog, readCanMoveThreads } from "../state/threadHandoff";
import { threadEnvironment } from "../state/threads";
import { threadTriagePermitted, useOrchestrationCommand } from "../state/use-orchestration-command";
import { readEnvironmentScope } from "../state/session";
import { readEnvironmentCaptainsEnabled, readProjects, readThreadShell } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { readLocalApi } from "../localApi";
import { markDoneAndAdvance, snoozeAndAdvance } from "../markDoneAndAdvance";
import { threadDeleteConfirmation } from "../lib/threadDeleteConfirmation";
import { popOutThread } from "../threadPopoutActions";
import { buildThreadRouteParams } from "../threadRoutes";
import { closeThreadPopout, isThreadPoppedOut, threadPopoutsSupported } from "../threadPopoutStore";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import { buildPhysicalToLogicalProjectKeyMap } from "../sidebarProjectGrouping";
import {
  threadRuntimeBlocksDone,
  threadRuntimeCanArchive,
} from "@supaterm/client-runtime/state/models";
import { hasUnseenCompletion } from "@supaterm/client-runtime/state/thread-row-status";
import { useCopyToClipboard } from "./useCopyToClipboard";
import { type NewThreadHandler, useNewThreadHandler } from "./useHandleNewThread";
import {
  canRemoveFromCaptain,
  captainMenuState,
  captainOfMenu,
  linkedCaptainOf,
} from "@supaterm/client-runtime/state/captain";
import { captainRefOf, readCaptainsFor, useMoveToCaptain } from "./useMoveToCaptain";
import { useSetThreadCaptain } from "./useSetThreadCaptain";
import { useClientSettings } from "./useSettings";
import { canTurnThreadIntoProject, useThreadActions } from "./useThreadActions";
import { msg, type M, useMessages } from "gt-react";

function failureToast(title: string, error: unknown, m: M) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

/** The captain that runs the thread and can give it back. */
function readCaptainRunning(thread: EnvironmentThreadShell): ScopedThreadRef | null {
  const linked = linkedCaptainOf(thread);
  const { parentThreadId } = thread.lineage;
  if (linked !== null || parentThreadId == null) return linked;
  const parentRef = scopeThreadRef(thread.environmentId, parentThreadId);
  return canRemoveFromCaptain(thread.source, parentThreadId) && readThreadShell(parentRef)?.captain
    ? parentRef
    : null;
}

export async function newThreadOnBranch(
  thread: EnvironmentThreadShell,
  handleNewThread: NewThreadHandler,
  m: M,
) {
  const result = await settlePromise(() =>
    handleNewThread(scopeProjectRef(thread.environmentId, thread.projectId), {
      branch: thread.branch,
      worktreePath: thread.worktreePath,
      envMode: thread.worktreePath ? "worktree" : "local",
      startFromOrigin: false,
      environmentSelection: "manual",
    }),
  );
  if (result._tag === "Failure") {
    failureToast(m(msg("Could not create thread")), squashAtomCommandFailure(result), m);
  }
}

export function useThreadActionMenu(input: {
  readonly threadRef: ScopedThreadRef | null;
  /** Null where the caller has no project at hand; the thread's own is then looked up. */
  readonly shortcutLabel?: ThreadActionMenuState["shortcutLabel"];
  readonly onStartRename: (threadRef: ScopedThreadRef) => void;
  readonly onFind?: ((threadRef: ScopedThreadRef) => void) | undefined;
  readonly canShareWithGuest: boolean;
}) {
  const m = useMessages();
  const { threadRef, onStartRename, onFind, canShareWithGuest } = input;
  const fromPopout = useOwnerWindow() !== window;
  const router = useRouter();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const {
    markThreadDone,
    reopenThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    confirmAndUnpinThread,
    setThreadAutoMarkDone,
    archiveThread,
    deleteThread,
    markThreadUnread,
    turnThreadIntoProject,
  } = useThreadActions();
  const setThreadGroups = useSetThreadGroups();
  const setThreadCaptain = useSetThreadCaptain();
  const moveToCaptain = useMoveToCaptain();
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const handleNewThread = useNewThreadHandler();
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => failureToast(m(msg("Failed to copy path")), error, m),
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => failureToast(m(msg("Failed to copy branch")), error, m),
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => failureToast(m(msg("Failed to copy thread ID")), error, m),
  });

  const runAction = async (
    thread: EnvironmentThreadShell,
    action: ThreadActionMenuId,
    snoozePresets: ReadonlyArray<SnoozePreset>,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const projects = readProjects();
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
    );
    if (
      threadActionRequiresOperate(action) &&
      !(isThreadTriageAction(action)
        ? threadTriagePermitted(threadRef.environmentId)
        : readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope))
    ) {
      failureToast(
        m(msg("Thread action unavailable")),
        new Error(m(msg("This connection cannot change threads."))),
        m,
      );
      return;
    }
    if (action.startsWith("snooze:")) {
      const preset =
        action === "snooze:custom"
          ? await requestCustomSnooze()
          : pickSnoozePreset(
              snoozePresets,
              action.slice("snooze:".length),
              timestampFormat,
              threadRef.environmentId,
              m,
            );
      if (!preset || (!fromPopout && snoozeAndAdvance(threadRef, preset))) return;
      const result = await snoozeThread(threadRef, preset.snoozedUntil);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast(m(msg("Failed to snooze thread")), squashAtomCommandFailure(result), m);
      }
      return;
    }
    if (action.startsWith("group:")) {
      // Read again: a group can be renamed or removed while the menu is open.
      const group = joinableGroups([thread])?.find(
        (candidate) => candidate.id === action.slice("group:".length),
      );
      if (group) void setThreadGroups([{ thread, group }]);
      return;
    }
    if (action.startsWith("captain:")) {
      const captain = captainOfMenu(action, readCaptainsFor([thread]));
      if (captain) void moveToCaptain([threadRef], { to: captainRefOf(captain) });
      return;
    }
    const reportFailure = async (
      title: string,
      run: () => Promise<AtomCommandResult<unknown, unknown>>,
    ) => {
      const result = await run();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast(title, squashAtomCommandFailure(result), m);
      }
    };
    switch (action) {
      case "group":
        openThreadGroupDialog({ kind: "add", threads: [thread] });
        return;
      case "ungroup":
        void setThreadGroups(ungrouped([thread]));
        return;
      case "make-captain":
      case "end-captain":
        void setThreadCaptain(threadRef, action === "make-captain");
        return;
      case "leave-captain": {
        const captain = readCaptainRunning(thread);
        if (captain !== null) void moveToCaptain([threadRef], { from: captain });
        return;
      }
      case "find":
        onFind?.(threadRef);
        return;
      case "project-settings": {
        if (!project) return;
        const logicalProjectKeyByPhysicalKey = buildPhysicalToLogicalProjectKeyMap({
          projects,
          settings: projectGroupingSettings,
          primaryEnvironmentId,
        });
        const projectKey =
          logicalProjectKeyByPhysicalKey.get(derivePhysicalProjectKey(project)) ??
          deriveLogicalProjectKeyFromSettings(project, projectGroupingSettings);
        void router.navigate({
          to: "/projects/$projectKey",
          params: { projectKey },
        });
        return;
      }
      case "new-thread-on-branch":
        return newThreadOnBranch(thread, handleNewThread, m);
      case "mark-done":
      case "stop-and-mark-done": {
        const options = { stopRunning: action === "stop-and-mark-done" };
        if (!fromPopout && markDoneAndAdvance(threadRef, options)) return;
        await reportFailure(m(msg("Failed to mark thread as Done")), () =>
          markThreadDone(threadRef, options),
        );
        return;
      }
      case "reopen":
        await reportFailure(m(msg("Failed to reopen thread")), () => reopenThread(threadRef));
        return;
      case "unsnooze":
        await reportFailure(m(msg("Failed to wake thread")), () => unsnoozeThread(threadRef));
        return;
      case "pin":
        await reportFailure(m(msg("Failed to pin thread")), () => pinThread(threadRef));
        return;
      case "unpin": {
        await reportFailure(m(msg("Failed to unpin thread")), () =>
          confirmAndUnpinThread(threadRef),
        );
        return;
      }
      case "auto-mark-done:enabled":
      case "auto-mark-done:disabled":
        await reportFailure(m(msg("Failed to update automatic completion")), () =>
          setThreadAutoMarkDone(threadRef, action === "auto-mark-done:enabled"),
        );
        return;
      case "rename":
        onStartRename(threadRef);
        return;
      case "regenerate-title": {
        if (thread.titleRegeneration != null) return;
        const toast = titleRegenerationToast(
          [
            await regenerateThreadTitle({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId },
            }),
          ],
          m,
        );
        if (toast) toastManager.add(toast);
        return;
      }
      case "move-workspace":
        openThreadWorkspaceDialog(threadRef, "project");
        return;
      case "continue-elsewhere":
        openThreadHandoffDialog(threadRef);
        return;
      case "share-guest":
        openGuestShareDialog(threadRef);
        return;
      case "mark-unread":
        markThreadUnread(threadRef);
        return;
      case "turn-into-project": {
        const result = await turnThreadIntoProject(threadRef);
        if (result._tag === "Success") {
          toastManager.add({
            type: "success",
            title: m(msg("Project created")),
            description: thread.title,
          });
        } else if (!isAtomCommandInterrupted(result)) {
          failureToast(
            m(msg("Could not turn thread into a project")),
            squashAtomCommandFailure(result),
            m,
          );
        }
        return;
      }
      case "copy-path": {
        const workspacePath = thread.worktreePath ?? project?.workspaceRoot;
        if (!workspacePath) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: m(msg("Path unavailable")),
              description: m(msg("This thread does not have a workspace path to copy.")),
            }),
          );
          return;
        }
        copyPathToClipboard(workspacePath, { path: workspacePath });
        return;
      }
      case "copy-branch":
        if (thread.branch) {
          copyBranchToClipboard(thread.branch, { branch: thread.branch });
        }
        return;
      case "copy-thread":
        void copyThreadReference(threadChipCopyTarget(threadRef, thread.title, m));
        return;
      case "copy-thread-id":
        copyThreadIdToClipboard(thread.id, { threadId: thread.id });
        return;
      case "archive": {
        if (confirmThreadArchive) {
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(m(msg`Archive thread "${{ title: thread.title }}"?`)),
          );
          if (confirmed._tag === "Failure" || !confirmed.value) return;
        }
        let didArchive = false;
        const result = await archiveThread(threadRef, {
          onArchived: () => {
            didArchive = true;
          },
        });
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          failureToast(
            didArchive
              ? m(msg("Thread archived, but navigation failed"))
              : m(msg("Failed to archive thread")),
            squashAtomCommandFailure(result),
            m,
          );
        }
        return;
      }
      case "delete": {
        if (confirmThreadDelete) {
          const confirmed = await settlePromise(async () =>
            api.dialogs.confirm(
              await threadDeleteConfirmation({ title: thread.title, threadRefs: [threadRef] }, m),
              { variant: "destructive" },
            ),
          );
          if (confirmed._tag === "Failure" || !confirmed.value) return;
        }
        const deleted = await deleteThread(threadRef);
        if (
          deleted._tag === "Failure" &&
          !isAtomCommandInterrupted(deleted) &&
          // A failure with the thread already gone is worktree cleanup
          // failing after a successful delete — deleteThread has toasted
          // that itself, and "Failed to delete thread" would be a lie.
          readThreadShell(threadRef) !== null
        ) {
          failureToast(m(msg("Failed to delete thread")), squashAtomCommandFailure(deleted), m);
        }
        return;
      }
      default:
        return;
    }
  };

  const threadActions = (
    thread: EnvironmentThreadShell,
    shortcutLabel?: ThreadActionMenuState["shortcutLabel"],
  ) => {
    const now = new Date();
    const snoozePresets = resolveSnoozePresets(now, timestampFormat, thread.environmentId, m);
    const isSnoozed = effectiveSnoozed(thread, { now: now.toISOString() });
    const groups = joinableGroups([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const poppedOut = isThreadPoppedOut(threadRef);
    const canOperate = readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
    const canToggleUnread = canOperate && !hasUnseenCompletion(thread);
    return {
      canToggleUnread,
      items: buildThreadActionMenuItems(
        {
          canOperate,
          canTriage: threadTriagePermitted(thread.environmentId),
          canFind: onFind !== undefined,
          ...(shortcutLabel ? { shortcutLabel } : {}),
          canPopout: threadPopoutsSupported && (threadPopoutWindowsEnabled || poppedOut),
          isPoppedOut: poppedOut,
          ...(groups ? { grouped: !!thread.group, groups } : {}),
          captain: captainMenuState(thread, readEnvironmentCaptainsEnabled(thread.environmentId)),
          captains: readCaptainsFor([thread]),
          canLeaveCaptain: readCaptainRunning(thread) !== null,
          branch: thread.branch ?? null,
          projectFilter: null,
          isPinned: thread.pinnedAt != null,
          isDone: !isSnoozed && thread.doneOverride === "done",
          autoMarkDoneEnabled: thread.autoMarkDoneDisabledAt == null,
          isSnoozed,
          canSnoozeNow: canSnooze(thread, { now: now.toISOString() }),
          isRegeneratingTitle: thread.titleRegeneration != null,
          isRunning: !threadRuntimeCanArchive(thread.runtime),
          runBlocksDone: threadRuntimeBlocksDone(thread.runtime),
          hasCompletedRun: canMarkLatestRunUnread(thread.latestRun, thread.source),
          canToggleUnread,
          snoozePresets,
          canShareWithGuest,
          canMoveWorkspace: canMoveThreadWorkspace(thread),
          canContinueElsewhere:
            threadCanStartHandoff(thread.handoff) && readCanMoveThreads(thread.environmentId),
          canTurnIntoProject: canTurnThreadIntoProject(threadRef),
        },
        m,
      ),
      run: async (action: ThreadActionMenuId) => {
        if (action !== "popout") return runAction(thread, action, snoozePresets);
        if (!poppedOut) return popOutThread(threadRef, m);
        closeThreadPopout(threadRef);
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        });
      },
    };
  };

  const openMenu = (position: { x: number; y: number }, source?: ContextMenuSource) => {
    if (threadRef === null) return;
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const thread = readThreadShell(threadRef);
      if (!thread) {
        failureToast(
          m(msg("Thread actions unavailable")),
          new Error(m(msg("This thread has not loaded yet."))),
          m,
        );
        return;
      }
      const actions = threadActions(thread, input.shortcutLabel);
      const clicked = await settlePromise(() =>
        api.contextMenu.show(actions.items, position, source),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      await actions.run(clicked.value);
    })();
  };

  const closeMenu = () => {
    void readLocalApi()?.contextMenu.close();
  };

  return { openMenu, closeMenu, threadActions };
}
