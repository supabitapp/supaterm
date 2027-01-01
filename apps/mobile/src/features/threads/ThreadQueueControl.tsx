import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import {
  makeQueuedRunsAtom,
  queuedRunEditBlockedReason,
} from "@supaterm/client-runtime/queued-run-edit";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  isQueuedMessageAlreadyNext,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { queuedSkillRestart } from "@supaterm/client-runtime/state/thread-execution";
import {
  QUEUED_MESSAGE_ALREADY_NEXT,
  queuedRunMoves,
} from "@supaterm/client-runtime/state/thread-workflows";
import { isSlashCommand } from "@supaterm/shared/composerTrigger";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { parseGoalCommand } from "@supaterm/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Reanimated, { FadeOut } from "react-native-reanimated";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Toast } from "../../components/ui/Toast";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useEnvironmentServerConfig, useQuietThreadShell } from "../../state/entities";
import { noteActivitySend } from "../push/subscriptions";
import type { ThreadSwipeAccessibility } from "../home/thread-swipe-actions";
import { useMissingWorkspace } from "./useThreadWorkspace";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  beginQueuedRunEdit,
  isQueuedRunEditSaving,
  useQueuedRunEdit,
  useQueuedRunEditSaving,
} from "../../state/queued-run-edit";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
  buildCancelQueuedRunCommand,
  resolveThreadQueueRowControls,
} from "./threadQueueControlPresentation";
import { ThreadQueueMessage, type QueueMessageAction } from "./ThreadQueueMessage";
import { useMessages, msg, T, useGT } from "gt-react-native";

const QUEUE_ACTION_WIDTH = 76;

type QueueTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

function useThreadQueueWorkflow(target: QueueTarget) {
  const deferredSteering =
    useEnvironmentServerConfig(target.environmentId)?.environment.capabilities.deferredSteering ===
    true;
  return useAtomValue(environmentThreadDetails.queueWorkflowAtom(target, { deferredSteering }));
}

