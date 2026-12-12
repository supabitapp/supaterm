import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { requestCustomSnooze } from "../components/customSnoozeDialogStore";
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
import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type ThreadId,
  type ContextMenuSource,
} from "@supaterm/contracts";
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
import { readThreadShell, useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { readLocalApi } from "../localApi";
import { markDoneAndAdvance, snoozeAndAdvance } from "../markDoneAndAdvance";
import { threadDeleteConfirmation } from "../lib/threadDeleteConfirmation";
import {
  closeThreadPopout,
  isThreadPopoutFocused,
  isThreadPoppedOut,
  openThreadPopout,
  returnThreadToMainWindow,
  threadPopoutsSupported,
} from "../threadPopoutStore";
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
import { useCopyToClipboard } from "./useCopyToClipboard";
import { useNewThreadHandler } from "./useHandleNewThread";
import { useClientSettings } from "./useSettings";
import { canTurnThreadIntoProject, useThreadActions } from "./useThreadActions";
import { msg } from "gt-react";
import { m } from "../i18n/messages";

function failureToast(title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

/**
 * The thread action menu for surfaces other than the sidebar row, using the sidebar's mutations.
 * Unlike the sidebar, marking done and snoozing never navigate away: the caller is reading the
 * thread, and ChatView's parked-thread banner already offers the way back.
 */
export function useThreadActionMenu(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly shortcutLabel?: ThreadActionMenuState["shortcutLabel"];
  readonly onStartRename: (threadRef: ScopedThreadRef) => void;
  readonly onFind?: ((threadRef: ScopedThreadRef) => void) | undefined;
}) {
  const { threadRef, onStartRename, onFind } = input;
  const router = useRouter();
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const logicalProjectKeyByPhysicalKey = buildPhysicalToLogicalProjectKeyMap({
    projects,
    settings: projectGroupingSettings,
    primaryEnvironmentId,
  });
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
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const handleNewThread = useNewThreadHandler();
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => failureToast(m(msg("Failed to copy path")), error),
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => failureToast(m(msg("Failed to copy branch")), error),
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => failureToast(m(msg("Failed to copy thread ID")), error),
  });

  const runAction = async (
    thread: EnvironmentThreadShell,
    action: ThreadActionMenuId,
    snoozePresets: ReadonlyArray<SnoozePreset>,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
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
            );
      if (!preset || snoozeAndAdvance(threadRef, preset)) return;
      const result = await snoozeThread(threadRef, preset.snoozedUntil);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast(m(msg("Failed to snooze thread")), squashAtomCommandFailure(result));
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
    const reportFailure = async (
      title: string,
      run: () => Promise<AtomCommandResult<unknown, unknown>>,
    ) => {
      const result = await run();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast(title, squashAtomCommandFailure(result));
      }
    };
    switch (action) {
      case "group":
        openThreadGroupDialog({ kind: "add", threads: [thread] });
        return;
      case "ungroup":
        void setThreadGroups(ungrouped([thread]));
        return;
      case "find":
        onFind?.(threadRef);
        return;
      case "project-settings": {
        if (!project) return;
        const projectKey =
          logicalProjectKeyByPhysicalKey.get(derivePhysicalProjectKey(project)) ??
          deriveLogicalProjectKeyFromSettings(project, projectGroupingSettings);
        void router.navigate({
          to: "/projects/$projectKey",
          params: { projectKey },
        });
        return;
      }
      case "new-thread-on-branch": {
        const result = await settlePromise(() =>
          handleNewThread(scopeProjectRef(threadRef.environmentId, thread.projectId), {
            branch: thread.branch,
            worktreePath: thread.worktreePath,
            envMode: thread.worktreePath ? "worktree" : "local",
            startFromOrigin: false,
          }),
        );
        if (result._tag === "Failure") {
          failureToast(m(msg("Could not create thread")), squashAtomCommandFailure(result));
        }
        return;
      }
      case "mark-done":
        if (markDoneAndAdvance(threadRef)) return;
        await reportFailure(m(msg("Failed to mark thread as Done")), () =>
          markThreadDone(threadRef),
        );
        return;
      case "stop-and-mark-done":
        await reportFailure(m(msg("Failed to mark thread as Done")), () =>
          markThreadDone(threadRef, { stopRunning: true }),
        );
        return;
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
        const toast = titleRegenerationToast([
          await regenerateThreadTitle({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          }),
        ]);
        if (toast) toastManager.add(toast);
        return;
      }
      case "move-workspace":
        if (isThreadPopoutFocused(threadRef)) returnThreadToMainWindow(threadRef);
        openThreadWorkspaceDialog(threadRef, "project");
        return;
      case "continue-elsewhere":
        if (isThreadPopoutFocused(threadRef)) returnThreadToMainWindow(threadRef);
        openThreadHandoffDialog(threadRef);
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
          );
        }
        return;
      }
      case "delete": {
        if (confirmThreadDelete) {
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(
              threadDeleteConfirmation({ title: thread.title, threadRefs: [threadRef] }),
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
          failureToast(m(msg("Failed to delete thread")), squashAtomCommandFailure(deleted));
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
    const snoozePresets = resolveSnoozePresets(now, timestampFormat, thread.environmentId);
    const isSnoozed = effectiveSnoozed(thread, { now: now.toISOString() });
    const groups = joinableGroups([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const poppedOut = isThreadPoppedOut(threadRef);
    return {
      items: buildThreadActionMenuItems(
        {
          canOperate: readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
          canTriage: threadTriagePermitted(thread.environmentId),
          canFind: onFind !== undefined,
          ...(shortcutLabel ? { shortcutLabel } : {}),
          canPopout: threadPopoutWindowsEnabled && threadPopoutsSupported,
          isPoppedOut: poppedOut,
          ...(groups ? { grouped: !!thread.group, groups } : {}),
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
          hasCompletedRun: canMarkLatestRunUnread(thread.latestRun),
          snoozePresets,
          canMoveWorkspace: canMoveThreadWorkspace(thread),
          canContinueElsewhere:
            threadCanStartHandoff(thread.handoff) && readCanMoveThreads(thread.environmentId),
          canTurnIntoProject: canTurnThreadIntoProject(threadRef),
        },
        m,
      ),
      run: async (action: ThreadActionMenuId) => {
        if (action !== "popout") return runAction(thread, action, snoozePresets);
        if (poppedOut) closeThreadPopout(threadRef);
        else await openThreadPopout(threadRef);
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
