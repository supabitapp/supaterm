import { useAtomValue } from "@effect/atom-react";
import {
  cancelEnvironmentSpeechModelDownload,
  downloadEnvironmentSpeechModel,
  getEnvironmentSpeechModels,
  getEnvironmentSpeechStatus,
  getSpeechModelDownloadOutcome,
  prewarmEnvironmentSpeech,
  retriesKeptDictation,
  selectEnvironmentSpeechModel,
  speechModelDownloadErrorDetail,
  type VoiceDraftSnapshot,
  voiceDestinationDisconnected,
  voiceInputBlocksSubmission,
} from "@supaterm/client-runtime/voice-input";
import type {
  EnvironmentPresentation as BaseEnvironmentPresentation,
  PreparedConnection,
} from "@supaterm/client-runtime/connection";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  CLOUD_SPEECH_LABELS,
  type EnvironmentSpeechModel,
  type EnvironmentSpeechStatus,
  type SpeechBenchmarkTier,
} from "@supaterm/contracts/speech";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import { chooseSetupSpeechModel } from "@supaterm/shared/speech";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../components/ui/toast";

import {
  getClientSettings,
  useClientSettings,
  readEnvironmentSettings,
  useClientSettingsHydrated,
} from "../hooks/useSettings";
import { useClientHostEnvironmentId } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
  usePreparedConnection,
} from "../state/session";
import type { OutboxVoice } from "../state/threadOutboxSchema";
import { useAppleSpeechLocales } from "./appleSpeech";
import { prepareVoiceInputCues } from "./voiceInputCues";
import { microphoneWarmth, retainWarmMicrophone } from "./warmMicrophone";
import { preferredSpeechLanguages } from "./preferredSpeechLanguages";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { bindAudioGrant, chooseFirstLocalDestination, useAudioChoice } from "./voiceConsent";
import {
  IDLE_VOICE_STATE,
  presentVoiceOwner,
  SILENT_ACTIVITY,
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
  type VoiceInputSession,
  type VoiceInputTarget,
} from "./voiceInputSession";

/** A product name, shown untranslated. */
export const APPLE_SPEECH_LABEL = "Apple Speech";

const NULL_PRESENTATION_ATOM = Atom.make<BaseEnvironmentPresentation | null>(null);

const INITIAL_SETUP = {
  checking: false,
  open: false,
  step: 0,
  model: null as EnvironmentSpeechModel | null,
  language: null as string | null,
  downloading: false,
  catalogFailed: false,
  error: null as string | null,
};

// Every mounted editor shares one status probe per destination; starting a recording refreshes it.
const statusProbes = new WeakMap<PreparedConnection, Promise<EnvironmentSpeechStatus>>();
function probeSpeechStatus(prepared: PreparedConnection, refresh = false) {
  const cached = refresh ? undefined : statusProbes.get(prepared);
  if (cached) return cached;
  const probe = runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared));
  statusProbes.set(prepared, probe);
  probe.catch(() => {
    if (statusProbes.get(prepared) === probe) statusProbes.delete(prepared);
  });
  return probe;
}

export type SpeechActivity = Pick<VoiceInputSession, "subscribeActivity" | "getActivity">;

const SILENT_SPEECH_ACTIVITY: SpeechActivity = {
  subscribeActivity: () => () => {},
  getActivity: () => SILENT_ACTIVITY,
};

/** Re-renders on every microphone level; a meter alone should subscribe to `activity` directly. */
export function useSpeechActivity(activity: SpeechActivity) {
  return useSyncExternalStore(activity.subscribeActivity, activity.getActivity);
}

type DraftInput = Pick<VoiceDraftSnapshot, "text" | "selection">;

export type VoiceInputPersistentDraft = {
  readonly readStoredText: () => string | null;
  readonly commitStoredText: (text: string) => void;
  readonly open: () => void;
};