export function ThreadQueueSheet({ route }: StaticScreenProps<QueueTarget>) {
  const m = useMessages();
  const gt = useGT();
  const target = route.params;
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [contentHeight, setContentHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const theme = useUniwindTheme();
  const workflow = useThreadQueueWorkflow(target);
  const movingAtom = environmentThreadDetails.queueMovingAtom(target);
  const moving = useAtomValue(movingAtom);
  const threadShell = useQuietThreadShell(target);
  const workspaceMissing = useMissingWorkspace(threadShell) !== null;
  const threadKey = scopedThreadKey(target.environmentId, target.threadId);
  const editing = useQueuedRunEdit(threadKey);
  const isSavingEdit = useQueuedRunEditSaving(threadKey);
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(target));
  const queuedRuns = workflow?.queuedRuns ?? [];
  const editBlockedReason = queuedRunEditBlockedReason(
    {
      openQuestionCount: pendingRequests?.userInputs.length ?? 0,
      otherEditOpen: editing !== null && queuedRuns.some(({ run }) => run.id !== editing.runId),
    },
    m,
  );
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun, {
    label: "promote queued message",
    reportFailure: false,
  });
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun, "remove queued message");
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun, "reorder queued message");
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue, "resume queue");
  const resumeHeldQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const [resuming, setResuming] = useState(false);
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const [alreadyNextRunId, setAlreadyNextRunId] = useState<RunId | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const busyRef = useRef(false);
  const firstRun = queuedRuns[0]?.run;
  const movesFor = (index: number) => (canOperate ? queuedRunMoves(queuedRuns, index, m) : []);
  const canSendNow = !workspaceMissing && workflow?.canSendNow === true;
  const canSendQueuedMessages =
    canSendNow || (!workspaceMissing && workflow?.canPromoteToSteer === true);
  const showResume = workflow?.isHeld === true && queuedRuns.length > 0;
  const sheetHeight = contentHeight + (showResume ? footerHeight : 0);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- sizes the iOS sheet detent to the measured queue content through navigation options before paint
  useLayoutEffect(() => {
    if (Platform.OS !== "ios" || contentHeight === 0) return;
    navigation.setOptions({
      sheetAllowedDetents: [
        Math.min(0.85, Math.max(0.25, sheetHeight / (windowHeight - insets.top))),
      ],
    });
  }, [contentHeight, insets.top, navigation, sheetHeight, windowHeight]);

  const hadQueuedRuns = useRef(queuedRuns.length > 0);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pops the navigator once the visible queue empties after it had runs
  useEffect(() => {
    if (queuedRuns.length > 0) {
      hadQueuedRuns.current = true;
      return;
    }
    if (hadQueuedRuns.current) navigation.goBack();
  }, [navigation, queuedRuns.length]);

  const act = async (runId: RunId, action: QueueMessageAction) => {
    if (
      !readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope) ||
      appAtomRegistry.get(movingAtom) ||
      busyRef.current
    )
      return;
    const index = queuedRuns.findIndex(({ run }) => run.id === runId);
    if (index < 0) return;
    if (action === "edit") {
      if (editing?.runId === runId) {
        navigation.goBack();
        return;
      }
      if (editBlockedReason !== null || isSavingEdit || isQueuedRunEditSaving(threadKey)) return;
      const entry = queuedRuns[index]!;
      if (entry.context?.guest !== undefined) return;
      void Haptics.selectionAsync();
      beginQueuedRunEdit(
        threadKey,
        {
          runId,
          messageId: entry.messageId,
          originalText: entry.text,
          modelSelection: entry.message?.followsThreadSelection
            ? (appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection
                .thread.modelSelection ?? entry.run.modelSelection)
            : entry.run.modelSelection,
          followsThreadSelection: entry.message?.followsThreadSelection === true,
          existingAttachments: entry.attachments,
          ...(entry.context ? { context: entry.context } : {}),
        },
        makeQueuedRunsAtom({
          threadId: target.threadId,
          snapshot: threadEnvironment.snapshotAtom(target.environmentId),
          detailStatus: environmentThreadDetails.statusAtom(target),
          runs: Atom.make(
            (get) => get(environmentThreadDetails.quietThreadAtom(target))?.projection.runs ?? null,
          ),
        }),
      );
      navigation.goBack();
      return;
    }
    const beforeRunId = movesFor(index).find(({ id }) => id === action)?.beforeRunId;
    if (action !== "steer" && action !== "remove" && beforeRunId === undefined) return;
    if (action === "steer" && workspaceMissing) return;
    busyRef.current = true;
    setBusyRunId(runId);
    setAlreadyNextRunId(null);
    void Haptics.selectionAsync();
    const result =
      beforeRunId !== undefined
        ? await reorder({
            ...target,
            input: { threadId: target.threadId, runId, beforeRunId },
          })
        : action === "remove"
          ? await cancel(buildCancelQueuedRunCommand({ ...target, runId }))
          : workflow?.canSendNow
            ? await resume({ ...target, input: { threadId: target.threadId, runId } })
            : workflow?.activeRun && workflow.canPromoteToSteer
              ? await promote({
                  ...target,
                  input: {
                    threadId: target.threadId,
                    queuedRunId: runId,
                    targetRunId: workflow.activeRun.id,
                  },
                })
              : null;
    busyRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      if (isQueuedMessageAlreadyNext(error)) {
        setAlreadyNextRunId(runId);
        return;
      }
      const restart = queuedSkillRestart(error, workflow?.activeRun, m);
      if (restart) {
        Dialog.confirm({
          title: restart.title,
          message: restart.message,
          confirmText: restart.confirmText,
          cancelText: restart.cancelText,
          onConfirm: async () => {
            if (busyRef.current) return;
            busyRef.current = true;
            setBusyRunId(runId);
            const retry = await promote({
              ...target,
              input: { threadId: target.threadId, queuedRunId: runId, ...restart.input },
            });
            busyRef.current = false;
            setBusyRunId(null);
            if (retry._tag === "Failure" && !isAtomCommandInterrupted(retry)) {
              Dialog.alert(
                m(msg("Could not send queued message")),
                errorDisplayMessage(squashAtomCommandFailure(retry), m) ?? m(msg("Try again.")),
              );
            }
          },
        });
        return;
      }
      Dialog.alert(
        action === "remove"
          ? m(msg("Could not remove the queued message"))
          : beforeRunId !== undefined
            ? m(msg("Could not save the queued message"))
            : m(msg("Could not send queued message")),
        errorDisplayMessage(error, m) ?? m(msg("Try again.")),
      );
    }
  };

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="ios:flex-1 android:shrink android:grow-0"
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      onContentSizeChange={(_, height) => setContentHeight(height)}
      contentContainerClassName="pt-7"
      contentContainerStyle={{ paddingBottom: showResume ? 8 : Math.max(insets.bottom, 16) + 12 }}
    >
      <View className="mb-5 flex-row items-start gap-3 px-5">
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text
              accessibilityRole="header"
              className="shrink text-lg font-supaterm-bold text-foreground"
            >
              {gt({ context: "title of the queued messages sheet" })`Queued`}
            </Text>
            <Text className="text-base tabular-nums text-foreground-muted">
              {queuedRuns.length}
            </Text>
          </View>
          {canOperate ? (
            <Text className="text-sm text-foreground-muted">
              {editBlockedReason ??
                (canSendQueuedMessages
                  ? gt`Tap to edit · Send now or swipe for more`
                  : gt`Tap to edit · Swipe for actions`)}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close message queue`}
          onPress={() => navigation.goBack()}
          className="size-11 items-center justify-center rounded-full bg-subtle active:opacity-70"
        >
          <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </View>
      {firstRun && firstRun.id === alreadyNextRunId && firstRun.queueHeld !== true ? (
        <View className="mb-3 px-5">
          <Toast
            icon="clock"
            message={m(QUEUED_MESSAGE_ALREADY_NEXT.title)}
            description={m(QUEUED_MESSAGE_ALREADY_NEXT.description)}
            onDismiss={() => setAlreadyNextRunId(null)}
          />
        </View>
      ) : null}
      {queuedRuns.length === 0 ? (
        <View className="gap-2 px-5 py-6">
          <Text className="text-center text-base font-supaterm-medium text-foreground">
            <T>Your queue is empty</T>
          </Text>
          <Text className="text-center text-sm text-foreground-muted">
            <T>Messages you queue during a turn will appear here.</T>
          </Text>
        </View>
      ) : null}
      {queuedRuns.map(({ run, text, attachments, context, message }, index) => {
        // The server decides on the agent's text, and a goal command can stop the turn.
        const sentText = { text: message?.text ?? text, attachments };
        const movesCommandFirst = isSlashCommand(sentText) && parseGoalCommand(sentText) === null;
        const controls = resolveThreadQueueRowControls({
          canOperate,
          busy: moving || resuming || busyRunId !== null,
          canPromoteToSteer:
            !workspaceMissing &&
            (workflow?.canPromoteToSteer ?? false) &&
            !queuedRuns[index]!.stopBlocksPromotion &&
            (!queuedRuns[index]!.startsOwnTurn || workflow?.promoteSkipsCompaction === true),
          canSendNow,
          editBlocked: editBlockedReason !== null,
          isEditing: editing?.runId === run.id,
          isSavingEdit,
          isGuestMessage: context?.guest !== undefined,
          text,
        });
        const title =
          controls.displayText.trim() ||
          (attachments.length > 0 ? gt`Attachments` : gt`Queued message`);
        // iOS exposes the menu around the row to VoiceOver, not the row, so both carry the action.
        const removeAccessibility: ThreadSwipeAccessibility = {
          accessibilityActions: controls.canDismiss
            ? [{ name: "remove", label: m(REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL) }]
            : [],
          onAccessibilityAction: ({ nativeEvent }) => {
            if (nativeEvent.actionName === "remove") void act(run.id, "remove");
          },
        };
        return (
          <Reanimated.View
            key={run.id}
            exiting={FadeOut.duration(120)}
            className="flex-row items-center bg-sheet-solid"
          >
            <QueueRowSwipeable
              enabled={busyRunId === null && controls.canDismiss}
              background={theme["--color-sheet-solid"]}
              onRemove={() => void act(run.id, "remove")}
            >
              <View className="mx-5 flex-1 flex-row items-stretch border-b border-border">
                <View className="min-w-0 flex-1">
                  <ThreadQueueMessage
                    environmentId={target.environmentId}
                    title={title}
                    message={message}
                    attachments={attachments}
                    controls={controls}
                    moves={movesFor(index)}
                    canPromoteToSteer={workflow?.canPromoteToSteer ?? false}
                    canSendNow={canSendNow}
                    onAction={(action) => void act(run.id, action)}
                    onPressPreview={setPreviewFile}
                  />
                </View>
                {canSendQueuedMessages ? (
                  <QueueSendButton
                    canSend={controls.canSend}
                    sendsNow={canSendNow}
                    skipsCompaction={workflow?.promoteSkipsCompaction === true}
                    movesCommandFirst={movesCommandFirst}
                    onPress={() => void act(run.id, "steer")}
                  />
                ) : null}
              </View>
            </QueueRowSwipeable>
          </Reanimated.View>
        );
      })}
    </ScrollView>
  );

  return (
    <GestureHandlerRootView
      style={Platform.OS === "ios" ? { flex: 1 } : { maxHeight: windowHeight * 0.85 }}
    >
      <View collapsable={false} className="ios:flex-1 android:shrink bg-sheet-solid">
        {content}
        {showResume ? (
          <View
            onLayout={({ nativeEvent }) => setFooterHeight(nativeEvent.layout.height)}
            className="gap-3 bg-sheet-solid px-5 pt-3"
            style={{ paddingBottom: Math.max(insets.bottom, 16) + 12 }}
          >
            <Text className="text-center text-sm text-foreground-muted">
              <T>Paused after restart</T>
            </Text>
            <Button
              label={resuming ? gt`Resuming…` : gt`Resume queue`}
              tone="primary"
              fullWidth
              loading={resuming}
              disabled={!canOperate || workspaceMissing || moving || resuming || busyRunId !== null}
              onPress={async () => {
                if (
                  !readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope) ||
                  workspaceMissing ||
                  appAtomRegistry.get(movingAtom) ||
                  busyRef.current
                )
                  return;
                busyRef.current = true;
                setResuming(true);
                const result = await resumeHeldQueue({
                  ...target,
                  input: { threadId: target.threadId },
                });
                busyRef.current = false;
                setResuming(false);
                // A usage limit holds the queue until the composer's Resume thread continues the run.
                if (result._tag === "Failure") {
                  if (!isAtomCommandInterrupted(result)) {
                    const error = squashAtomCommandFailure(result);
                    Dialog.alert(
                      gt`Could not resume queue`,
                      errorDisplayMessage(error, m) ?? gt`Try again.`,
                    );
                  }
                  return;
                }
                noteActivitySend(target.environmentId, target.threadId);
              }}
            />
          </View>
        ) : null}
      </View>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </GestureHandlerRootView>
  );
}

function QueueRowSwipeable(props: {
  readonly enabled: boolean;
  readonly background: string;
  readonly onRemove: () => void;
  readonly children: React.ReactNode;
}) {
  const m = useMessages();
  const gt = useGT();
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the open swipeable through its imperative handle when swiping becomes disabled
  useEffect(() => {
    if (!props.enabled) swipeableRef.current?.close();
  }, [props.enabled]);
  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      enabled={props.enabled}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      // The sheet scrolls vertically; a swipe has to be clearly sideways before it
      // takes the gesture.
      failOffsetY={[-12, 12]}
      containerStyle={{ backgroundColor: props.background, flex: 1 }}
      childrenContainerStyle={{ backgroundColor: props.background }}
      onSwipeableClose={() => setOpen(false)}
      onSwipeableOpen={() => setIsOpen(true)}
      onSwipeableClose={() => setIsOpen(false)}
      renderRightActions={() => (
        <View
          className="flex-row"
          accessibilityElementsHidden={!isOpen}
          importantForAccessibility={isOpen ? "auto" : "no-hide-descendants"}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL)}
            disabled={!props.enabled}
            onPress={() => {
              swipeableRef.current?.close();
              props.onRemove();
            }}
            className="min-h-11 items-center justify-center bg-danger active:opacity-70"
            style={{ width: QUEUE_ACTION_WIDTH }}
          >
            <SymbolView name="trash" size={16} tintColorClassName="accent-danger-foreground" />
            <Text className="pt-1 text-2xs font-supaterm-medium text-danger-foreground">
              {gt({ context: "verb, menu action" })`Remove`}
            </Text>
          </Pressable>
        </View>
      )}
    >
      {props.children}
    </ReanimatedSwipeable>
  );
}

function QueueSendButton(props: {
  readonly canSend: boolean;
  readonly sendsNow: boolean;
  readonly skipsCompaction: boolean;
  readonly movesCommandFirst: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Send queued message now`}
      accessibilityHint={
        props.sendsNow
          ? gt`Start a turn with this message`
          : props.skipsCompaction
            ? gt`Skip compaction and send this message`
            : props.movesCommandFirst
              ? gt`Move this command to the front of the queue`
              : gt`Send into the current turn`
      }
      accessibilityState={{ disabled: !props.canSend }}
      disabled={!props.canSend}
      onPress={props.onPress}
      className="min-h-16 items-center justify-center border-l border-border bg-subtle px-2 active:opacity-70"
      style={{ width: QUEUE_ACTION_WIDTH }}
    >
      <SymbolView
        name="arrow.up"
        size={16}
        tintColorClassName={props.canSend ? "accent-primary-text" : "accent-foreground-muted"}
      />
      <Text
        className={
          props.canSend
            ? "pt-1 text-2xs font-supaterm-medium text-primary-text"
            : "pt-1 text-2xs font-supaterm-medium text-foreground-muted"
        }
      >
        <T>Send now</T>
      </Text>
    </Pressable>
  );
}
