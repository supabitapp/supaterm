import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import type { ThreadMoveDestination } from "../threads/threadOrder";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import * as ThreadUndo from "@supaterm/client-runtime/state/thread-undo";
import { showThreadUndoNotice } from "./thread-undo-notice";
import { canSnooze, effectiveSnoozed } from "@supaterm/client-runtime/state/thread-snooze";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts";
import * as Cause from "effect/Cause";
import * as Haptics from "expo-haptics";
import { useRef } from "react";

import { withThreadDismissal } from "./thread-dismissal";
import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { refreshArchivedThreadsForEnvironment } from "../archive/useArchivedThreadSnapshots";
import { pinOrderKeyBetween } from "@supaterm/client-runtime/state/thread-sort";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { readEnvironmentScope, readEnvironmentScopeDenied } from "../../state/session";
import { clearComposerDraft } from "../../state/use-composer-drafts";
import {
  environmentThreadShells,
  steadyNavigationThreadShellsAtom,
  steadyShellsHoldingAtom,
  threadEnvironment,
} from "../../state/threads";
import { queuedThreadKeysAtom } from "../../state/use-thread-outbox";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  beginPendingThreadOrder,
  getPendingThreadOrder,
  threadDropBusyAtom,
} from "../../state/thread-order";
import {
  createPendingThreadOrder,
  createThreadMovePlanner,
  threadDropLifecycle,
} from "../threads/threadOrder";
import { getThreadListV2OrderedSection } from "../threads/threadListV2";
import { threadCanArchive } from "./threadArchive";
import { resolveThreadTitleRename } from "../threads/thread-title-rename";
import { msg, plural, part } from "gt-react-native";
import { m } from "../../i18n/messages";
import { useStableCallback } from "../../lib/useStableCallback";

function environmentConfigLoaded(environmentId: EnvironmentThreadShell["environmentId"]) {
  return appAtomRegistry.get(environmentServerConfigsAtom).has(environmentId);
}

function environmentSupportsAutoMarkDoneOptOut(
  environmentId: EnvironmentThreadShell["environmentId"],
) {
  return appAtomRegistry.get(environmentServerConfigsAtom).has(environmentId);
}

type ThreadListAction = "archive" | "unarchive" | "delete" | "mark-done" | "reopen";

const ACTION_FAILURES: Record<ThreadListAction, string> = {
  archive: msg("The thread could not be archived."),
  unarchive: msg("The thread could not be unarchived."),
  delete: msg("The thread could not be deleted."),
  "mark-done": msg("The thread could not be marked as Done."),
  reopen: msg("The thread could not be reopened."),
};

function actionFailureMessage(action: ThreadListAction, cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return m(ACTION_FAILURES[action]);
}

function selectionHaptic(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

function actionFailureTitle(action: ThreadListAction): string {
  if (action === "archive") return m(msg("Could not archive thread"));
  if (action === "unarchive") return m(msg("Could not unarchive thread"));
  if (action === "mark-done") return m(msg("Could not mark thread as Done"));
  if (action === "reopen") return m(msg("Could not reopen thread"));
  return m(msg("Could not delete thread"));
}

/**
 * Mark done, snooze and their undo queue while the environment is offline, so `triage` allows them
 * until the host has answered without the scope.
 */
function checkThreadOperationPermission(
  thread: EnvironmentThreadShell,
  title: string,
  triage = false,
): boolean {
  if (
    triage
      ? !readEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope)
      : readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
  ) {
    return true;
  }
  Dialog.alert(title, m(msg("This connection cannot change threads.")));
  return false;
}

/**
 * The live row of a thread that a list passes to an action. A list holds its rows while an
 * environment synchronizes (`steadyNavigationThreadShellsAtom`), so its row can be older than
 * the client's data: an undo plan or a guard read from it would use replaced state.
 */
function liveThread(thread: EnvironmentThreadShell): EnvironmentThreadShell {
  return (
    appAtomRegistry
      .get(environmentThreadShells.threadShellsAtom)
      .find((row) => row.id === thread.id && row.environmentId === thread.environmentId) ?? thread
  );
}