type HookInput = {
  /** The draft's own environment. Optional transcript cleanup runs there, never on the audio destination. */
  readonly environmentId: EnvironmentId;
  /** The draft's project: its vocabulary on that environment and its name become recognition hints. */
  readonly projectId?: ProjectId | null | undefined;
  readonly projectName?: string | null | undefined;
  readonly ownerKey: string;
  readonly disabled?: boolean | undefined;
  /** `disabled` may only mean the connection is down, which must not end a recording. */
  readonly disconnected?: boolean | undefined;
  readonly canNavigateToSettings?: boolean | undefined;
  readonly partialText?: boolean | undefined;
  /** False keeps the transcript off the cleanup provider even when cleanup is on; the model test uses it. */
  readonly cleanup?: boolean | undefined;
  readonly allowDraftEdits?: boolean;
  readonly waitForDraft?: VoiceInputTarget["waitForDraft"];
  readonly waitForSubmission?: VoiceInputTarget["waitForSubmission"];
  readonly readDraft: () => DraftInput;
  readonly appendBoundary?: VoiceDraftSnapshot["appendBoundary"];
  readonly commitDraft: (
    text: string,
    selection: { readonly start: number; readonly end: number },
  ) => void;
  /** Names the draft in the indicator shown while a recording's editor is off screen. */
  readonly label?: string | null | undefined;
  /** False while the editor stays mounted out of sight, so the indicator still shows. */
  readonly presented?: boolean | undefined;
  /**
   * A draft that is stored outside its editor keeps recording when the editor shows another
   * owner or unmounts; the transcript lands in the stored draft instead.
   */
  readonly persistentDraft?: VoiceInputPersistentDraft | undefined;
};

export function useVoiceTranscriptionDestination() {
  const gt = useGT();
  const hydrated = useClientSettingsHydrated();
  const { choice, unset } = useAudioChoice();
  const grant = choice === "off" ? null : choice;
  const appleSpeechAvailable = useAppleSpeechLocales().length > 0;
  const device = hydrated && grant?.destination.kind === "device";
  const environmentId =
    hydrated && grant && grant.destination.kind !== "device"
      ? grant.destination.environmentId
      : null;
  const hostId = useClientHostEnvironmentId();
  const localHost = hydrated && unset ? hostId : null;
  const candidateId = localHost ?? environmentId;
  const environmentPresentationAtom =
    candidateId === null
      ? NULL_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(candidateId);
  const environmentLabel = useAtomValue(
    environmentPresentationAtom,
    (presentation) => presentation?.entry.target.label ?? null,
  );
  const disconnected = useAtomValue(environmentPresentationAtom, (presentation) =>
    voiceDestinationDisconnected(presentation?.connection.phase),
  );
  const connection = Option.getOrNull(usePreparedConnection(candidateId));
  const canDictate = useEnvironmentScope(candidateId, AuthOrchestrationOperateScope);
  const localDenied = useEnvironmentScopeDenied(localHost, AuthOrchestrationOperateScope);
  const cloud = grant?.destination.kind === "cloud" ? grant.destination : undefined;
  const provider = cloud?.provider;
  const model = cloud?.provider === "openrouter" ? cloud.model : undefined;
  const supported = useAtomValue(
    environmentPresentationAtom,
    (presentation) =>
      presentation?.serverConfig?.environment.capabilities[
        provider ? "cloudVoiceTranscription" : "voiceTranscription"
      ] === true,
  );
  const prepared = supported && canDictate ? connection : null;
  const firstRunSetup =
    localHost && connection && supported && !localDenied
      ? canDictate
        ? ({ kind: "local", host: localHost } as const)
        : ({ kind: "pending" } as const)
      : ({ kind: "settings" } as const);
  return {
    ...(hydrated && choice === null ? { firstRunSetup } : {}),
    ...(hydrated && grant ? { audioDestination: grant.destination } : {}),
    environmentId,
    ...(device ? { device: true, onDevice: appleSpeechAvailable } : {}),
    ...(provider ? { cloudProvider: provider } : {}),
    ...(model ? { cloudModel: model } : {}),
    grantId: grant?.id ?? null,
    label: !grant
      ? null
      : device
        ? APPLE_SPEECH_LABEL
        : provider && environmentLabel
          ? gt`${{ provider: CLOUD_SPEECH_LABELS[provider] }} via ${{ environment: environmentLabel }}`
          : environmentLabel,
    prepared: grant ? prepared : null,
    // Names the chosen environment while it is out of reach.
    ...(grant && !device && disconnected && environmentLabel !== null
      ? { disconnectedLabel: environmentLabel }
      : {}),
  };
}

