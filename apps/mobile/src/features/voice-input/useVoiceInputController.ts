import { StackActions, useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useCallback, useEffect, useLayoutEffect, useRef } from "react";

import {
  retriesKeptDictation,
  voiceInputBlocksSubmission,
  voiceLevelDisplay,
  type VoiceInputState,
} from "@supaterm/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { useVoicePrewarm, useGlobalVoiceInput } from "./VoiceInputProvider";
import { currentVoiceDestination } from "./voiceDestination";
import {
  createVoiceInputTarget,
  type VoiceInputTarget,
  type VoiceInputSession,
  type VoiceMessageRecording,
} from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

type StopIntent = {
  readonly outcome: "submit" | "review";
  readonly ownerKey: string;
  committed: { readonly text: string; readonly selection: ComposerEditorSelection } | null;
};

function isRecordingFor(session: VoiceInputSession, ownerKey: string | null): ownerKey is string {
  return (
    ownerKey !== null &&
    session.ownerKey === ownerKey &&
    session.controller.currentState.phase === "recording"
  );
}

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly readResetGeneration?: VoiceInputTarget["readResetGeneration"];
  readonly waitForDraft?: VoiceInputTarget["waitForDraft"];
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
  readonly onSubmit?: () => void;
  /** A stop for review committed the transcript into the draft. */
  readonly onReviewTranscript?: () => void;
  readonly voiceMessage?: {
    readonly accepts: () => boolean;
    readonly send: (recording: VoiceMessageRecording) => Promise<void>;
  };
}) {
  const global = useGlobalVoiceInput();
  const { session, disconnectedDestination } = global;
  const route = useRoute();
  const navigation = useNavigation();
  const closeInspectorSheet = use(InspectorSheetContext);
  const gt = useGT();
  const latestInput = useRef(input);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed composer input to a ref read by async voice session callbacks
  useLayoutEffect(() => {
    latestInput.current = input;
  });
  const mounted = useRef(true);
  const stopIntent = useRef<StopIntent | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopIntent.current = null;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => {
        stopIntent.current = null;
        session.setOwnerFocused(ownerKey, false);
      };
    }, [input.hidden, input.ownerKey, session]),
  );

  const start = useCallback(() => {
    const captured = latestInput.current;
    const { ownerKey } = captured;
    if (!ownerKey || captured.disabled) return;
    // A voice message waits in the queue for its machine, so only dictation needs it now.
    // A kept recording is retried; choosing another place, as the alert suggests, would discard it.
    if (
      disconnectedDestination !== null &&
      !captured.voiceMessage?.accepts() &&
      !retriesKeptDictation(session.getSnapshot(), ownerKey)
    ) {
      // Never another machine or this device: the person chose where their audio goes.
      const openVoice = () => navigation.navigate("SettingsVoice");
      Dialog.alert(
        gt`${{ environment: disconnectedDestination }} is not connected.`,
        gt`Reconnect it, or choose another place to transcribe in Voice settings.`,
        [
          { text: gt`Cancel`, style: "cancel" },
          {
            text: gt`Voice settings`,
            onPress: () => (closeInspectorSheet ? closeInspectorSheet(openVoice) : openVoice()),
          },
        ],
      );
      return;
    }
    const ownsDraft = () => mounted.current && latestInput.current.ownerKey === ownerKey;
    stopIntent.current = null;

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void session.start({
      ...createVoiceInputTarget(
        ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          if (ownsDraft()) {
            latestInput.current.onChangeSelection(selection);
          }
        },
        () => (ownsDraft() ? latestInput.current : captured).selection,
      ),
      readResetGeneration: captured.readResetGeneration,
      waitForDraft: captured.waitForDraft,
      label: captured.label,
      open: () => {
        const root = rootNavigationRef.getRootState();
        if (!root) return;
        const { routes, index } = root;
        const at = routes.findLastIndex((entry) => {
          if (entry.key === route.key && (entry.params === route.params || ownsDraft()))
            return true;
          if (entry.name === "Issue" && route.name === "Issue") {
            const key = selectedIssueKeyOf(route.params);
            return key !== null && selectedIssueKeyOf(entry.params) === key;
          }
          if (entry.name !== "Thread" || route.name !== "Thread") return false;
          const current = entry.params as ReactNavigation.RootParamList["Thread"];
          const original = route.params as ReactNavigation.RootParamList["Thread"];
          if (isNewTaskDraftKey(ownerKey)) return current?.draft?.draftId === ownerKey;
          return (
            original?.threadId !== undefined &&
            current?.threadId === original.threadId &&
            current.environmentId === original.environmentId
          );
        });
        if (at !== -1) {
          if (at !== index) rootNavigationRef.dispatch(StackActions.pop(index - at));
          return;
        }
        const params =
          route.name === "Thread" && isNewTaskDraftKey(ownerKey)
            ? { draft: { draftId: ownerKey } }
            : route.params;
        rootNavigationRef.dispatch(StackActions.push(route.name, params));
      },
    });
  }, [
    closeInspectorSheet,
    disconnectedDestination,
    gt,
    navigation,
    route.key,
    route.name,
    route.params,
    session,
  ]);
  const owns = global.ownerKey === input.ownerKey;
  const globalNote = !global.ownerFocused && global.state.errorCode === "no-speech";
  const state = owns && !globalNote ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  const isAvailable = isBusy || (global.isAvailable && !global.isBusy);
  const micVisible = isAvailable && !isBusy && input.ownerKey !== null && !input.hidden;
  useVoicePrewarm(micVisible && !input.disabled);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- once the voice session leaves its busy phase, hands the committed transcript to review or submits it while the draft still holds it
  useEffect(() => {
    if (isBusy) return;
    const intent = stopIntent.current;
    stopIntent.current = null;
    const current = latestInput.current;
    if (state.phase !== "idle" || !intent?.committed || intent.ownerKey !== current.ownerKey) {
      return;
    }
    const { committed } = intent;
    if (intent.outcome === "review") {
      current.onChangeSelection(committed.selection);
      current.onReviewTranscript?.();
    } else if (!current.disabled && current.readDraftMessage() === committed.text) {
      current.onSubmit?.();
    }
  }, [isBusy, state.phase]);

  const stopWithIntent = useCallback(
    (outcome: StopIntent["outcome"]) => {
      const ownerKey = latestInput.current.ownerKey;
      if (!isRecordingFor(session, ownerKey)) return;
      const intent: StopIntent = { outcome, ownerKey, committed: null };
      stopIntent.current = intent;
      void session.stop((text, selection) => {
        if (stopIntent.current === intent) intent.committed = { text, selection };
      });
    },
    [session],
  );

  const stopAndSubmit = useCallback(() => {
    const current = latestInput.current;
    if (current.disabled || !isRecordingFor(session, current.ownerKey)) return;
    const { voiceMessage } = current;
    if (voiceMessage?.accepts()) {
      stopIntent.current = null;
      void session.send(voiceMessage.send, currentVoiceDestination());
      return;
    }
    if (current.onSubmit) stopWithIntent("submit");
  }, [session, stopWithIntent]);
  const stop = useCallback(() => stopWithIntent("review"), [stopWithIntent]);
  return {
    isAvailable,
    levelDisplay: voiceLevelDisplay(state.phase, global.draftHadText),
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    isBusy,
    freezesEditor: isBusy && (!input.readResetGeneration || state.phase !== "recording"),
    blocksSubmission: isBusy,
    canSendVoiceMessage: input.voiceMessage?.accepts,
    start,
    /** Sends the kept recording again; undefined when `start` would record a new one. */
    retry: state.hasRetainedRetry && isAvailable && !input.disabled ? start : undefined,
    stop,
    stopAndSubmit,
    dismissShownError: () => session.controller.dismissTransientError(state),
    cancel: global.cancel,
    discard: useCallback(() => session.cancel(input.ownerKey), [session, input.ownerKey]),
  };
}
