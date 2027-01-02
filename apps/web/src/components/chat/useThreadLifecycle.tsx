import { gitCommandErrorDetail } from "@supaterm/client-runtime/errors";
import { hasUnseenCompletion } from "../Sidebar.logic";
import { threadRuntimeCanArchive } from "@supaterm/client-runtime/state/models";
import { canMarkLatestRunUnread } from "../threadActionMenu.logic";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { ComposerHandleRef } from "../../composerHandleContext";
import {
  isThreadWokeUnseen,
  branchMismatchKey,
  isBranchMismatchDismissedForSession,
  shouldShowBranchMismatchBanner,
  chatActionErrorMessage,
  makeThreadErrorSetter,
} from "../ChatView.logic";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useDeadlinePassed, useNowAfter } from "../../hooks/useDeadline";
import type { usePendingThreadRequests } from "./usePendingThreadRequests";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { effectiveSnoozed, threadWokeAt } from "@supaterm/client-runtime/state/thread-snooze";
import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  type BackgroundWorkStopRequest,
  isBackgroundWorkStopPending,
  type RunStopPresentation,
} from "@supaterm/client-runtime/state/thread-execution";
import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { markDoneAndAdvance } from "../../markDoneAndAdvance";
import type { ChatShortcutCommands } from "./useChatShortcuts";
import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { ClockSnoozeIcon } from "@supaterm/icons";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { isInOpenProjectList } from "../ProjectPinButton";
import { titleRegenerationToast } from "../threadTitleRegenerationToast";
import { newMessageId } from "~/lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { getClientSettings } from "../../hooks/useSettings";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { popOutThread, useReturnToMainWindow } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { composerDraftHasUserContent, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "~/state/session";
import { readLinkedThreadOpen } from "../../state/linkedThreadView";
import { threadTitlesRead } from "../../state/orchestration";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { threadEnvironment } from "../../state/threads";
import { enqueueThreadOutboxTurns } from "../../state/threadOutbox";
import { vcsEnvironment } from "../../state/vcs";
import {
  useChildThreadInputs,
  readThreadShell,
  useSubagentChildTitles,
  waitForThreadShell,
} from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import {
  ThreadStatusLine,
  DoneThreadStatusLine,
  SnoozedThreadStatusLine,
} from "./ThreadStatusLine";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../../state/use-orchestration-command";
import { PopoverCreateHandle } from "../ui/popover";
import type { BackgroundTaskOutputTarget } from "./BackgroundWork";
import type { EnvironmentPresentation } from "../../state/environments";
import {
  backgroundWorkNowItems,
  childInputNowItem,
  goalNowItem,
  runStopNowItem,
} from "./ThreadActivityBanners";
import { useForceStopThread } from "./useForceStopThread";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { environmentThreadDetails } from "../../state/threads";
import { useOpenSideThread } from "../../lib/sideThreadNavigation";
import { sideThreadPairOf, type SideThreadOpenIntent } from "@supaterm/client-runtime/side-thread";
import { msg, useGT, useMessages } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";

const RELATED_THREAD_SHELL_WAIT_MS = 1_000;
const NO_RUN_STOP_ATOM = Atom.make<RunStopPresentation | null>(null).pipe(
  Atom.withLabel("web-thread-run-stop:empty"),
);

type PendingThreadRequests = ReturnType<typeof usePendingThreadRequests>;

interface ThreadLifecycleInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly canOperateThread: boolean;
  readonly clientSettingsHydrated: boolean;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeThreadId: ThreadId | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  readonly threadDetailRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly isServerThread: boolean;
  /** The driver of the started thread's provider, which decides its goal controls. */
  readonly threadDriver: ProviderDriverKind | null;
  /** The usage-limit recovery banner shows this snooze and its Wake now. */
  readonly limitRecoveryHoldsSnooze: boolean;
  readonly activeLatestRun: EnvironmentThreadShell["latestRun"];
  readonly activeProjectCwd: string | null;
  readonly serverConfig: EnvironmentPresentation["serverConfig"] | null;
  readonly runtimeMode: RuntimeMode;
  readonly isWorking: boolean;
  /** Also true while the server prepares, starts, or queues a run this client did not send. */
  readonly runIsLive: boolean;
  readonly pendingBackgroundTasks: Parameters<typeof backgroundWorkNowItems>[0]["tasks"];
  readonly turnItems: Parameters<typeof backgroundWorkNowItems>[0]["turnItems"];
  readonly activePendingApproval: PendingThreadRequests["activePendingApproval"];
  readonly activePendingUserInput: PendingThreadRequests["activePendingUserInput"];
  readonly localCheckoutBranchMismatch: {
    readonly threadBranch: string;
    readonly currentBranch: string;
  } | null;
  readonly gitStatusQuery: { readonly refresh: () => void };
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly sendInFlightRef: { current: boolean };
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
  readonly clearUsageLimitsFor: (threadKey: string) => void;
  readonly focusComposer: () => void;
  readonly scrollToEnd: (animated?: boolean) => void;
}

