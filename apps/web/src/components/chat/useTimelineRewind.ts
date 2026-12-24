import type { EnvironmentThreadShell, ThreadStructure } from "@supaterm/client-runtime/state/shell";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { ComposerHandleRef } from "../../composerHandleContext";
import type { SessionPhase } from "../../types";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useForkThread } from "../../hooks/useForkThread";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, MessageId, ThreadId, RunId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { readLocalApi } from "../../localApi";
import { findRevertCheckpoint } from "@supaterm/client-runtime/state/thread-checkpoints";
import { type ChatMessage } from "../../types";
import { useComposerDraftStore } from "../../composerDraftStore";
import { threadEnvironment } from "../../state/threads";
import { openRevertConfirm } from "./ChatOverlayHosts";
import { assetEnvironment } from "../../state/assets";
import { readEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { rewindToMessage } from "./chatViewSend";
import { makeThreadErrorSetter } from "../ChatView.logic";
import type { ChatShortcutCommands } from "./useChatShortcuts";
import { resolveThreadForkSource } from "@supaterm/client-runtime/state/thread-workflows";
import { msg, useMessages } from "gt-react";

interface TimelineRewindInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly serverProjection: Pick<
    ThreadStructure,
    "checkpoints" | "checkpointScopes" | "runs" | "thread"
  > | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly isServerThread: boolean;
  readonly timelineMessages: ReadonlyArray<ChatMessage>;
  readonly phase: SessionPhase;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly supportsConversationRollback: boolean;
  /** A side chat shares its parent's files, so its rewinds never restore them. */
  readonly sideChat: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly activeEnvironmentUnavailableLabel: string | null;
  readonly promptRef: { current: string };
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
  readonly focusComposer: () => void;
}

/**
 * Going back in a thread's timeline: reverting to an earlier turn (restoring that message into
 * the composer), and forking a new thread from a run.
 */
export function useTimelineRewind(input: TimelineRewindInput) {
  const m = useMessages();
  const {
    environmentId,
    routeThreadRef,
    routeThreadKey,
    currentRouteThreadKeyRef,
    serverProjection,
    activeThread,
    isServerThread,
    timelineMessages,
    phase,
    isRevertingCheckpoint,
    threadDetailLoading,
    supportsConversationRollback,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel,
    promptRef,
    composerRef,
    composerDraftTarget,
    setThreadError,
    focusComposer,
    sideChat,
  } = input;
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const revertThreadCheckpoint = useOrchestrationCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });

  const onRevertToTurnCount = async (
    turnCount: number,
    messageId: MessageId,
    restoreFiles?: boolean,
  ) => {
    const localApi = readLocalApi();
    if (
      !localApi ||
      !activeThread ||
      isRevertingCheckpoint ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const message = timelineMessages.find((message) => message.id === messageId);
    if (!message || message.role !== "user") return;

    if (!supportsConversationRollback) {
      setThreadError(
        activeThread.id,
        m(
          msg(
            "This provider does not support reverting conversation history. Start a new thread instead.",
          ),
        ),
      );
      return;
    }
    if (activeEnvironmentUnavailable && activeEnvironmentUnavailableLabel) {
      setThreadError(
        activeThread.id,
        m(
          msg`Reconnect ${{ environment: activeEnvironmentUnavailableLabel }} before reverting checkpoints.`,
        ),
      );
      return;
    }
    if (phase === "running") {
      setThreadError(
        activeThread.id,
        m(msg("Interrupt the current turn before reverting checkpoints.")),
      );
      return;
    }
    if (restoreFiles === undefined && !sideChat) {
      openRevertConfirm(routeThreadKey, { turnCount, messageId });
      return;
    }

    useComposerDraftStore.setState((store) => ({
      rewindingThreadKeys: new Set(store.rewindingThreadKeys).add(routeThreadKey),
    }));
    setThreadError(activeThread.id, null);
    const rewind = await rewindToMessage({
      message,
      environmentId,
      routeThreadRef,
      threadId: activeThread.id,
      turnCount,
      restoreFiles: restoreFiles === true,
      // Keep the live checkpoint identity when command context refetches a bounded window.
      checkpoint: findRevertCheckpoint(serverProjection, turnCount),
      draftTarget: composerDraftTarget,
      composerHasPendingAttachments: composerRef.current?.hasPendingAttachments() === true,
      createAssetUrl: createAttachmentAssetUrl,
      revertThreadCheckpoint,
    });
    useComposerDraftStore.setState((store) => {
      const remaining = new Set(store.rewindingThreadKeys);
      remaining.delete(routeThreadKey);
      return { rewindingThreadKeys: remaining };
    });
    if (rewind.error !== null) {
      setThreadError(activeThread.id, rewind.error);
      return;
    }
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      const nextPrompt = rewind.prompt;
      promptRef.current = nextPrompt;
      composerRef.current?.resetCursorState({ prompt: nextPrompt, cursor: nextPrompt.length });
      requestAnimationFrame(() => {
        if (currentRouteThreadKeyRef.current === routeThreadKey) focusComposer();
      });
    }
  };
  const onRevertToTurnCountStable = useStableCallback(onRevertToTurnCount);
  const onConfirmRevert = (turnCount: number, messageId: MessageId, restoreFiles: boolean) => {
    void onRevertToTurnCount(turnCount, messageId, restoreFiles);
  };
  const onConfirmRevertStable = useStableCallback(onConfirmRevert);

  const {
    onForkFromRun: forkFromRun,
    available: forkAvailable,
    disabled: forkDisabled,
  } = useForkThread(
    isServerThread ? activeThread : null,
    isRevertingCheckpoint || threadDetailLoading || activeEnvironmentUnavailable,
  );
  const forkSource = serverProjection === null ? null : resolveThreadForkSource(serverProjection);
  const onForkFromRun = async (source: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => {
    try {
      await forkFromRun(source);
    } catch (error) {
      if (!activeThread) return;
      setThreadError(
        activeThread.id,
        error instanceof Error ? error.message : m(msg("Failed to fork this response.")),
      );
    }
  };
  const onForkFromRunStable = useStableCallback(onForkFromRun);

  const onRevertTimelineTurn = (targetTurnCount: number, messageId: MessageId) => {
    void onRevertToTurnCountStable(targetTurnCount, messageId);
  };
  const onRevertTimelineTurnStable = useStableCallback(onRevertTimelineTurn);

  const shortcuts = {
    "thread.fork": ({ repeat }) => {
      if (!forkSource || forkDisabled) return false;
      if (!repeat) void onForkFromRun(forkSource);
    },
  } satisfies ChatShortcutCommands;
  return {
    shortcuts,
    forkSource,
    forkAvailable,
    forkDisabled,
    onConfirmRevertStable,
    onForkFromRunStable,
    onRevertTimelineTurnStable,
  };
}