export function useEnvironmentSpeechInput(input: HookInput) {
  const m = useStableCallback(useMessages());
  const navigate = useNavigate();
  const destination = useVoiceTranscriptionDestination();
  const prepared = destination.prepared;
  const firstRun = destination.firstRunSetup;
  const canOpenSettings = firstRun?.kind === "settings" && input.canNavigateToSettings !== false;
  const onDevice = destination.onDevice === true;
  const grantId = destination.grantId;
  const cloudProvider = destination.cloudProvider;
  const cloudModel = destination.cloudModel;
  const draftSupportsCleanup = useAtomValue(
    environmentPresentations.presentationAtom(input.environmentId),
    (presentation) => {
      const capabilities = presentation?.serverConfig?.environment.capabilities;
      return Boolean(capabilities?.voiceTranscription || capabilities?.cloudVoiceTranscription);
    },
  );
  const originatingConnection = Option.getOrNull(usePreparedConnection(input.environmentId));
  const canCleanUp = useEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope);
  const cleanupPrepared = canCleanUp && draftSupportsCleanup ? originatingConnection : null;
  const [status, setStatus] = useState<{
    readonly prepared: PreparedConnection;
    readonly value: EnvironmentSpeechStatus | null;
  } | null>(null);
  const [setup, setSetup] = useState(INITIAL_SETUP);
  const [previousDestination, setPreviousDestination] = useState({ prepared, grantId });
  const [previousOwner, setPreviousOwner] = useState({
    key: input.ownerKey,
    disabled: input.disabled,
  });
  if (previousDestination.prepared !== prepared || previousDestination.grantId !== grantId) {
    setPreviousDestination({ prepared, grantId });
    setSetup(INITIAL_SETUP);
  }
  if (previousOwner.key !== input.ownerKey || previousOwner.disabled !== input.disabled) {
    setPreviousOwner({ key: input.ownerKey, disabled: input.disabled });
    setSetup(INITIAL_SETUP);
  }

  const session = useRetainedVoiceInputSession({
    environmentId: destination.environmentId,
    prepared,
    grantId,
    onDevice,
    cloudProvider,
    cloudModel,
  });
  const snapshot = useVoiceInputSessionSnapshot(session);
  const owns = snapshot.target?.ownerKey === input.ownerKey;
  const activity: SpeechActivity = owns && session ? session : SILENT_SPEECH_ACTIVITY;
  const retryingDictation = retriesKeptDictation(
    { state: snapshot.state, ownerKey: snapshot.target?.ownerKey ?? null },
    input.ownerKey,
  );
  const { checking, ...dialog } = setup;
  const state = checking
    ? { ...IDLE_VOICE_STATE, phase: "preparing" as const }
    : owns
      ? snapshot.state
      : IDLE_VOICE_STATE;
  // One microphone: another draft's recording leaves this editor without voice input until it ends.
  const busyElsewhere = !owns && voiceInputBlocksSubmission(snapshot.state);

  const startRequestRef = useRef(0);
  const latestRef = useRef({ input, cleanupPrepared, session });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed props before an async completion can read them through the session
  useLayoutEffect(() => {
    latestRef.current = { input, cleanupPrepared, session };
  });
  const mountedRef = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops this editor's pending setup requests on unmount or when the destination or its connection changes
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startRequestRef.current += 1;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new destination or connection runs the cleanup, which drops setup requests for the old one
  }, [session, prepared]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- release a recording that cannot outlive its editor
  useEffect(() => () => session?.ownerChanged(latestRef.current.input.ownerKey), [session]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tells the global indicator this draft is on screen
  useEffect(
    () => (input.presented === false ? undefined : presentVoiceOwner(input.ownerKey)),
    [input.ownerKey, input.presented],
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- probes the chosen environment's speech status once its connection is available
  useEffect(() => {
    if (!prepared || cloudProvider) return;
    let disposed = false;
    void probeSpeechStatus(prepared)
      .then((value) => {
        if (!disposed) setStatus({ prepared, value });
      })
      .catch(() => {
        if (!disposed) setStatus({ prepared, value: null });
      });
    return () => {
      disposed = true;
    };
  }, [prepared, cloudProvider]);
  const currentStatus = !cloudProvider && status?.prepared === prepared ? status.value : null;
  const setupModelId = setup.model?.id;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- polls download progress while the setup dialog owns an active model download
  useEffect(() => {
    if (!setup.open || !setup.downloading || !prepared || !setupModelId) return;
    let disposed = false;
    let refreshing = false;
    const timer = window.setInterval(() => {
      if (refreshing) return;
      refreshing = true;
      void runEnvironmentSpeech(getEnvironmentSpeechModels(prepared))
        .then((result) => {
          if (disposed) return;
          const model = result.models.find((candidate) => candidate.id === setupModelId) ?? null;
          if (model)
            setSetup((current) => ({
              ...current,
              model: { ...model, recommended: current.model?.recommended ?? false },
            }));
        })
        .catch(() => undefined)
        .finally(() => {
          refreshing = false;
        });
    }, 1_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [prepared, setup.downloading, setup.open, setupModelId]);

  const ended = input.disabled && !input.disconnected;
  const previousOwnerRef = useRef(input.ownerKey);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- abandons a recording that cannot outlive its editor when the draft's owner changes
  useEffect(() => {
    const previous = previousOwnerRef.current;
    if (previous === input.ownerKey && !ended) return;
    previousOwnerRef.current = input.ownerKey;
    startRequestRef.current += 1;
    if (previous !== input.ownerKey) session?.ownerChanged(previous);
    else if (session?.ownerKey === input.ownerKey) session.cancel();
  }, [input.ownerKey, ended, session]);

  const submitAfterDictation = useStableCallback((submit: (text: string) => void) => {
    const current = latestRef.current.input;
    if (state.phase === "preparing") return;
    if (!session || !voiceInputBlocksSubmission(state)) {
      if (!current.disabled) submit(current.readDraft().text);
      return;
    }
    if (current.disabled && !current.disconnected) return;
    session.queueSubmission(current.ownerKey, submit);
  });

  const createTarget = useStableCallback((): VoiceInputTarget => {
    const owner = latestRef.current.input.ownerKey;
    const readContext = () => {
      const current = latestRef.current;
      return {
        environmentId: current.input.environmentId,
        projectName: current.input.projectName ?? null,
        projectWords: resolveProjectSettings(
          readEnvironmentSettings(current.input.environmentId),
          current.input.projectId ?? null,
        ).settings.speechProjectCustomWords,
        clientSettings: getClientSettings(),
        cleanup: current.input.cleanup !== false,
        cleanupPrepared: current.cleanupPrepared,
        partialText: current.input.partialText !== false,
      };
    };
    // Once this editor shows another draft, its environment and cleanup must not see this one.
    const startContext = readContext();
    const persistent = latestRef.current.input.persistentDraft ?? null;
    // Belongs to the editor, not its selection, so it holds after the caret moves or the draft goes off screen.
    const appendBoundary = latestRef.current.input.appendBoundary;
    // While this editor shows the owner, the live editor is the draft; otherwise the stored one.
    const live = () => mountedRef.current && latestRef.current.input.ownerKey === owner;
    return {
      ownerKey: owner,
      label: latestRef.current.input.label ?? null,
      persistent: persistent !== null,
      open: persistent?.open ?? null,
      waitForSubmission: latestRef.current.input.waitForSubmission,
      waitForDraft: (signal) =>
        live() ? latestRef.current.input.waitForDraft?.(signal) : undefined,
      readDraft: () => {
        if (live()) return { ...latestRef.current.input.readDraft(), appendBoundary };
        const text = persistent?.readStoredText();
        return text == null
          ? null
          : { text, selection: { start: text.length, end: text.length }, appendBoundary };
      },
      commitDraft: (text, selection) => {
        if (!live()) {
          persistent?.commitStoredText(text);
          return;
        }
        if (latestRef.current.input.disabled && !latestRef.current.input.disconnected) return;
        latestRef.current.input.commitDraft(text, selection);
      },
      readContext: () => (live() ? readContext() : startContext),
    };
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a remounted editor takes over its draft's running recording so a queued Send still sees the transcript
  useEffect(() => {
    if (session?.ownerKey === input.ownerKey && voiceInputBlocksSubmission(session.state))
      session.adopt(createTarget());
  }, [session, input.ownerKey, createTarget]);

  const downloadSetupModel = useStableCallback(async (modelId: string) => {
    if (!prepared || setup.downloading) return;
    const request = ++startRequestRef.current;
    setSetup((current) => ({ ...current, downloading: true, error: null }));
    try {
      const downloaded = await runEnvironmentSpeech(
        downloadEnvironmentSpeechModel(prepared, modelId),
      );
      if (request !== startRequestRef.current) return;
      const outcome = getSpeechModelDownloadOutcome(downloaded, modelId);
      if (outcome === "needs-selection") {
        try {
          await runEnvironmentSpeech(selectEnvironmentSpeechModel(prepared, modelId));
        } catch {
          if (request !== startRequestRef.current) return;
          setSetup((current) => ({
            ...current,
            downloading: false,
            error: m(
              msg("The model downloaded, but this environment could not select it. Try again."),
            ),
          }));
          return;
        }
      }
      if (request !== startRequestRef.current) return;
      const next = await probeSpeechStatus(prepared, true);
      if (request !== startRequestRef.current) return;
      setStatus({ prepared, value: next });
      const ready =
        outcome !== "incomplete" &&
        next.supported &&
        next.modelId === modelId &&
        next.state !== "missing-model";
      setSetup((current) => ({
        ...current,
        downloading: false,
        step: ready ? 1 : current.step,
        error: ready ? null : m(msg("The model is not ready. Try downloading it again.")),
      }));
    } catch (error) {
      if (request !== startRequestRef.current) return;
      setSetup((current) => ({
        ...current,
        downloading: false,
        error:
          speechModelDownloadErrorDetail(error) ??
          m(
            msg("Could not download the model. Check this environment's connection and try again."),
          ),
      }));
    }
  });

  const loadSetupCatalog = useStableCallback(
    async (
      connection: PreparedConnection,
      selectedModelId: string,
      benchmarkTier: SpeechBenchmarkTier,
      request: number,
    ) => {
      setSetup({ ...INITIAL_SETUP, open: true });
      const catalog = await runEnvironmentSpeech(
        getEnvironmentSpeechModels(connection, true),
      ).catch(() => null);
      if (request !== startRequestRef.current) return;
      const choice = chooseSetupSpeechModel(catalog?.models ?? [], {
        selectedModelId,
        intent: getClientSettings().speechLanguage,
        preferred: preferredSpeechLanguages(),
        benchmarkTier,
      });
      setSetup((current) => ({
        ...current,
        model: choice ? { ...choice.model, recommended: choice.recommended } : null,
        language: choice?.language ?? null,
        catalogFailed: catalog === null,
        error: choice
          ? null
          : catalog
            ? m(
                msg(
                  "No model matches your language. Choose a model or change the language in Voice settings.",
                ),
              )
            : m(msg("Could not load transcription models. Check the connection and try again.")),
      }));
      return choice?.model.id;
    },
  );

  const startGranted = useStableCallback(async (firstGrant?: string) => {
    if (firstGrant && firstGrant !== grantId) return;
    if (!session || voiceInputBlocksSubmission(session.state)) return;
    const request = ++startRequestRef.current;
    const owner = latestRef.current.input.ownerKey;
    if (onDevice || cloudProvider) return session.start(createTarget());
    if (!prepared) return;
    const stillCurrent = () =>
      request === startRequestRef.current &&
      latestRef.current.session === session &&
      latestRef.current.input.ownerKey === owner &&
      !latestRef.current.input.disabled;
    const handleStatus = async (latestStatus: EnvironmentSpeechStatus) => {
      if (!stillCurrent()) return;
      setStatus({ prepared, value: latestStatus });
      if (!latestStatus.supported) {
        setSetup(INITIAL_SETUP);
        session.cancel();
        toastManager.add({
          type: "error",
          title: m(msg("Voice input is not available")),
          description: latestStatus.reason,
        });
      } else if (latestStatus.state === "missing-model") {
        session.cancel();
        const modelId = await loadSetupCatalog(
          prepared,
          latestStatus.modelId,
          latestStatus.benchmarkTier,
          request,
        );
        if (
          firstGrant &&
          modelId &&
          stillCurrent() &&
          readEnvironmentScope(prepared.environmentId, AuthSettingsWriteScope)
        )
          await downloadSetupModel(modelId);
      }
    };

    if (!currentStatus || (currentStatus.supported && currentStatus.state === "missing-model")) {
      setSetup({ ...INITIAL_SETUP, checking: true });
      // Setup must remain usable without opening the microphone.
      const latestStatus = await probeSpeechStatus(prepared, currentStatus !== null).catch(
        (error: unknown) => {
          if (stillCurrent()) {
            setSetup(INITIAL_SETUP);
            toastManager.add({
              type: "error",
              title: m(msg("Could not start voice input")),
              description: error instanceof Error ? error.message : String(error),
            });
          }
          return null;
        },
      );
      if (!stillCurrent() || !latestStatus) return;
      await handleStatus(latestStatus);
      if (!latestStatus.supported || latestStatus.state === "missing-model" || !stillCurrent())
        return;
    }

    setSetup(INITIAL_SETUP);
    await session.start(createTarget(), (latestStatus) => void handleStatus(latestStatus));
  });

  const start = useStableCallback(async () => {
    if (session && voiceInputBlocksSubmission(session.state)) return;
    if (retryingDictation) {
      // Model setup, or choosing another place to transcribe, would discard the recording.
      if (!input.disabled) await session?.start(createTarget());
      return;
    }
    if (destination.disconnectedLabel !== undefined) {
      // Never another machine: that would send audio somewhere the person did not choose.
      // Shown even while disabled: a thread on that same machine disables its composer.
      const notice = toastManager.add({
        id: "voice-destination-disconnected",
        type: "error",
        title: m(msg`${{ environment: destination.disconnectedLabel }} is not connected.`),
        description: m(
          msg("Reconnect it, or choose another place to transcribe in Voice settings."),
        ),
        actionProps: {
          children: m(msg("Voice settings")),
          onClick: () => {
            toastManager.close(notice);
            void navigate({ to: "/settings/voice", hash: "voice-transcription-destination" });
          },
        },
      });
      return;
    }
    if (latestRef.current.input.disabled) return;
    if (setup.downloading) {
      setSetup((current) => ({ ...current, open: true }));
      return;
    }
    // The start cue plays after the microphone opens, outside this gesture.
    prepareVoiceInputCues();
    if (grantId) return startGranted();
    if (firstRun?.kind === "local") {
      const id = flushSync(() => chooseFirstLocalDestination(firstRun.host));
      if (id) return startGranted(id);
    }
    if (canOpenSettings)
      await navigate({ to: "/settings/voice", hash: "voice-transcription-destination" });
  });

  const cancelSetupDownload = useStableCallback(async () => {
    if (!prepared || !setupModelId) return;
    startRequestRef.current += 1;
    setSetup((current) => ({ ...current, open: false, downloading: false }));
    try {
      await runEnvironmentSpeech(cancelEnvironmentSpeechModelDownload(prepared, setupModelId));
    } catch (error) {
      setSetup((current) => ({
        ...current,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  });

  const destinationReady =
    grantId === null
      ? firstRun?.kind === "local" || canOpenSettings
      : onDevice ||
        destination.disconnectedLabel !== undefined ||
        (prepared !== null &&
          (cloudProvider !== undefined ||
            (status?.prepared === prepared && status.value?.supported !== false)));
  const recordable =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof AudioWorkletNode !== "undefined";
  const destinationUsable = destinationReady || voiceInputBlocksSubmission(state);
  const unavailable = !recordable
    ? { reason: m(msg("Voice input needs HTTPS or localhost.")), opensSettings: false }
    : busyElsewhere
      ? { reason: m(msg("Another draft is recording.")), opensSettings: false }
      : destinationUsable || grantId === null
        ? null
        : destination.device
          ? {
              reason: m(msg("Apple Speech is not available on this Mac.")),
              opensSettings: true,
            }
          : currentStatus?.supported === false
            ? { reason: currentStatus.reason, opensSettings: true }
            : prepared === null
              ? {
                  reason: m(msg("Voice input is unavailable until its environment reconnects.")),
                  opensSettings: false,
                }
              : null;
  const available = destinationUsable && !busyElsewhere && recordable;
  const transcriberReady =
    onDevice ||
    (prepared !== null &&
      (cloudProvider !== undefined ||
        (currentStatus?.supported === true && currentStatus.state !== "missing-model")));
  const keepMicrophoneWarm =
    useClientSettings(microphoneWarmth) !== "off" &&
    grantId !== null &&
    transcriberReady &&
    recordable &&
    !input.disabled;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds the shared microphone stream open while this editor can dictate
  useEffect(() => (keepMicrophoneWarm ? retainWarmMicrophone() : undefined), [keepMicrophoneWarm]);
  return {
    available,
    unavailable: grantId === null && !destinationReady ? null : unavailable,
    status: currentStatus,
    transcriptionEnvironmentId: destination.environmentId,
    transcriptionEnvironmentLabel: destination.label,
    /** A press only explains that the chosen machine is not connected; it never records. */
    destinationDisconnected: !retryingDictation && destination.disconnectedLabel !== undefined,
    setup: {
      ...dialog,
      setOpen: (open: boolean) => {
        if (!open && !setup.downloading) startRequestRef.current += 1;
        setSetup((current) => ({ ...current, open }));
      },
      retryCatalog:
        setup.open && setup.catalogFailed && prepared && currentStatus?.supported
          ? () =>
              loadSetupCatalog(
                prepared,
                currentStatus.modelId,
                currentStatus.benchmarkTier,
                ++startRequestRef.current,
              )
          : null,
      download: () => (setupModelId ? downloadSetupModel(setupModelId) : Promise.resolve()),
      cancelDownload: cancelSetupDownload,
      startRecording: async () => {
        setSetup((current) => ({ ...current, open: false }));
        await start();
      },
    },
    state,
    activity,
    recordingStartedAt: owns ? snapshot.recordingStartedAt : null,
    microphone: owns ? snapshot.microphone : null,
    preparing: state.phase === "preparing",
    busyElsewhere,
    blocksSubmission: voiceInputBlocksSubmission(state),
    freezesEditor:
      voiceInputBlocksSubmission(state) &&
      (!input.allowDraftEdits || snapshot.sendPending || state.phase === "sending"),
    start,
    prewarm: useStableCallback(() => {
      if (
        !available ||
        input.disabled ||
        !grantId ||
        !prepared ||
        cloudProvider ||
        state.phase !== "idle"
      )
        return;
      prewarmEnvironmentSpeech(prepared, runEnvironmentSpeech, bindAudioGrant(grantId));
    }),
    submitAfterDictation,
    dismissShownError: () => session?.dismissTransientError(state),
    send: useStableCallback((deliver: (message: OutboxVoice) => Promise<void>) => {
      const audioDestination = destination.audioDestination;
      if (!owns || !session || !audioDestination) return Promise.resolve();
      return session.send(latestRef.current.input.ownerKey, (recording) =>
        deliver({ ...recording, destination: audioDestination }),
      );
    }),
    stop: useStableCallback(() => (owns && session ? session.stop() : Promise.resolve())),
    /** Controls this draft's recording later, even once the editor shows another draft. */
    bindRecording: useStableCallback(() => {
      const owner = latestRef.current.input.ownerKey;
      return {
        stop: () => (session?.ownerKey === owner ? session.stop() : Promise.resolve()),
        cancel: () => {
          if (session?.ownerKey === owner) session.cancel();
        },
      };
    }),
    cancel: useStableCallback(() => {
      startRequestRef.current += 1;
      setSetup(INITIAL_SETUP);
      if (owns) session?.cancel();
    }),
    skipPostProcessing: useStableCallback(() => {
      if (owns) session?.skipPostProcessing();
    }),
  };
}