function useThreadActionExecutor(
  onCompleted?: (action: ThreadListAction, thread: EnvironmentThreadShell) => void,
) {
  const archiveMutation = useAtomCommand(threadEnvironment.archive, { reportFailure: false });
  const unarchiveMutation = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const deleteMutation = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const markDoneMutation = useAtomCommand(threadEnvironment.markDone, { reportFailure: false });
  const reopenMutation = useAtomCommand(threadEnvironment.reopen, { reportFailure: false });
  const latestPendingActions = useRef(new Map<string, { readonly action: ThreadListAction }>());

  const executeAction = async (
    action: ThreadListAction,
    thread: EnvironmentThreadShell,
    onStarted?: () => void,
    restoreReopenedAt?: string | null,
    onSucceeded?: (value: unknown) => void,
  ) => {
    const triage = action === "mark-done" || action === "reopen";
    if (!checkThreadOperationPermission(thread, actionFailureTitle(action), triage)) return false;
    const key = scopedThreadKey(thread.environmentId, thread.id);
    // Drop only a repeat of the latest pending action; Mark done → Reopen → Mark done must all send.
    if (latestPendingActions.current.get(key)?.action === action) {
      return false;
    }

    const pending = { action };
    latestPendingActions.current.set(key, pending);
    selectionHaptic();
    const run = async () => {
      if (
        (action === "mark-done" || action === "reopen") &&
        !environmentConfigLoaded(thread.environmentId)
      ) {
        Dialog.alert(
          actionFailureTitle(action),
          m(msg("This environment is still connecting. Try again once it is connected.")),
        );
        return false;
      }
      if (action === "archive" && !threadCanArchive(thread.runtime)) {
        Dialog.alert(
          actionFailureTitle(action),
          m(msg("This thread is working. Interrupt it first, then try again.")),
        );
        return false;
      }
      if (action === "reopen") ThreadUndo.invalidate("mark-done", key);
      onStarted?.();
      const result = await withThreadDismissal(
        key,
        async () =>
          action === "reopen"
            ? // reason "user" pins the thread active: auto-mark-done stays
              // suppressed until real activity clears the pin server-side.
              await reopenMutation({
                environmentId: thread.environmentId,
                input: {
                  threadId: thread.id,
                  reason: "user",
                  ...(restoreReopenedAt === undefined ? {} : { restoreReopenedAt }),
                },
              })
            : await (
                action === "mark-done"
                  ? markDoneMutation
                  : action === "archive"
                    ? archiveMutation
                    : action === "unarchive"
                      ? unarchiveMutation
                      : deleteMutation
              )({
                environmentId: thread.environmentId,
                input: { threadId: thread.id },
              }),
        (result) => result._tag === "Success",
      );
      if (result._tag === "Failure") {
        Dialog.alert(actionFailureTitle(action), actionFailureMessage(action, result.cause));
        return false;
      }
      onSucceeded?.(result.value);
      if (action === "archive" || action === "delete") {
        for (const kind of ["mark-done", "snooze", "pin"]) ThreadUndo.invalidate(kind, key);
      }
      // Done threads stay in the live shell stream; only the archive
      // lifecycle still feeds the archived-snapshot surface.
      if (action === "archive" || action === "unarchive" || action === "delete") {
        refreshArchivedThreadsForEnvironment(thread.environmentId);
      }
      if (action === "delete") clearComposerDraft(key);
      onCompleted?.(action, thread);
      return true;
    };
    return run().finally(() => {
      if (latestPendingActions.current.get(key) === pending)
        latestPendingActions.current.delete(key);
    });
  };

  return executeAction;
}