/**
 * Thread state the chat shows and changes outside a normal send: snooze and Done with
 * their status line, the local checkout's branch, background work, child-thread and goal
 * banners, opening related threads, and standalone slash commands.
 */
export function useThreadLifecycle(input: ThreadLifecycleInput) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const gt = useGT();
  const {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    canOperateThread,
    clientSettingsHydrated,
    activeThread,
    activeThreadId,
    activeThreadRef,
    threadDetailRef,
    activeThreadKey,
    activeThreadShell,
    isServerThread,
    threadDriver,
    activeLatestRun,
    limitRecoveryHoldsSnooze,
    activeProjectCwd,
    serverConfig,
    runtimeMode,
    isWorking,
    runIsLive,
    pendingBackgroundTasks,
    turnItems,
    activePendingApproval,
    activePendingUserInput,
    localCheckoutBranchMismatch,
    gitStatusQuery,
    composerRef,
    composerDraftTarget,
    sendInFlightRef,
    setThreadError,
    clearUsageLimitsFor,
    focusComposer,
    scrollToEnd,
  } = input;
  const navigate = useNavigate();
  const view = useOwnerWindow();
  const openSideThread = useOpenSideThread();
  const returnToMainWindow = useReturnToMainWindow();
  const router = useRouter();
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const canTriageThread = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const switchGitRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const interruptThreadTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const serverConfigLoaded = serverConfig !== null;
  const activeThreadPinned = serverConfigLoaded && activeThreadShell?.pinnedAt != null;
  // A clock read in render would stay frozen in the compiler's cache, so the
  // snooze checks read a snapshot that moves when the wake time changes or passes.
  const snoozeClock = new Date(
    useNowAfter(Date.parse(activeThreadShell?.snoozedUntil ?? "") || null),
  ).toISOString();
  const activeThreadSnoozed =
    activeThreadShell !== null &&
    serverConfigLoaded &&
    effectiveSnoozed(activeThreadShell, { now: snoozeClock });
  const activeThreadWokeAt =
    activeThreadShell !== null && serverConfigLoaded
      ? threadWokeAt(activeThreadShell, { now: snoozeClock })
      : null;
  const markThreadVisited = useMarkThreadVisited();
  const acknowledgeActiveThreadWoke = () => {
    if (activeThreadRef === null || activeThreadWokeAt === null) return;
    markThreadVisited(activeThreadRef, activeThreadWokeAt);
  };
  const acknowledgeActiveThreadWokeStable = useStableCallback(acknowledgeActiveThreadWoke);
  const activeThreadLastVisitedAt = activeThreadShell?.lastVisitedAt;
  const activeThreadWokeVisible = isThreadWokeUnseen({
    wokeAt: activeThreadWokeAt,
    done: activeThreadShell?.doneOverride === "done",
    lastVisitedAt: activeThreadLastVisitedAt,
    latestRunCompletedAt: activeLatestRun?.completedAt ?? null,
  });
  const activeThreadDone =
    serverConfigLoaded && !activeThreadSnoozed && activeThreadShell?.doneOverride === "done";
  const reopenThreadMutation = useOrchestrationCommand(
    threadEnvironment.reopen,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const [reopeningThreadKey, setReopeningThreadKey] = useState<string | null>(null);
  const isReopening = reopeningThreadKey !== null && reopeningThreadKey === activeThreadKey;
  const handleReopenActiveThread = async () => {
    if (!activeThreadRef || !threadTriagePermitted(activeThreadRef.environmentId)) return;
    const threadKey = scopedThreadKey(activeThreadRef);
    setReopeningThreadKey(threadKey);
    // Commands settle into a result, so this always runs.
    const result = await reopenThreadMutation({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId, reason: "user" },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: messages(msg("Failed to reopen thread")),
          description: error instanceof Error ? error.message : messages(msg("An error occurred.")),
        }),
      );
    }
    setReopeningThreadKey((current) => (current === threadKey ? null : current));
  };
  const handleReopenActiveThreadStable = useStableCallback(handleReopenActiveThread);
  const unsnoozeThreadMutation = useOrchestrationCommand(
    threadEnvironment.unsnooze,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const [unsnoozingThreadKey, setUnsnoozingThreadKey] = useState<string | null>(null);
  const isUnsnoozing = unsnoozingThreadKey !== null && unsnoozingThreadKey === activeThreadKey;
  const handleUnsnoozeActiveThread = async () => {
    if (!activeThreadRef || !threadTriagePermitted(activeThreadRef.environmentId)) return;
    const threadKey = scopedThreadKey(activeThreadRef);
    setUnsnoozingThreadKey(threadKey);
    const recovery = activeThreadShell?.limitRecovery;
    const recoveryOwnsSnooze =
      recovery?.snooze === true &&
      recovery.runId === activeThreadShell?.latestRun?.runId &&
      activeThreadShell?.snoozedUntil != null &&
      Date.parse(activeThreadShell.snoozedUntil) === Date.parse(recovery.resetAt);
    // Commands settle into a result, so this always runs.
    const result = await (recoveryOwnsSnooze
      ? updateThreadMetadata({
          environmentId: activeThreadRef.environmentId,
          input: {
            threadId: activeThreadRef.threadId,
            limitRecovery: { runId: recovery.runId, resetAt: recovery.resetAt, snooze: false },
          },
        })
      : unsnoozeThreadMutation({
          environmentId: activeThreadRef.environmentId,
          input: { threadId: activeThreadRef.threadId, reason: "user" },
        }));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: messages(msg("Failed to wake thread")),
          description: error instanceof Error ? error.message : messages(msg("An error occurred.")),
        }),
      );
    }
    setUnsnoozingThreadKey((current) => (current === threadKey ? null : current));
  };
  const handleUnsnoozeActiveThreadStable = useStableCallback(handleUnsnoozeActiveThread);
  const [restoringBranchThreadKeys, setRestoringBranchThreadKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const isRestoringThreadBranch =
    activeThreadKey !== null && restoringBranchThreadKeys.has(activeThreadKey);
  const [revealedBranchMismatchKey, setRevealedBranchMismatchKey] = useState<string | null>(null);
  const [, setBranchMismatchDismissTick] = useState(0);
  const activeBranchMismatchKey = branchMismatchKey(
    activeThread?.id ?? null,
    localCheckoutBranchMismatch,
  );
  const needsDraftContentForMismatch =
    localCheckoutBranchMismatch !== null &&
    !isBranchMismatchDismissedForSession(activeBranchMismatchKey) &&
    revealedBranchMismatchKey !== activeBranchMismatchKey;
  const composerHasDraftContent = useComposerDraftStore((store) =>
    needsDraftContentForMismatch
      ? composerDraftHasUserContent(store.getComposerDraft(composerDraftTarget))
      : false,
  );
  const showBranchMismatchBanner = shouldShowBranchMismatchBanner({
    hasMismatch: localCheckoutBranchMismatch !== null,
    isDismissed: isBranchMismatchDismissedForSession(activeBranchMismatchKey),
    composerHasContent: composerHasDraftContent,
    wasShownForCurrentMismatch:
      revealedBranchMismatchKey !== null && revealedBranchMismatchKey === activeBranchMismatchKey,
  });
  const nextRevealedBranchMismatchKey = showBranchMismatchBanner
    ? activeBranchMismatchKey
    : revealedBranchMismatchKey !== null && revealedBranchMismatchKey !== activeBranchMismatchKey
      ? null
      : revealedBranchMismatchKey;
  if (nextRevealedBranchMismatchKey !== revealedBranchMismatchKey) {
    setRevealedBranchMismatchKey(nextRevealedBranchMismatchKey);
  }
  const handleSwitchCheckoutToThread = async () => {
    if (!canWriteSourceControl) return;
    if (
      !activeProjectCwd ||
      !activeThread ||
      !localCheckoutBranchMismatch ||
      isRestoringThreadBranch
    ) {
      return;
    }
    const threadKey = scopedThreadKey(scopeThreadRef(environmentId, activeThread.id));
    const finishRestore = () =>
      setRestoringBranchThreadKeys((current) => {
        const next = new Set(current);
        next.delete(threadKey);
        return next;
      });
    setRestoringBranchThreadKeys((current) => new Set(current).add(threadKey));
    const checkoutResult = await switchGitRef({
      environmentId,
      input: {
        cwd: activeProjectCwd,
        refName: localCheckoutBranchMismatch.threadBranch,
      },
    });
    if (checkoutResult._tag === "Failure") {
      finishRestore();
      if (!isAtomCommandInterrupted(checkoutResult)) {
        const error = squashAtomCommandFailure(checkoutResult);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: messages(msg("Failed to switch checkout")),
            description: gitCommandErrorDetail(error) ?? chatActionErrorMessage(error, messages),
          }),
        );
      }
      return;
    }

    if (!readEnvironmentScope(environmentId, AuthSourceControlWriteScope)) {
      finishRestore();
      return;
    }
    const nextBranch = checkoutResult.value.refName ?? localCheckoutBranchMismatch.threadBranch;
    if (nextBranch !== activeThread.branch) {
      const updateResult = await updateThreadMetadata({
        environmentId,
        input: { threadId: activeThread.id, branch: nextBranch, worktreePath: null },
      });
      if (updateResult._tag === "Failure") {
        finishRestore();
        if (!isAtomCommandInterrupted(updateResult)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: messages(msg("Checkout switched, but the thread could not be updated")),
              description: chatActionErrorMessage(squashAtomCommandFailure(updateResult), messages),
            }),
          );
        }
        gitStatusQuery.refresh();
        return;
      }
    }
    gitStatusQuery.refresh();
    finishRestore();
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      window.requestAnimationFrame(() => {
        if (currentRouteThreadKeyRef.current === routeThreadKey) focusComposer();
      });
    }
  };
  const handleSwitchCheckoutToThreadStable = useStableCallback(handleSwitchCheckoutToThread);
  // Background work can outlive the turn and its stop button, so its line is the only visible
  // stop while no run is live.
  const activeBackgroundTasks = activeThread ? pendingBackgroundTasks : [];
  const [backgroundWorkStops, setBackgroundWorkStops] = useState<
    Record<string, BackgroundWorkStopRequest | undefined>
  >({});
  const [backgroundTaskOutputHandle] = useState(PopoverCreateHandle<BackgroundTaskOutputTarget>);
  const backgroundWorkStop = backgroundWorkStops[`${environmentId}:${activeThreadId}`] ?? null;
  const isStoppingBackgroundWork = isBackgroundWorkStopPending(
    backgroundWorkStop,
    `${environmentId}:${activeThreadId}`,
    pendingBackgroundTasks,
    useDeadlinePassed(backgroundWorkStop?.retryAt ?? null),
  );
  const handleStopBackgroundWork = async () => {
    if (
      isStoppingBackgroundWork ||
      !activeThread ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const request: BackgroundWorkStopRequest = {
      threadKey: `${environmentId}:${activeThread.id}`,
      taskIds: pendingBackgroundTasks.map((task) => task.taskId),
      retryAt: null,
    };
    setBackgroundWorkStops((current) => ({ ...current, [request.threadKey]: request }));
    const result = await interruptThreadTurn({
      environmentId,
      input: { threadId: activeThread.id },
    });
    setBackgroundWorkStops((current) =>
      current[request.threadKey] !== request
        ? current
        : {
            ...current,
            [request.threadKey]:
              result._tag === "Failure"
                ? undefined
                : { ...request, retryAt: Date.now() + BACKGROUND_WORK_STOP_RETRY_AFTER_MS },
          },
    );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThread.id,
          error instanceof Error ? error.message : messages(msg("Failed to stop background work.")),
        );
      }
    }
  };
  const handleStopBackgroundWorkStable = useStableCallback(handleStopBackgroundWork);
  const openRelatedThreadGenerationRef = useRef(0);
  const subagentChildren = useSubagentChildTitles(threadDetailRef);
  const readThreadTitles = useAtomCommand(threadTitlesRead, { reportFailure: false });
  // A task delegated to a linked environment opens there; the default is this thread's own.
  // Without an `intent` the link leads to any thread, such as where a message came from, which may
  // be out of reach or gone.
  const onOpenRelatedThread = async (
    threadId: ThreadId,
    threadEnvironmentId: EnvironmentId = environmentId,
    intent?: SideThreadOpenIntent,
  ) => {
    const generation = ++openRelatedThreadGenerationRef.current;
    const threadRef = scopeThreadRef(threadEnvironmentId, threadId);
    const location = router.latestLocation;
    const superseded = () =>
      generation !== openRelatedThreadGenerationRef.current ||
      currentRouteThreadKeyRef.current !== routeThreadKey ||
      (view === window && router.latestLocation !== location);
    if (intent === undefined) {
      const open = await readLinkedThreadOpen(environmentId, threadEnvironmentId);
      if (superseded()) return;
      // Work from there took a link from there to here, which never promised one back.
      const detail =
        threadDetailRef === null
          ? null
          : appAtomRegistry.get(environmentThreadDetails.threadAtom(threadDetailRef))?.projection;
      const cameFromThere = [
        activeThread?.delegatedFrom,
        detail?.thread.launchedFrom,
        ...(detail?.messages.map((message) => message.linkedSender) ?? []),
      ].some((from) => from?.environmentId === threadEnvironmentId && from.threadId === threadId);
      if (open === "linked" || (open === "unavailable" && !cameFromThere)) {
        void navigate({
          to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          params: linkedThreadRouteParams({ viaEnvironmentId: environmentId, ...threadRef }),
        });
        return;
      }
    }
    const isEnvironmentLive = () =>
      appAtomRegistry.get(environmentShell.stateValueAtom(threadEnvironmentId)).status === "live";
    // The shell can leave idle subagent children out, so absence is not deletion there: the
    // route decides from the thread's own detail.
    const shellOmitsChildren =
      (threadEnvironmentId === environmentId
        ? serverConfig
        : appAtomRegistry.get(serverEnvironment.configValueAtom(threadEnvironmentId))
      )?.shellThreadFamilies === true;
    // A just-launched child can reach this timeline before its shell syncs.
    if (!shellOmitsChildren && isEnvironmentLive() && readThreadShell(threadRef) === null) {
      await waitForThreadShell(threadRef, RELATED_THREAD_SHELL_WAIT_MS);
      if (superseded()) return;
    }
    const shell = readThreadShell(threadRef);
    let missing =
      shell === null ? !shellOmitsChildren && isEnvironmentLive() : shell.deletedAt != null;
    // Shells leave archived threads out too, so any thread they lack is asked for.
    if (shell === null && intent === undefined && isEnvironmentLive()) {
      const titles = await readThreadTitles({
        environmentId: threadEnvironmentId,
        input: { threadIds: [threadId] },
      });
      if (superseded()) return;
      // Deleted and unknown threads are absent from the titles; a failed read says nothing.
      missing = titles._tag === "Success" && titles.value[threadId] === undefined;
    }
    if (missing) {
      toastManager.add({
        type: "info",
        title: messages(msg("This thread is no longer available")),
      });
      return;
    }
    // A side chat and its parent sit side by side; where there is no room, one replaces the other.
    if (
      threadEnvironmentId === environmentId &&
      activeThread?.lineage.sideChat === true &&
      activeThread.lineage.parentThreadId === threadId
    ) {
      openSideThread({
        threadRef,
        pair: { parentRef: threadRef, childRef: scopeThreadRef(environmentId, activeThread.id) },
        intent: intent ?? "primary",
      });
      return;
    }
    const pair = sideThreadPairOf(
      threadRef,
      shell,
      threadDetailRef?.environmentId === threadEnvironmentId && subagentChildren.has(threadId)
        ? threadDetailRef.threadId
        : null,
    );
    if (intent || pair) {
      openSideThread({
        threadRef,
        pair,
        intent: intent ?? "primary",
      });
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const onOpenRelatedThreadStable = useStableCallback(onOpenRelatedThread);
  const childThreadInputs = useChildThreadInputs(activeThreadRef);

  // A captain's chat shows the requests themselves, above its composer.
  const childInputNow = activeThreadShell?.captain
    ? null
    : childInputNowItem(
        {
          childThreadInputs,
          parentAwaitingUser: Boolean(
            activePendingApproval ||
            activePendingUserInput ||
            activeThreadShell?.hasPendingUserInput,
          ),
          onOpenThread: onOpenRelatedThreadStable,
        },
        messages,
      );
  const sendStandaloneCommand = async (text: string, failureMessage: string) => {
    if (!activeThread || !clientSettingsHydrated || sendInFlightRef.current) return;
    const context = composerRef.current?.getSendContext();
    if (!context?.providerAvailable) return;

    const threadId = activeThread.id;
    const createdAt = new Date().toISOString();
    sendInFlightRef.current = true;
    setThreadError(threadId, null);
    const result = await settlePromise(() =>
      enqueueThreadOutboxTurns([
        {
          environmentId,
          input: {
            threadId,
            message: { messageId: newMessageId(), role: "user", text, attachments: [] },
            modelSelection: context.selectedModelSelection,
            runtimeMode,
            createdAt,
          },
          ...(localCheckoutBranchMismatch
            ? { branch: localCheckoutBranchMismatch.currentBranch }
            : {}),
        },
      ]),
    );
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setThreadError(threadId, error instanceof Error ? error.message : failureMessage);
    } else {
      scrollToEnd();
      clearUsageLimitsFor(routeThreadKey);
    }
    sendInFlightRef.current = false;
  };
  const sendStandaloneCommandStable = useStableCallback(sendStandaloneCommand);
  const activeGoal = activeThreadShell?.goal ?? null;

  const goalNow =
    activeThread && activeGoal !== null
      ? goalNowItem(
          {
            threadId: activeThread.id,
            goal: activeGoal,
            driver: threadDriver,
            isWorking,
            onSendCommand: sendStandaloneCommandStable,
            locale,
          },
          messages,
        )
      : null;
  const forceStop = useForceStopThread(environmentId);
  const anyRunStop = useAtomValue(
    threadDetailRef ? environmentThreadDetails.runStopAtom(threadDetailRef) : NO_RUN_STOP_ATOM,
  );
  // A background Stop matters only while that work is still pending.
  const runStop = anyRunStop?.background && activeBackgroundTasks.length === 0 ? null : anyRunStop;
  const runStopNow =
    activeThread && runStop !== null
      ? runStopNowItem({
          resolve: messages,
          locale,
          environmentId,
          threadId: activeThread.id,
          stop: runStop,
          canForceStop: forceStop.canForceStop,
          forceStopping: forceStop.stoppingThreadId === activeThread.id,
          onForceStop: () => void forceStop.forceStopThread(activeThread.id, runStop.runId),
        })
      : null;
  const backgroundWorkNow = activeThread
    ? backgroundWorkNowItems(
        {
          environmentId: activeThread.environmentId,
          threadId: activeThread.id,
          projectId: activeThread.projectId,
          pullRequests: activeThread.pullRequests,
          tasks: activeBackgroundTasks,
          turnItems,
          outputHandle: backgroundTaskOutputHandle,
          locale,
          // Interrupt targets the live run first, so the composer owns Stop until it ends.
          stop:
            runIsLive && !isStoppingBackgroundWork
              ? null
              : {
                  status: isStoppingBackgroundWork
                    ? "stopping"
                    : canOperateThread
                      ? "ready"
                      : "unavailable",
                  onStop: handleStopBackgroundWorkStable,
                },
          onOpenThread: onOpenRelatedThreadStable,
        },
        messages,
      )
    : null;
  const threadStatusLine = activeThreadSnoozed ? (
    limitRecoveryHoldsSnooze ? null : (
      <SnoozedThreadStatusLine
        snoozedUntil={activeThreadShell?.snoozedUntil ?? null}
        isUnsnoozing={isUnsnoozing}
        actionDisabled={!canTriageThread || isUnsnoozing}
        onAction={() => void handleUnsnoozeActiveThreadStable()}
      />
    )
  ) : activeThreadDone ? (
    <DoneThreadStatusLine
      doneAt={activeThreadShell?.doneAt ?? null}
      isReopening={isReopening}
      actionDisabled={!canTriageThread || isReopening}
      onAction={() => void handleReopenActiveThreadStable()}
    />
  ) : activeThreadWokeVisible ? (
    <ThreadStatusLine
      icon={<ClockSnoozeIcon />}
      label={gt`Woke from snooze`}
      actionLabel={gt`Dismiss`}
      onAction={acknowledgeActiveThreadWokeStable}
    />
  ) : null;
  const { markThreadDone, markThreadUnread, pinThread, confirmAndUnpinThread } = useThreadActions();
  const toastThreadActionFailure =
    (title: string) => (result: AtomCommandResult<unknown, unknown>) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description: error instanceof Error ? error.message : messages(msg("An error occurred.")),
        }),
      );
    };
  const shortcuts = {
    "thread.toggleRead": ({ repeat }) => {
      if (
        !activeThreadRef ||
        view.document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) ||
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      )
        return false;
      const thread = readThreadShell(activeThreadRef);
      if (
        !thread ||
        !canMarkLatestRunUnread(thread.latestRun) ||
        !threadRuntimeCanArchive(thread.runtime) ||
        thread.source.latestRunQuiet === true
      )
        return false;
      if (repeat) return;
      if (hasUnseenCompletion(thread)) {
        const completedAt = thread.latestRun?.completedAt ?? thread.updatedAt;
        markThreadVisited(
          activeThreadRef,
          Date.parse(thread.updatedAt) > Date.parse(completedAt) ? thread.updatedAt : completedAt,
        );
      } else {
        markThreadUnread(activeThreadRef);
      }
    },
    "thread.mark-done": ({ repeat }) => {
      if (!threadTriagePermitted(environmentId)) return false;
      // A held key would toggle back on every repeat; act on the first press only.
      if (repeat || !isServerThread || !activeThreadRef || !serverConfigLoaded) return;
      if (activeThreadDone) {
        void handleReopenActiveThread();
        return;
      }
      if (view === window && markDoneAndAdvance(activeThreadRef)) return;
      void markThreadDone(activeThreadRef).then(
        toastThreadActionFailure(gt`Failed to mark thread as Done`),
      );
    },
    "thread.pin": ({ event, repeat }) => {
      // An open project list pins its highlighted project with this key instead.
      if (isInOpenProjectList(event?.target ?? null)) return false;
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return false;
      if (repeat || !isServerThread || !activeThreadRef || !serverConfigLoaded) return;
      void (
        activeThreadPinned ? confirmAndUnpinThread(activeThreadRef) : pinThread(activeThreadRef)
      ).then(
        toastThreadActionFailure(
          activeThreadPinned
            ? messages(msg("Failed to unpin thread"))
            : messages(msg("Failed to pin thread")),
        ),
      );
    },
    // In the main window it opens the thread's own window; in that window it is the way back.
    "thread.popout": ({ repeat }) => {
      // An unsent draft has no thread to move.
      if (!threadPopoutsSupported || !activeThreadShell || !activeThreadRef) return false;
      if (returnToMainWindow === null && !getClientSettings().threadPopoutWindowsEnabled)
        return false;
      if (repeat) return;
      if (returnToMainWindow) returnToMainWindow();
      else popOutThread(activeThreadRef, messages);
    },
    "thread.regenerateTitle": ({ repeat }) => {
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return false;
      if (repeat || !activeThreadShell || !activeThreadRef || !serverConfigLoaded) return;
      if (activeThreadShell.titleRegeneration != null) return;
      void regenerateThreadTitle({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId },
      }).then((result) => {
        const toast = titleRegenerationToast([result], messages);
        if (toast) toastManager.add(toast);
      });
    },
  } satisfies ChatShortcutCommands;

  return {
    shortcuts,
    activeBranchMismatchKey,
    // A Stop that went unanswered needs the user; one in progress is the thread's work.
    attentionNow:
      runStop?.state === "unresponsive"
        ? runStopNow
        : (backgroundWorkNow?.userAction ?? childInputNow),
    workNow: runStop?.state === "stopping" ? runStopNow : (backgroundWorkNow?.background ?? null),
    childInputNow,
    childThreadInputs,
    goalNow,
    handleSwitchCheckoutToThreadStable,
    isRestoringThreadBranch,
    onOpenRelatedThread,
    onOpenRelatedThreadStable,
    sendStandaloneCommand,
    setBranchMismatchDismissTick,
    showBranchMismatchBanner,
    threadStatusLine,
  };
}