function createDeleteThreadConfirmation(
  executeAction: (action: ThreadListAction, thread: EnvironmentThreadShell) => Promise<boolean>,
) {
  return (thread: EnvironmentThreadShell) => {
    if (!checkThreadOperationPermission(thread, actionFailureTitle("delete"))) return;
    const title = m(msg("Delete thread?"));
    // Deleting a thread deletes its side chats with it.
    const sideChats = appAtomRegistry.get(
      environmentThreadShells.sideChatsAtom(scopeThreadRef(thread.environmentId, thread.id)),
    ).length;
    const message =
      sideChats === 0
        ? m(
            msg`“${{ title: thread.title }}” will be permanently deleted, including terminal history.`,
          )
        : m(
            msg`${plural({ count: sideChats }, { one: part`“${{ title: thread.title }}” and ${{ count: sideChats }} side chat will be permanently deleted, including terminal history.`, other: part`“${{ title: thread.title }}” and ${{ count: sideChats }} side chats will be permanently deleted, including terminal history.` })}`,
          );
    Dialog.confirm({
      title,
      message,
      confirmText: m(msg({ context: "verb, confirms deleting a thread" })`Delete`),
      destructive: true,
      onConfirm: () => {
        void executeAction("delete", thread);
      },
    });
  };
}

export function useThreadListActions(): {
  readonly archiveThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly confirmDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly markThreadDone: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly snoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => Promise<boolean>;
  readonly unsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly reopenThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly pinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly unpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  /** Sets per-thread automatic completion on or off. */
  readonly setThreadAutoMarkDone: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly moveThread: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => Promise<boolean>;
  readonly renameThread: (thread: EnvironmentThreadShell) => void;
  readonly regenerateThreadTitle: (thread: EnvironmentThreadShell) => Promise<boolean>;
} {
  const executeAction = useThreadActionExecutor();
  const snoozeMutation = useAtomCommand(threadEnvironment.snooze, { reportFailure: false });
  const unsnoozeMutation = useAtomCommand(threadEnvironment.unsnooze, { reportFailure: false });
  const pinMutation = useAtomCommand(threadEnvironment.pin, { reportFailure: false });
  const unpinMutation = useAtomCommand(threadEnvironment.unpin, { reportFailure: false });
  const reorderActiveMutation = useAtomCommand(threadEnvironment.reorderActive, {
    reportFailure: false,
  });
  const setAutoMarkDoneMutation = useAtomCommand(threadEnvironment.setAutoMarkDone, {
    reportFailure: false,
  });
  const updateThreadMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateTitle = useAtomCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const snoozeInFlightThreadKeys = useRef(new Set<string>());
  const titleRegenerationInFlightThreadKeys = useRef(new Set<string>());

  const archiveThread = (thread: EnvironmentThreadShell) => executeAction("archive", thread);
  const offerUndo = (
    thread: EnvironmentThreadShell,
    action: "Done" | "Snoozed" | "Unpinned",
    claim: ReturnType<typeof ThreadUndo.begin>,
    plan: ThreadUndo.ThreadUndoPlan,
  ) =>
    showThreadUndoNotice({
      action,
      claim,
      undo: async () => {
        try {
          let cancelledOnDevice = false;
          await ThreadUndo.executeThreadUndo(
            plan,
            async (step) => {
              if (
                cancelledOnDevice &&
                !ThreadUndo.restoresAfterDeviceCancel(
                  step,
                  appAtomRegistry
                    .get(environmentThreadShells.threadShellsAtom)
                    .find(
                      (shell) =>
                        shell.environmentId === thread.environmentId && shell.id === thread.id,
                    ),
                )
              ) {
                return true;
              }
              switch (step.action) {
                case "reopen":
                  return reopenThread(thread, step.restoreReopenedAt, (value) => {
                    cancelledOnDevice = ThreadUndo.cancelledOnDevice(value);
                  });
                case "unsnooze":
                  return unsnoozeThread(thread);
                case "pin":
                  return pinThread(thread, step.orderKey);
                case "reorderActive": {
                  const result = await reorderActiveMutation({
                    environmentId: thread.environmentId,
                    input: { threadId: thread.id, orderKey: step.orderKey },
                  });
                  if (result._tag === "Failure") throw Cause.squash(result.cause);
                  return true;
                }
                case "snooze": {
                  const failureTitle =
                    action === "Unpinned"
                      ? m(msg("Could not undo unpin"))
                      : m(msg("Could not undo marking as Done"));
                  if (!checkThreadOperationPermission(thread, failureTitle, true)) return false;
                  const result = await snoozeMutation({
                    environmentId: thread.environmentId,
                    input: { threadId: thread.id, snoozedUntil: step.snoozedUntil },
                  });
                  if (result._tag === "Failure") {
                    const error = Cause.squash(result.cause);
                    Dialog.alert(
                      m(msg("Could not restore snooze")),
                      error instanceof Error
                        ? (errorDisplayMessage(error, m) ?? error.message)
                        : m(msg("The thread could not be snoozed.")),
                    );
                    return false;
                  }
                  return true;
                }
              }
            },
            (result) => result,
          );
        } catch (error) {
          Dialog.alert(
            m(msg("Could not undo thread action")),
            error instanceof Error
              ? (errorDisplayMessage(error, m) ?? error.message)
              : m(msg("Try again.")),
          );
        }
      },
    });
  // A snooze that already lapsed, or that a raised hand ended, has nothing to restore.
  const undoSnapshot = (thread: EnvironmentThreadShell) => ({
    ...thread,
    snoozedUntil: effectiveSnoozed(thread, { now: new Date().toISOString() })
      ? thread.snoozedUntil
      : null,
  });
  const markThreadDone = async (thread: EnvironmentThreadShell) => {
    const key = scopedThreadKey(thread.environmentId, thread.id);
    const plan = ThreadUndo.planThreadUndo("mark-done", undoSnapshot(thread));
    let claim: ReturnType<typeof ThreadUndo.begin> | undefined;
    const succeeded = await executeAction("mark-done", thread, () => {
      ThreadUndo.invalidate("pin", key);
      ThreadUndo.invalidate("snooze", key);
      claim = ThreadUndo.begin("mark-done", key);
    });
    if (claim) {
      if (succeeded) offerUndo(thread, "Done", claim, plan);
      else claim.finish();
    }
    return succeeded;
  };
  const snoozeThread = async (thread: EnvironmentThreadShell, snoozedUntil: string) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not snooze thread")), true)) {
      return false;
    }
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (snoozeInFlightThreadKeys.current.has(key)) {
      return false;
    }
    snoozeInFlightThreadKeys.current.add(key);
    const run = async () => {
      if (!environmentConfigLoaded(thread.environmentId)) {
        Dialog.alert(
          m(msg("Could not snooze thread")),
          m(
            msg(
              "This environment's server does not support snoozing yet. Update the server to use Snooze.",
            ),
          ),
        );
        return false;
      }
      if (!canSnooze(thread, { now: new Date().toISOString() })) {
        Dialog.alert(
          m(msg("Could not snooze thread")),
          thread.hasPendingApprovals || thread.pendingSubagentRequest != null
            ? m(
                msg(
                  "This thread is waiting on you. Respond to the pending request before snoozing it.",
                ),
              )
            : m(msg("This thread is still starting a turn. Try again once it's running.")),
        );
        return false;
      }

      selectionHaptic();
      const claim = ThreadUndo.begin("snooze", key);
      const result = await withThreadDismissal(
        key,
        () =>
          snoozeMutation({
            environmentId: thread.environmentId,
            input: {
              threadId: thread.id,
              snoozedUntil,
            },
          }),
        (result) => result._tag === "Success",
      );
      if (result._tag === "Failure") {
        claim.finish();
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not snooze thread")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread could not be snoozed.")),
        );
        return false;
      }
      offerUndo(thread, "Snoozed", claim, ThreadUndo.planThreadUndo("snooze"));
      return true;
    };
    return run().finally(() => {
      snoozeInFlightThreadKeys.current.delete(key);
    });
  };
  const unsnoozeThread = async (thread: EnvironmentThreadShell) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not wake thread")), true)) {
      return false;
    }
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (snoozeInFlightThreadKeys.current.has(key)) {
      return false;
    }
    snoozeInFlightThreadKeys.current.add(key);
    const run = async () => {
      if (!environmentConfigLoaded(thread.environmentId)) {
        Dialog.alert(
          m(msg("Could not wake thread")),
          m(
            msg(
              "This environment's server does not support snoozing yet. Update the server to wake this thread.",
            ),
          ),
        );
        return false;
      }

      selectionHaptic();
      ThreadUndo.invalidate("snooze", key);
      const result = await withThreadDismissal(
        key,
        () =>
          unsnoozeMutation({
            environmentId: thread.environmentId,
            input: { threadId: thread.id, reason: "user" },
          }),
        (result) => result._tag === "Success",
      );
      if (result._tag === "Failure") {
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not wake thread")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread could not be woken.")),
        );
        return false;
      }
      return true;
    };
    return run().finally(() => {
      snoozeInFlightThreadKeys.current.delete(key);
    });
  };
  const reopenThread = async (
    thread: EnvironmentThreadShell,
    restoreReopenedAt?: string | null,
    onSucceeded?: (value: unknown) => void,
  ) => (await executeAction("reopen", thread, undefined, restoreReopenedAt, onSucceeded)) === true;
  const pinThread = async (thread: EnvironmentThreadShell, restoreOrderKey?: string | null) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not pin thread")))) return false;
    if (!environmentConfigLoaded(thread.environmentId)) {
      Dialog.alert(
        m(msg("Could not pin thread")),
        m(
          msg(
            "This environment's server does not support pinning yet. Update the server to use Pin.",
          ),
        ),
      );
      return false;
    }
    selectionHaptic();
    // Same placement as web: a fresh pin takes the top of the arranged run.
    const shells = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
    let firstKey: string | null = null;
    for (const shell of shells) {
      if (shell.pinnedAt == null || shell.pinOrderKey == null) continue;
      if (firstKey === null || shell.pinOrderKey < firstKey) firstKey = shell.pinOrderKey;
    }
    const orderKey =
      restoreOrderKey === undefined
        ? (pinOrderKeyBetween(null, firstKey) ?? undefined)
        : (restoreOrderKey ?? undefined);
    ThreadUndo.invalidate("pin", scopedThreadKey(thread.environmentId, thread.id));
    // Pinning clears snooze, so older Done or Snoozed undos would fight this pin.
    ThreadUndo.invalidate("mark-done", scopedThreadKey(thread.environmentId, thread.id));
    ThreadUndo.invalidate("snooze", scopedThreadKey(thread.environmentId, thread.id));
    const result = await withThreadDismissal(
      scopedThreadKey(thread.environmentId, thread.id),
      () =>
        pinMutation({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, ...(orderKey !== undefined ? { orderKey } : {}) },
        }),
      (result) => result._tag === "Success",
    );
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      Dialog.alert(
        m(msg("Could not pin thread")),
        error instanceof Error && errorDisplayMessage(error, m) !== null
          ? (errorDisplayMessage(error, m) ?? error.message)
          : m(msg("The thread could not be pinned.")),
      );
      return false;
    }
    return true;
  };
  const unpinThread = async (thread: EnvironmentThreadShell) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not unpin thread")))) return false;
    if (!environmentConfigLoaded(thread.environmentId)) {
      Dialog.alert(
        m(msg("Could not unpin thread")),
        m(
          msg(
            "This environment's server does not support pinning yet. Update the server to use Pin.",
          ),
        ),
      );
      return false;
    }
    selectionHaptic();
    const plan = ThreadUndo.planThreadUndo("unpin", undoSnapshot(thread));
    const claim = ThreadUndo.begin("pin", scopedThreadKey(thread.environmentId, thread.id));
    const result = await withThreadDismissal(
      scopedThreadKey(thread.environmentId, thread.id),
      () =>
        unpinMutation({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        }),
      (result) => result._tag === "Success",
    );
    if (result._tag === "Failure") {
      claim.finish();
      const error = Cause.squash(result.cause);
      Dialog.alert(
        m(msg("Could not unpin thread")),
        error instanceof Error && errorDisplayMessage(error, m) !== null
          ? (errorDisplayMessage(error, m) ?? error.message)
          : m(msg("The thread could not be unpinned.")),
      );
      return false;
    }
    offerUndo(thread, "Unpinned", claim, plan);
    return true;
  };
  const setThreadAutoMarkDone = async (thread: EnvironmentThreadShell, enabled: boolean) => {
    if (!environmentSupportsAutoMarkDoneOptOut(thread.environmentId)) {
      Dialog.alert(
        m(msg("Could not update automatic completion")),
        m(
          msg(
            "This environment's server does not support turning automatic completion off per thread yet. Update the server to use it.",
          ),
        ),
      );
      return false;
    }
    selectionHaptic();
    const result = await setAutoMarkDoneMutation({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, enabled },
    });
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      Dialog.alert(
        m(msg("Could not update automatic completion")),
        error instanceof Error && errorDisplayMessage(error, m) !== null
          ? (errorDisplayMessage(error, m) ?? error.message)
          : m(msg("The automatic completion setting could not be changed.")),
      );
      return false;
    }
    return true;
  };
  const regenerateThreadTitle = async (thread: EnvironmentThreadShell) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not regenerate title")))) return false;
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (thread.titleRegeneration != null || titleRegenerationInFlightThreadKeys.current.has(key)) {
      return false;
    }
    if (!environmentConfigLoaded(thread.environmentId)) {
      Dialog.alert(
        m(msg("Could not regenerate title")),
        m(
          msg(
            "This environment's server does not support title regeneration yet. Update the server to regenerate thread titles.",
          ),
        ),
      );
      return false;
    }

    titleRegenerationInFlightThreadKeys.current.add(key);
    selectionHaptic();
    const run = async () => {
      const result = await regenerateTitle({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (result._tag === "Failure") {
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not regenerate title")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread title could not be regenerated.")),
        );
        return false;
      }
      if (result.value?.status === "failed") {
        Dialog.alert(
          m(msg("Could not regenerate title")),
          result.value.message ?? m(msg("The thread title could not be regenerated.")),
        );
        return false;
      }
      return true;
    };
    return run().finally(() => {
      titleRegenerationInFlightThreadKeys.current.delete(key);
    });
  };
  const renameThread = (thread: EnvironmentThreadShell) => {
    const commit = (title: string) => {
      const resolution = resolveThreadTitleRename({ title, originalTitle: thread.title });
      if (resolution.action === "reject-empty") {
        Dialog.alert(m(msg("Could not rename thread")), m(msg("Thread title cannot be empty.")));
        return;
      }
      if (resolution.action === "noop") return;
      selectionHaptic();
      void updateThreadMetadata({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, title: resolution.title },
      }).then((result) => {
        if (result._tag === "Success") return;
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not rename thread")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread could not be renamed.")),
        );
      });
    };

    Dialog.prompt({
      title: m(msg("Rename thread")),
      initialValue: thread.title,
      confirmText: m(msg({ context: "verb, confirms renaming a thread" })`Rename`),
      onConfirm: commit,
    });
  };

  // Plan against the complete section so filtering does not change a move.
  const reorderPinnedMutation = useAtomCommand(threadEnvironment.reorderPin, {
    reportFailure: false,
  });
  const moveThread = async (thread: EnvironmentThreadShell, direction: ThreadMoveDestination) => {
    if (!checkThreadOperationPermission(thread, m(msg("Could not move thread")))) return false;
    if (getPendingThreadOrder() !== null || appAtomRegistry.get(threadDropBusyAtom)) return false;
    // The rows on screen can be older than the server's while they wait to show. A move
    // planned from them could act on a pin or an order key that the server has replaced.
    if (appAtomRegistry.get(steadyShellsHoldingAtom)) return false;
    const shells = appAtomRegistry.get(steadyNavigationThreadShellsAtom);
    const current = shells.find(
      (row) => row.id === thread.id && row.environmentId === thread.environmentId,
    );
    if (!current || current.archivedAt !== null) return false;
    thread = current;
    const section =
      typeof direction === "object" && direction.section !== undefined
        ? direction.section
        : thread.pinnedAt != null
          ? "pinned"
          : "active";
    if (section === "done") {
      if (!environmentConfigLoaded(thread.environmentId)) return false;
      appAtomRegistry.set(threadDropBusyAtom, true);
      return markThreadDone(thread).finally(() => {
        appAtomRegistry.set(threadDropBusyAtom, false);
      });
    }
    // The inbox is time-ordered, so entering Active only changes lifecycle.
    if (section === "active") {
      const lifecycle = threadDropLifecycle(thread, section, new Date().toISOString());
      if (!lifecycle.unpin && !lifecycle.reopen && !lifecycle.unsnooze) return false;
      if (!environmentConfigLoaded(thread.environmentId)) return false;
      selectionHaptic();
      appAtomRegistry.set(threadDropBusyAtom, true);
      const enterActive = async () => {
        if (lifecycle.unpin && !(await unpinThread(thread))) return false;
        if (lifecycle.reopen && !(await reopenThread(thread))) return false;
        if (lifecycle.unsnooze && !(await unsnoozeThread(thread))) return false;
        return true;
      };
      return enterActive().finally(() => {
        appAtomRegistry.set(threadDropBusyAtom, false);
      });
    }
    const configs = appAtomRegistry.get(environmentServerConfigsAtom);
    // A config is cached for offline rendering, so its presence does not make a thread writable.
    const connectedEnvironmentIds = new Set(appAtomRegistry.get(connectedEnvironmentIdsAtom));
    if (!configs.has(thread.environmentId) || !connectedEnvironmentIds.has(thread.environmentId)) {
      Dialog.alert(
        m(msg("Could not move thread")),
        m(msg("Connect to this environment to arrange its threads.")),
      );
      return false;
    }
    const ordered = getThreadListV2OrderedSection({
      threads: shells,
      section,
      now: new Date().toISOString(),
      queuedThreadKeys: appAtomRegistry.get(queuedThreadKeysAtom),
    });
    const assignments = createThreadMovePlanner({
      allThreads: shells,
      ordered,
      section,
      reorderableEnvironmentIds: new Set(
        [...configs.keys()].filter((environmentId) => connectedEnvironmentIds.has(environmentId)),
      ),
    })(scopedThreadKey(thread.environmentId, thread.id), direction);
    if (assignments === null) return false;
    const crossSection = !ordered.some(
      (row) => row.id === thread.id && row.environmentId === thread.environmentId,
    );
    const shellByKey = new Map(
      shells.map((shell) => [scopedThreadKey(shell.environmentId, shell.id), shell]),
    );
    for (const assignment of assignments) {
      const target = shellByKey.get(assignment.id);
      if (target && !checkThreadOperationPermission(target, m(msg("Could not move thread"))))
        return false;
    }
    selectionHaptic();
    appAtomRegistry.set(threadDropBusyAtom, true);
    const pending = crossSection
      ? null
      : beginPendingThreadOrder(
          createPendingThreadOrder({
            section,
            ordered,
            movedId: scopedThreadKey(thread.environmentId, thread.id),
            direction,
            assignments,
          }),
        );
    let succeeded = false;
    const run = async () => {
      if (crossSection) {
        const orderKey = assignments.find(
          ({ id }) => id === scopedThreadKey(thread.environmentId, thread.id),
        )?.orderKey;
        // Same as pinThread: older Unpinned, Done, or Snoozed undos would fight this pin.
        ThreadUndo.invalidate("pin", scopedThreadKey(thread.environmentId, thread.id));
        ThreadUndo.invalidate("mark-done", scopedThreadKey(thread.environmentId, thread.id));
        ThreadUndo.invalidate("snooze", scopedThreadKey(thread.environmentId, thread.id));
        const result = await pinMutation({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, ...(orderKey === undefined ? {} : { orderKey }) },
        });
        if (result._tag === "Failure") {
          Dialog.alert(m(msg("Could not pin thread")), String(Cause.squash(result.cause)));
          return false;
        }
      }
      for (const assignment of assignments) {
        if (
          crossSection &&
          thread.pinnedAt == null &&
          assignment.id === scopedThreadKey(thread.environmentId, thread.id)
        )
          continue;
        if (pending !== null && !pending.isPending()) return false;
        const target = shellByKey.get(assignment.id);
        if (target === undefined) continue;
        if (!checkThreadOperationPermission(target, m(msg("Could not move thread")))) return false;
        ThreadUndo.invalidate("pin", scopedThreadKey(target.environmentId, target.id));
        const result = await reorderPinnedMutation({
          environmentId: target.environmentId,
          input: { threadId: target.id, orderKey: assignment.orderKey },
        });
        if (result._tag === "Failure") {
          const error = Cause.squash(result.cause);
          Dialog.alert(
            m(msg("Could not move thread")),
            error instanceof Error && errorDisplayMessage(error, m) !== null
              ? (errorDisplayMessage(error, m) ?? error.message)
              : m(msg("The thread could not be moved.")),
          );
          return false;
        }
      }
      succeeded = true;
      pending?.complete();
      return true;
    };
    return run().finally(() => {
      if (!succeeded) pending?.cancel();
      appAtomRegistry.set(threadDropBusyAtom, false);
    });
  };

  const confirmDeleteThread = createDeleteThreadConfirmation(executeAction);

  // Stable, so a list that re-renders does not re-render every row these reach.
  // `moveThread` looks up its own row, and refuses while a list holds older rows.
  return {
    archiveThread: useStableCallback((thread: EnvironmentThreadShell) =>
      archiveThread(liveThread(thread)),
    ),
    confirmDeleteThread: useStableCallback((thread: EnvironmentThreadShell) =>
      confirmDeleteThread(liveThread(thread)),
    ),
    markThreadDone: useStableCallback((thread: EnvironmentThreadShell) =>
      markThreadDone(liveThread(thread)),
    ),
    snoozeThread: useStableCallback((thread: EnvironmentThreadShell, snoozedUntil: string) =>
      snoozeThread(liveThread(thread), snoozedUntil),
    ),
    unsnoozeThread: useStableCallback((thread: EnvironmentThreadShell) =>
      unsnoozeThread(liveThread(thread)),
    ),
    reopenThread: useStableCallback((thread: EnvironmentThreadShell) =>
      reopenThread(liveThread(thread)),
    ),
    pinThread: useStableCallback((thread: EnvironmentThreadShell) => pinThread(liveThread(thread))),
    unpinThread: useStableCallback((thread: EnvironmentThreadShell) =>
      unpinThread(liveThread(thread)),
    ),
    setThreadAutoMarkDone: useStableCallback((thread: EnvironmentThreadShell, enabled: boolean) =>
      setThreadAutoMarkDone(liveThread(thread), enabled),
    ),
    moveThread: useStableCallback(moveThread),
    renameThread: useStableCallback((thread: EnvironmentThreadShell) =>
      renameThread(liveThread(thread)),
    ),
    regenerateThreadTitle: useStableCallback((thread: EnvironmentThreadShell) =>
      regenerateThreadTitle(liveThread(thread)),
    ),
  };
}

export function useArchivedThreadListActions(
  onCompleted: (thread: EnvironmentThreadShell) => void,
): {
  readonly unarchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly confirmDeleteThread: (thread: EnvironmentThreadShell) => void;
} {
  const handleCompleted = (_action: ThreadListAction, thread: EnvironmentThreadShell) => {
    onCompleted(thread);
  };
  const executeAction = useThreadActionExecutor(handleCompleted);
  const unarchiveThread = (thread: EnvironmentThreadShell) => {
    void executeAction("unarchive", thread);
  };
  const confirmDeleteThread = createDeleteThreadConfirmation(executeAction);

  return { unarchiveThread, confirmDeleteThread };
}
