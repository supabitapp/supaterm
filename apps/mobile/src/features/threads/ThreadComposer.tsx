import { canQueueVoiceMessage } from "@supaterm/client-runtime/thread-outbox";
import { ComposerFileUploadProgress } from "../../components/AttachmentUploadProgress";
import {
  composerAttachmentImportAtom,
  hasComposerAttachmentImports,
} from "../../state/composerDraftOperations";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  FORK_UNAVAILABLE,
  type ForkLatest,
} from "@supaterm/client-runtime/state/composer-dispatch";
import { rememberComposerDraftSelection } from "../../state/use-composer-drafts";
import { perfProbe } from "../development/perf-probe-hooks";
import { leadingBoundary } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { resolveSideChatCommand } from "@supaterm/client-runtime/state/side-chats";
import { useSideChat } from "./useSideChat";
import type { ComposerTextPaste } from "../../native/SupatermComposerEditor.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import type { ThreadPendingApproval } from "@supaterm/client-runtime/state/thread-requests";
import { skillReloadRefresh } from "@supaterm/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@supaterm/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@supaterm/client-runtime/text-paste";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, MessageId, RunId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2PromptSuggestion } from "@supaterm/contracts/orchestrationV2";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@supaterm/contracts/chatAttachment";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { UsageLimitsReport } from "@supaterm/contracts/providerUsageLimits";
import type { ServerConfig as SupatermServerConfig } from "@supaterm/contracts/server";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@supaterm/shared/usageLimits";
import { isForkComposerCommand, parseCaptainCommand } from "@supaterm/shared/composerTrigger";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import * as Haptics from "expo-haptics";
import { Keyboard, Platform, View } from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  type DerivedValue,
} from "react-native-reanimated";
import {
  COMPOSER_LAYOUT_TRANSITION,
  COMPOSER_TRANSITION_DURATION_MS,
} from "../../components/composerLayoutTransition";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  type ComposerDraftInsertion,
  captureComposerDraftInsertion,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  insertComposerDraftText,
  sameComposerDraftContent,
  setComposerDraftText,
  composerContextImportsAtom,
  waitForComposerContextImport,
  getComposerDraftAfterSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
} from "../../state/use-composer-drafts";
import { useDraftSender } from "../../state/composerDraftSend";
import { keptQueuedEditAttachments, type QueuedRunEdit } from "../../state/queued-run-edit";
import {
  composerContextSendBlockReason,
  type ComposerDocumentAttachment,
} from "../../lib/composerContext";
import { useProject, useProjects, useVisibleThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAddSecretSheet } from "./ComposerAddSecretSheet";
import { useSecurePastedKeys } from "./useSecurePastedKeys";
import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
  ComposerImageStack,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { ComposerSurface, useCompactComposerMetrics } from "../../components/ComposerSurface";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { fileRoutePathSegments } from "../files/filePath";
import { ComposerActionButton, ComposerToolbarRow } from "../../components/ComposerToolbar";
import {
  composerStripAttachments,
  isComposerImageAttachment,
  type DraftComposerFileAttachment,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { useComposerTextRole, type ScaledTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { ComposerSpeedToggle } from "../../components/ComposerSpeedToggle";
import { rememberModelOptions } from "../../state/use-model-option-memory";
import { useComposerEffortPicker } from "./ComposerEffortPicker";
import { ComposerModelControl } from "./ComposerModelControl";
import { Menu } from "../../components/ui/Menu";
import {
  composerRunsDraftLocally,
  type ActiveTurnComposerAction,
} from "@supaterm/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ATTACHMENT_GAP, EDITOR_MIN_HEIGHT, composerLayout } from "./composerLayout";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerSuggestionChip } from "./ComposerSuggestionChip";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@supaterm/client-runtime/composerThreadItems";
import { supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import {
  ComposerDictationSession,
  ComposerDictationError,
  ComposerDictationButton,
  ComposerDictationToolbar,
  composerDictationToolbarHeight,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import type { VoiceMessageRecording } from "../voice-input/voiceInputSession";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";
import { msg, T, useGT, useMessages } from "gt-react-native";

export const COMPOSER_COLLAPSED_CHROME = 60;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];
const INLINE_EDITOR_HEIGHT = 36;
const DICTATION_EDITOR_HEIGHT = 48;
const COLLAPSED_EDITOR_DEFAULT_INSET = 6;
// iOS puts line-height slack above glyphs. DM Sans's lowercase midline is
// descender (0.31em) + half x-height (0.504em) above the line bottom.
const LOWERCASE_MIDLINE_EM = 0.562;

function lowercaseMidline(text: ScaledTextRole): number {
  return text.lineHeight - LOWERCASE_MIDLINE_EM * text.fontSize;
}

function collapsedEditorInset(text: ScaledTextRole): number {
  const shift = lowercaseMidline(text) - lowercaseMidline(MOBILE_TYPOGRAPHY.body);
  return Math.max(0, Math.round(COLLAPSED_EDITOR_DEFAULT_INSET - shift));
}

const EXPANDED_VERTICAL_PADDING = 40;
const EDITOR_VERTICAL_PADDING = 4;
export const COMPOSER_EXPANDED_CHROME =
  EDITOR_MIN_HEIGHT + composerDictationToolbarHeight(false) + EXPANDED_VERTICAL_PADDING;

export interface ThreadComposerProps {
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  /** The predicted next prompt. */
  readonly suggestedPrompt?: OrchestrationV2PromptSuggestion;
  /** Stays mounted without a suggestion, so its measured height falls to 0. */
  readonly suggestionSlot: ComponentProps<typeof Animated.View>;
  readonly backdropStyle: ComponentProps<typeof Animated.View>["style"];
  readonly contentMaxWidth?: number;
  readonly commandMenuMaxHeight: DerivedValue<number>;
  readonly commandMenuRoom: number;
  readonly draftRoom: number | null;
  readonly bottomInset?: number;
  readonly connectionState: RemoteClientConnectionState;
  readonly environmentLabel: string | null;
  readonly selectedThread: EnvironmentThreadShell;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly hasCompactableConversation: boolean;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  readonly onFreshSession?: () => void;
  /** Forks the thread; absent where `/fork` is unavailable. */
  readonly onForkLatest?: ForkLatest;
  readonly handlesFork?: boolean;
  /** Makes this thread or draft a captain; absent where `/captain` is unavailable. */
  readonly onBecomeCaptain?: (() => void) | undefined;
  readonly serverConfig: SupatermServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  /** Sending declines these approvals and redirects the agent. */
  readonly approvalsToDecline?: ReadonlyArray<Pick<ThreadPendingApproval, "requestId">> | undefined;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  /** The thread is still being created; sends queue behind its creation. */
  readonly awaitingCreation: boolean;
  /** A new thread's draft: it has no server thread yet, so thread-scoped commands are hidden. */
  readonly isDraft?: boolean;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly onSendVoiceMessage?: (recording: VoiceMessageRecording) => Promise<void>;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => Promise<MessageId | null>;
  readonly onShowUsageLimits: (report: UsageLimitsReport | null) => void;
  readonly canSwitchProvider: boolean;
  readonly onUpdateModelSelection: (modelSelection: ModelSelection) => void;
  readonly onExpandedChange?: (expanded: boolean) => void;
  readonly onSettingsKeyboardHold: (held: boolean) => void;
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
  readonly onComposerMenuChange?: (menu: "command" | "effort" | null) => void;
}

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { presentation } = props;
  const button = (
    <ComposerActionButton
      size={props.size}
      accessibilityLabel={props.accessibilityLabel}
      icon={presentation.icon}
      variant="primary"
      disabled={props.disabled}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        props.onSend();
      }}
    />
  );
  if (!presentation.offersFollowUpChoice || presentation.action === null || props.disabled) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <Menu
      accessibilityLabel={gt`Choose how to send this message`}
      shouldOpenOnLongPress
      preservesKeyboard
      onOpenMenu={() => {
        if (Platform.OS === "ios") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      }}
      actions={actions.map((action) => ({
        id: action,
        title: m(FOLLOW_UP_ACTION_LABEL[action]),
        subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        props.onSend(nativeEvent.event as ActiveTurnComposerAction);
      }}
    >
      {button}
    </Menu>
  );
}

function focusComposerEditor(editorRef: RefObject<ComposerEditorHandle | null>) {
  editorRef.current?.focus();
}

/** Space below the composer pill, inside the bottom inset it is given. */
export const THREAD_COMPOSER_BOTTOM_GUTTER = 6;

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const projects = useProjects();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const acceptedSuggestionRef = useRef<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onKeyboardHold: props.onSettingsKeyboardHold,
    onPresent: (page) => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      const params = props.isDraft
        ? undefined
        : ({
            environmentId: props.environmentId,
            threadId: props.selectedThread.id,
            draftKey: composerDraftKey,
          } satisfies ExistingThreadSettingsRouteParams);
      const route =
        page === "reasoning"
          ? "ThreadReasoningSheet"
          : props.isDraft
            ? "NewTaskThreadSettings"
            : "ThreadSettingsSheet";
      navigation.dispatch(StackActions.push(route, params));
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());
  const { onExpandedChange } = props;

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const {
    text: draftMessage,
    triagePrompt,
    attachments: draftAttachments,
    context: draftContext,
  } = useComposerDraft(composerDraftKey);
  const queuedEdit = props.queuedEdit ?? null;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    draftMessage.trim().length > 0 ||
    draftAttachments.length > 0 ||
    queuedEditAttachments.length > 0;
  const showStopAction = !hasContent && props.canStopThread && queuedEdit === null;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !showStopAction && queuedEdit === null && onResumeQueue !== null;
  const suggestedPrompt = props.suggestedPrompt?.text ?? null;
  const expandedEditorWidth = useRef(0);
  const [measuredSuggestion, setMeasuredSuggestion] = useState<{
    runId: RunId;
    height: number;
  } | null>(null);
  const showSuggestionAction = !hasContent && queuedEdit === null && suggestedPrompt !== null;
  const offersSuggestedPrompt =
    draftMessage.length === 0 && queuedEdit === null && suggestedPrompt !== null;
  const applySuggestedPrompt = () => {
    if (suggestedPrompt === null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    props.onChangeDraftMessage(suggestedPrompt);
  };
  const pressSuggestedPrompt = () => {
    if (suggestedPrompt === null) return;
    applySuggestedPrompt();
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelection({
        start: suggestedPrompt.length,
        end: suggestedPrompt.length,
      });
    });
  };
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const importingAttachments = useAtomValue(composerAttachmentImportAtom(composerDraftKey));
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const stripAttachments = composerStripAttachments(
    draftAttachments,
    (attachment) => uploadStates[composerAttachmentUploadKey(props.environmentId, attachment.id)],
  );
  const uploadConnected = props.connectionState === "connected" && props.serverConfig !== null;
  const attachmentsUploading =
    uploadConnected &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const sideChat = useSideChat(props.environmentId, props.isDraft ? null : props.selectedThread);
  const currentModelSelection = props.selectedThread.modelSelection;
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      props.serverConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus = (() => {
    if (!props.serverConfig) return null;
    return (
      props.serverConfig.providers.find(
        (p) => p.instanceId === props.selectedThread.modelSelection.instanceId,
      ) ?? null
    );
  })();
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      draftKey: composerDraftKey,
    });
  };
  const { onSendMessage, onSendVoiceMessage, onChangeDraftMessage, onShowUsageLimits } = props;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    queuedEdit === null &&
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      selectedProviderStatus.instanceId,
      currentModelSelection.model,
    );
  // Saving a queued edit declines nothing.
  const approvalsToDecline = (queuedEdit === null ? props.approvalsToDecline : undefined) ?? [];
  const sendAfterDictation = useRef<(() => void) | null>(null);
  const handlesFork = queuedEdit === null && props.handlesFork === true;
  const draftRunsLocally = composerRunsDraftLocally({
    text: draftMessage,
    holdsOnlyText: draftAttachments.length === 0,
    // A side-chat command starts a side chat; it never queues or steers the running turn.
    sideChat: sideChat.disabledReason === null,
    usageLimits: usageLimitsOffered,
    codexFeedback: selectedProviderStatus?.driver === "codex",
    freshSession: props.onFreshSession !== undefined && draftContext === undefined,
    fork: handlesFork && draftContext === undefined,
    captain: props.onBecomeCaptain !== undefined && draftContext === undefined,
  });
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: props.activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally &&
        (props.connectionState !== "connected" ||
          props.queueCount > 0 ||
          attachmentsUploading ||
          props.awaitingCreation),
    },
    messages,
  );
  const sendLabel = sendPresentation.label;
  const openUsageLimits = () => {
    const report = collectProviderUsageLimits(
      currentModelSelection.instanceId,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      Date.now(),
      currentModelSelection.model,
    );
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  };

  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const mayStorePastedSecret = useAtomValue(
    serverEnvironment.storePastedSecret.permissionAtom(props.environmentId),
  );
  const canAddSecret = props.canOperateThread && mayStorePastedSecret && supportsPastedSecretFiles;
  const offerToSecurePastedKeys = useSecurePastedKeys({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    draftKey: composerDraftKey,
    canStore: canAddSecret,
    canFill: props.canOperateThread,
  });
  const [addingSecret, setAddingSecret] = useState<{
    readonly target: ComposerDraftInsertion;
    readonly takenNames: readonly string[];
  } | null>(null);
  // A caret, never a selection: edits made while the sheet is open must not be replaced.
  const openAddSecret = (target: ComposerDraftInsertion) =>
    setAddingSecret({
      target: { ...target, end: target.start },
      takenNames: pastedSecretReferenceFiles(target.text).map((ref) => ref.name),
    });
  const insertSecretReference = (reference: string) => {
    const target = addingSecret?.target;
    if (!target) return;
    const prefix = leadingBoundary(target.text, target.start);
    const suffix = /^\s/u.test(target.text.slice(target.start)) ? "" : " ";
    insertComposerDraftText(composerDraftKey, `${prefix}${reference}${suffix}`, target);
  };
  const mentionableEnvironments = useMentionableEnvironments();
  const composerMenu = useComposerCommandMenu({
    projects,
    draftMessage: draftMessage,
    ownerKey: composerDraftKey,
    environmentId: props.environmentId,
    threadShells: useVisibleThreadShells(draftMessage.includes("@")),
    environments: supportsPeerLinks(props.serverConfig) ? mentionableEnvironments : NO_MACHINES,
    linkedEnvironments: useLinkedEnvironments(props.environmentId),
    currentThreadId: props.selectedThread.id,
    projectCwd: props.projectCwd,
    pullRequestProjectId: props.serverConfig != null ? (project?.id ?? null) : null,
    pullRequestRepository: project?.repositoryIdentity?.displayName ?? null,
    threadPullRequests: props.selectedThread.pullRequests,
    serverConfig: props.serverConfig,
    projectId: props.selectedThread.projectId,
    selectedProviderStatus,
    hasThread: !props.isDraft,
    hasCompactableConversation: props.hasCompactableConversation,
    offersSideChat: sideChat.disabledReason === null,
    onChangeDraftMessage: props.onChangeDraftMessage,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits:
      usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined,
    onOpenModelPicker: settingsSheetPresentation.openModels,
    ...(props.onFreshSession === undefined ? {} : { onFreshSession: props.onFreshSession }),
    onBecomeCaptain: props.onBecomeCaptain,
    onForkLatest:
      props.onForkLatest &&
      (async (consume) => props.onForkLatest?.(() => !nativePasteSubmit.isPending() && consume())),
    ...(canAddSecret ? { onAddSecret: openAddSecret } : {}),
  });
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: props.environmentId,
      attachments: draftAttachments,
      connected: props.connectionState === "connected",
      serverConfig: props.serverConfig,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const composerLocked = props.interactionLocked === true || queuedEdit?.saving === true;
  const voiceInput = useVoiceInputController({
    disabled: composerLocked,
    readResetGeneration,
    waitForDraft: (signal) => waitForComposerContextImport(composerDraftKey, signal),
    ownerKey: composerDraftKey,
    label: props.selectedThread.title || gt`Untitled thread`,
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: composerMenu.selection,
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: composerMenu.onSelectionChange,
    onSubmit: () => sendAfterDictation.current?.(),
    onReviewTranscript: () => focusComposerEditor(inputRef),
    ...(onSendVoiceMessage && queuedEdit === null
      ? {
          voiceMessage: {
            accepts: () => {
              const draft = getComposerDraftSnapshot(composerDraftKey);
              return (
                draftReady &&
                !(props.connectionState === "connected" && operateDenied) &&
                props.interactionLocked !== true &&
                pendingNativeImageCount === 0 &&
                !hasComposerAttachmentImports(composerDraftKey) &&
                (props.onBecomeCaptain === undefined || parseCaptainCommand(draft.text) === null) &&
                canQueueVoiceMessage({
                  text: draft.text,
                  attachments: draft.attachments,
                }) &&
                composerContextSendBlockReason(draft.context, messages) === null
              );
            },
            send: onSendVoiceMessage,
          },
        }
      : {}),
  });
  const readOnly = composerLocked || voiceInput.freezesEditor;
  const isSubmissionLocked = composerLocked || voiceInput.blocksSubmission;
  const nativePasteSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked,
    approvals: approvalsToDecline,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => {
      if (canSend) void handleSend(followUp);
    },
  });
  const { pendingImages: pendingNativeImageCount, pendingText: pendingPastedTextAttachmentCount } =
    nativePasteSubmit;
  const preparingAttachments =
    importingAttachments || pendingNativeImageCount > 0 || pendingPastedTextAttachmentCount > 0;
  const showUploadProgress = !uploadConnected || (attachmentsUploading && !operateDenied);
  const thumbnailConnection = showUploadProgress ? uploadConnected : undefined;
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    props.sendBlockedReason ??
    (pendingPastedTextAttachmentCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  const draftReady =
    !contextImports[composerDraftKey] && sendBlockedReason === null && !modelUnavailable;
  const canSubmitDraft =
    (props.canOperateThread || props.connectionState !== "connected") && draftReady;
  const sendsVoiceMessage = voiceInput.canSendVoiceMessage?.() ?? false;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isExpanded =
    Boolean(triagePrompt) ||
    isVoiceInputPresented ||
    isFocused ||
    settingsSheetPresentation.keepsComposerExpanded;
  const compactMetrics = useCompactComposerMetrics();
  const rowControlSize = compactMetrics.large && !isExpanded ? "large" : "regular";
  const compactSurfaceInset = compactMetrics.inset;

  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const canSend = canSubmitDraft && hasContent && !isSubmissionLocked;
  useDraftSender(
    composerDraftKey,
    canSubmitDraft && !isSubmissionLocked && !props.hidden
      ? nativePasteSubmit.sendAfterCommit
      : null,
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reports the composer's expanded state to the host screen, which lays out its chrome around it
  useEffect(() => {
    onExpandedChange?.(isExpanded);
  }, [isExpanded, onExpandedChange]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels a pending sheet presentation or focus restore when the composer unmounts
  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const commandMenuTrigger =
    !isSubmissionLocked &&
    composerMenu.trigger &&
    (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request")
      ? composerMenu.trigger
      : null;
  const isCommandMenuOpen = commandMenuTrigger !== null;
  const {
    attachments: attachmentLayout,
    attachmentSize,
    editorMinHeight,
    editorMaxHeight,
  } = composerLayout({
    expanded: isExpanded,
    commandMenuRoom: isCommandMenuOpen ? props.commandMenuRoom : null,
    draftRoom: props.draftRoom,
    hasAttachments: stripAttachments.length > 0 || pendingNativeImageCount > 0,
    canStackImages:
      pendingNativeImageCount === 0 &&
      attachmentBlockReason === null &&
      stripAttachments.every(isComposerImageAttachment),
  });
  const dictationInset = Math.max(
    0,
    Math.round((DICTATION_EDITOR_HEIGHT - bodyText.lineHeight) / 2),
  );
  const baseEditorHeight = isVoiceInputPresented ? DICTATION_EDITOR_HEIGHT : editorMinHeight;
  const editorPadding = isVoiceInputPresented ? dictationInset : EDITOR_VERTICAL_PADDING;
  const minEditorHeight =
    measuredSuggestion &&
    measuredSuggestion.runId === props.suggestedPrompt?.runId &&
    (isVoiceInputPresented ? offersSuggestedPrompt : !queuedEdit)
      ? Math.min(
          editorMaxHeight,
          Math.max(baseEditorHeight, measuredSuggestion.height + 2 * editorPadding),
        )
      : baseEditorHeight;
  const visibleThumbnails =
    attachmentLayout === "inline"
      ? stripAttachments.slice(0, 3)
      : attachmentLayout === "stack"
        ? stripAttachments.slice(0, 1)
        : stripAttachments;
  const otherAttachments = showUploadProgress
    ? draftAttachments.filter((attachment) => !visibleThumbnails.includes(attachment))
    : [];
  const dictationError =
    voiceInput.state.phase === "error" &&
    (!isCommandMenuOpen || voiceInput.state.errorCode !== "no-speech") ? (
      <ComposerDictationError
        floating={!isCommandMenuOpen}
        error={voiceInput.state.error}
        code={voiceInput.state.errorCode}
        onRetry={voiceInput.retry}
        onDismiss={voiceInput.cancel}
      />
    ) : null;
  const showSuggestionChip =
    offersSuggestedPrompt &&
    !hasContent &&
    !preparingAttachments &&
    !isExpanded &&
    !showStopAction &&
    !showResumeAction &&
    dictationError === null;
  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(source, composerImageGallery(draftAttachments)),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) focusComposerEditor(inputRef);
      }, 100);
    }
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    settingsSheetPresentation.onEditorFocusChange(true);
    onExpandedChange?.(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    if (!settingsSheetPresentation.keepsComposerExpanded) {
      onExpandedChange?.(false);
    }
    onEditorFocusChange?.(false);
  };
  const fillSuggestion = (text: string) => {
    onChangeDraftMessage(text);
    composerMenu.onSelectionChange({ start: text.length, end: text.length });
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction, suggestion?: string) => {
    const message = suggestion ?? draftMessage;
    if (isSubmissionLocked || sendBlockedReason !== null) return;
    // Sending now would leave a still-converting pasted image out of the turn, so wait for it.
    if (nativePasteSubmit.deferSend(followUp, approvalsToDecline)) return;
    if (usageLimitsOffered && isUsageLimitsCommand(message) && draftAttachments.length === 0) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    const sideChatCommand = resolveSideChatCommand(message, sideChat.disabledReason);
    if (sideChatCommand.kind === "refuse") {
      Dialog.alert(gt`Side chat not started`, sideChatCommand.reason);
      return;
    }
    if (sideChatCommand.kind === "start") {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      const carriesContent =
        draft.attachments.length > 0 || (draft.context?.records.length ?? 0) > 0;
      const sent = await sideChat.send(
        sideChatCommand.prompt,
        carriesContent ? { attachments: draft.attachments, context: draft.context } : undefined,
      );
      if (!sent) return;
      voiceInput.dismissShownError();
      // The parent keeps its draft until the outbox holds the message; edits made since stay.
      if (sameComposerDraftContent(getComposerDraftSnapshot(composerDraftKey), draft)) {
        clearComposerDraftContent(composerDraftKey);
      }
      return;
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    await inputRef.current?.flushPendingInput();
    if (suggestion !== undefined) {
      // Written after the flush, which would put the editor's still-empty text back over it.
      if (getComposerDraftSnapshot(composerDraftKey).text.length > 0) {
        inFlightThreadIdsRef.current.delete(threadKey);
        return;
      }
      fillSuggestion(suggestion);
    }
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    if (
      handlesFork &&
      isForkComposerCommand(draftAtSend.text) &&
      draftAtSend.attachments.length === 0 &&
      draftAtSend.context === undefined
    ) {
      inFlightThreadIdsRef.current.delete(threadKey);
      if (!props.onForkLatest) {
        Dialog.alert(messages(FORK_UNAVAILABLE));
        return;
      }
      await props.onForkLatest(() => {
        const draft = getComposerDraftSnapshot(composerDraftKey);
        if (
          nativePasteSubmit.isPending() ||
          appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey] ||
          draft.text !== draftAtSend.text ||
          draft.attachments.length > 0 ||
          draft.context !== undefined
        )
          return false;
        clearComposerDraftContent(composerDraftKey);
        return true;
      });
      return;
    }
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        !nativePasteSubmit.isPending() &&
        draft.text === draftAtSend.text &&
        draft.attachments.length === draftAtSend.attachments.length &&
        draft.attachments.every(
          (attachment, index) => attachment.id === draftAtSend.attachments[index]?.id,
        )
      );
    };
    const sent = await onSendMessage(followUp, stillSendable).finally(() => {
      inFlightThreadIdsRef.current.delete(threadKey);
    });
    if (sent === null) return;
    voiceInput.dismissShownError();
    const refresh = skillReloadRefresh({
      prompt: draftAtSend.text,
      environmentId: props.environmentId,
      instanceId: currentModelSelection.instanceId,
      cwd: props.projectCwd,
    });
    if (refresh) void refreshProviders(refresh);
  };

  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(props.serverConfig, props.projectCwd),
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const providerOptionDescriptors = resolveProviderOptionDescriptors({
    capabilities: currentModelOption?.capabilities,
    selections: currentModelSelection.options,
  });
  const {
    anchor: effortAnchor,
    trigger: effortTrigger,
    panel: effortPanel,
    submit: submitEffort,
    open: openEffort,
  } = useComposerEffortPicker({
    owner: props.hidden || !isExpanded ? null : composerDraftKey,
    descriptors: providerOptionDescriptors,
    model: currentModelSelection,
    reportedModel: props.reportedModelSelection ?? null,
    prompt: draftMessage,
    maxHeight: props.commandMenuMaxHeight,
    openSheet: settingsSheetPresentation.openReasoning,
    onSelect: (selection) => {
      if (!props.isDraft) rememberModelOptions(selection);
      props.onUpdateModelSelection(selection);
    },
  });
  const { onComposerMenuChange } = props;
  const menu = effortPanel ? "effort" : isCommandMenuOpen ? "command" : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the host hides obscured controls until the menu closes or unmounts
  useEffect(() => {
    if (!menu) return;
    onComposerMenuChange?.(menu);
    return () => onComposerMenuChange?.(null);
  }, [menu, onComposerMenuChange]);
  const { onDismissed: onSettingsSheetDismissed, openModels: openSettings } =
    settingsSheetPresentation;

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    onSettingsSheetDismissed();
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to the native stack's finishTransitioning event to restore the keyboard after a sheet dismisses
  useEffect(
    () =>
      // UIKit's completion callback for the sheet dismissal, surfaced by the
      // native-stack patch. This is when the queued keyboard restore runs.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  const startDictation = () => {
    voiceInput.start();
  };
  const draftAction = (
    <View
      className="shrink-0 flex-row items-center justify-end"
      style={isExpanded && voiceInput.isAvailable ? { minWidth: 88 } : undefined}
    >
      <ComposerDictationButton
        ref={dictationStartRef}
        size={rowControlSize}
        state={voiceInput.state}
        isAvailable={voiceInput.isAvailable}
        disabled={isSubmissionLocked}
        onStart={startDictation}
        onCancel={voiceInput.cancel}
      />
      {showStopAction ? (
        <ComposerActionButton
          size={rowControlSize}
          accessibilityLabel={gt`Stop agent`}
          disabled={!props.canOperateThread}
          icon="stop.fill"
          variant="danger"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            props.onStopThread();
          }}
        />
      ) : showResumeAction ? (
        <ComposerActionButton
          size={rowControlSize}
          accessibilityLabel={gt`Resume thread`}
          disabled={resumingQueue || !props.canOperateThread}
          icon="play"
          variant="primary"
          onPress={() => {
            void handleResumeQueue();
          }}
        />
      ) : showSuggestionAction && isExpanded ? (
        <ComposerActionButton
          size={rowControlSize}
          accessibilityLabel={gt`Use suggested prompt`}
          disabled={isSubmissionLocked}
          icon="text.bubble"
          variant="primary"
          onPress={pressSuggestedPrompt}
        />
      ) : hasContent || (!voiceInput.isAvailable && !showSuggestionChip) ? (
        <SendActionButton
          size={rowControlSize}
          accessibilityLabel={sendBlockedReason ?? sendLabel}
          presentation={sendPresentation}
          disabled={!canSend}
          onSend={handleSend}
        />
      ) : null}
    </View>
  );

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      // The backdrop takes the touches instead, so they pass through wherever it does not reach.
      pointerEvents="box-none"
      className="px-[12px]"
      style={{
        paddingTop: isExpanded ? 8 : 6,
        paddingBottom: (props.bottomInset ?? 0) + (isExpanded ? 8 : THREAD_COMPOSER_BOTTOM_GUTTER),
      }}
    >
      {/* The backdrop gradient lives on a plain View: Reanimated's Animated.View
          silently drops experimental_backgroundImage on Android, which left this
          strip fully transparent and the feed text legible through the composer. */}
      <Animated.View className="absolute inset-x-0 bottom-0" style={props.backdropStyle}>
        <View
          className={
            Platform.OS === "android"
              ? "flex-1"
              : isCommandMenuOpen
                ? "flex-1 bg-screen"
                : "flex-1 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
          }
          style={
            Platform.OS === "android"
              ? { backgroundColor: themeColorWithAlpha(composerPanel, 1) }
              : undefined
          }
        />
      </Animated.View>
      <Animated.View
        {...props.suggestionSlot}
        className="w-full self-center"
        style={[{ maxWidth: props.contentMaxWidth }, props.suggestionSlot.style]}
      >
        {showSuggestionChip ? (
          <ComposerSuggestionChip
            suggestion={suggestedPrompt}
            sendLabel={sendLabel}
            sendBlockedReason={sendBlockedReason}
            editDisabled={isSubmissionLocked}
            sendDisabled={isSubmissionLocked || !canSubmitDraft}
            onEdit={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              fillSuggestion(suggestedPrompt);
            }}
            onSend={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void handleSend(undefined, suggestedPrompt);
            }}
          />
        ) : null}
      </Animated.View>
      {/* The dock animates its top as the chip comes and goes. The same transition here cancels
          that out; without it Send jumps up under a finger still on the chip. */}
      <Animated.View
        ref={effortAnchor}
        collapsable={false}
        className="relative w-full self-center"
        layout={COMPOSER_LAYOUT_TRANSITION}
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {effortPanel ??
          (commandMenuTrigger ? (
            <ComposerPopoverAnchor>
              <ComposerCommandPopover
                maxHeight={props.commandMenuMaxHeight}
                items={composerMenu.items}
                triggerKind={commandMenuTrigger.kind}
                isLoading={composerMenu.isLoading}
                error={composerMenu.error}
                onSelect={composerMenu.onSelect}
              />
            </ComposerPopoverAnchor>
          ) : null)}

        {selectedProviderStatus?.compatibilityAdvisory?.message &&
        (selectedProviderStatus.compatibilityAdvisory.status === "unsupported" ||
          selectedProviderStatus.compatibilityAdvisory.status === "broken") ? (
          <Text
            accessibilityRole={
              selectedProviderStatus.compatibilityAdvisory.status === "broken" ? "alert" : undefined
            }
            accessibilityLiveRegion={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "assertive"
                : "polite"
            }
            className={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "bg-danger px-3 py-2 text-xs text-danger-foreground"
                : "px-3 py-2 text-xs text-foreground"
            }
          >
            {selectedProviderStatus.compatibilityAdvisory.message}
          </Text>
        ) : null}
        {dictationError && !isCommandMenuOpen && !effortPanel ? (
          <ComposerPopoverAnchor passthrough={voiceInput.state.errorCode === "no-speech"}>
            {dictationError}
          </ComposerPopoverAnchor>
        ) : null}
        {modelUnavailable ? (
          <Button
            label={gt`Model unavailable. Open model settings.`}
            tone="text"
            onPress={openSettings}
          />
        ) : null}

        <ComposerSurface
          transparent={isVoiceInputPresented}
          style={
            isExpanded
              ? {
                  borderRadius: 26,
                  minHeight: 140,
                  overflow: "hidden" as const,
                  paddingBottom: 6,
                  paddingTop: isVoiceInputPresented ? 0 : 14,
                }
              : {
                  borderRadius: compactMetrics.radius,
                  minHeight:
                    composerDictationToolbarHeight(isVoiceInputPresented) + compactSurfaceInset * 2,
                  overflow: "hidden" as const,
                  paddingVertical: compactSurfaceInset,
                }
          }
        >
          {isCommandMenuOpen ? dictationError : null}
          {attachmentBlockReason !== null ? (
            <View className="flex-row items-center gap-1.5 px-4 py-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={13}
                tintColorClassName="accent-warning-foreground"
                type="monochrome"
              />
              <Text
                accessibilityRole="alert"
                className="min-w-0 flex-1 text-xs text-warning-foreground"
              >
                {attachmentBlockReason}
              </Text>
            </View>
          ) : preparingAttachments || otherAttachments.length > 0 ? (
            <ComposerFileUploadProgress
              environmentId={props.environmentId}
              connected={uploadConnected}
              draftKey={composerDraftKey}
              attachments={otherAttachments}
              preparing={preparingAttachments}
            />
          ) : null}
          {isExpanded && queuedEdit !== null && queuedEditAttachments.length > 0 ? (
            <Animated.View
              className="px-[14px] pb-2.5"
              entering={COMPOSER_ATTACHMENT_ENTERING}
              exiting={FadeOut.duration(120)}
            >
              <ComposerQueuedEditAttachments
                environmentId={props.environmentId}
                attachments={queuedEditAttachments}
                disabled={isSubmissionLocked}
                onRemove={queuedEdit.onRemoveExistingAttachment}
              />
            </Animated.View>
          ) : null}
          {attachmentLayout === "strip" ? (
            <Animated.View
              className="px-[14px]"
              style={{ paddingBottom: ATTACHMENT_GAP }}
              entering={COMPOSER_ATTACHMENT_ENTERING}
              exiting={FadeOut.duration(120)}
            >
              <ComposerAttachmentStrip
                uploadConnected={thumbnailConnection}
                imageSize={attachmentSize}
                environmentId={props.environmentId}
                attachments={stripAttachments}
                pendingImageCount={pendingNativeImageCount}
                onRemove={isSubmissionLocked ? () => undefined : props.onRemoveDraftImage}
                onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
                onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
                onPressDocument={
                  isSubmissionLocked
                    ? undefined
                    : (attachment) =>
                        openDraftDocument({
                          attachmentId: attachment.id,
                          name: attachment.name,
                          mimeType: attachment.mimeType,
                          sizeBytes: attachment.sizeBytes,
                        })
                }
              />
            </Animated.View>
          ) : null}
          <View
            collapsable={false}
            className={
              isVoiceInputPresented
                ? "mb-4 flex-row items-center rounded-3xl bg-composer-surface px-[14px]"
                : isExpanded
                  ? "mb-1 flex-row items-center px-[14px]"
                  : "flex-row items-center"
            }
          >
            {!isExpanded ? (
              <ComposerAttachmentButton
                size={rowControlSize}
                disabled={isSubmissionLocked}
                supportsFiles={
                  props.serverConfig?.environment.capabilities.fileAttachments !== undefined
                }
                onPickMedia={props.onPickDraftMedia}
                onPickFiles={props.onPickDraftFiles}
                {...(canAddSecret
                  ? {
                      onAddSecret: () =>
                        openAddSecret(captureComposerDraftInsertion(composerDraftKey)),
                    }
                  : {})}
              />
            ) : null}
            <Animated.View
              className={isExpanded ? "min-w-0 flex-1" : "min-w-0 flex-1 px-[4px]"}
              layout={COMPOSER_LAYOUT_TRANSITION}
              onLayout={
                isExpanded && suggestedPrompt !== null
                  ? ({ nativeEvent: { layout } }) => {
                      if (!offersSuggestedPrompt && expandedEditorWidth.current !== layout.width) {
                        setMeasuredSuggestion(null);
                      }
                      expandedEditorWidth.current = layout.width;
                    }
                  : undefined
              }
            >
              <ComposerEditor
                hidden={props.hidden}
                draftKey={composerDraftKey}
                environmentId={props.environmentId}
                threadRef={
                  props.isDraft
                    ? null
                    : scopeThreadRef(props.environmentId, props.selectedThread.id)
                }
                onOpenMention={(path, line) => {
                  Keyboard.dismiss();
                  const file = {
                    path: fileRoutePathSegments(path),
                    ...(line === undefined ? {} : { line: String(line) }),
                  };
                  if (props.isDraft) {
                    navigation.navigate("NewTaskFile", {
                      environmentId: String(props.environmentId),
                      cwd: props.projectCwd ?? undefined,
                      ...file,
                    });
                  } else {
                    navigation.navigate("ThreadFile", {
                      environmentId: String(props.environmentId),
                      threadId: String(props.selectedThread.id),
                      ...file,
                    });
                  }
                }}
                onOpenAttachment={openDraftDocument}
                chipsInert={!isExpanded}
                onInertChipPress={() => inputRef.current?.focus()}
                ref={inputRef}
                multiline
                value={draftMessage}
                // The save uses a draft snapshot; further typing would be discarded on success.
                readOnly={readOnly}
                onContextPasteStart={nativePasteSubmit.beginContextPaste}
                skills={composerMenu.skills}
                selection={composerMenu.selection}
                onChangeText={(text) => {
                  perfProbe?.key();
                  if (readOnly) return;
                  if (offersSuggestedPrompt && (text === " " || text === "\u3000")) {
                    acceptedSuggestionRef.current = suggestedPrompt;
                    applySuggestedPrompt();
                    return;
                  }
                  const previous = getComposerDraftSnapshot(composerDraftKey).text;
                  props.onChangeDraftMessage(text);
                  offerToSecurePastedKeys(previous, text);
                }}
                onSelectionChange={(selection) => {
                  const accepted = acceptedSuggestionRef.current;
                  acceptedSuggestionRef.current = null;
                  if (accepted === null) {
                    composerMenu.onSelectionChange(selection);
                    return;
                  }
                  const caret = { start: accepted.length, end: accepted.length };
                  rememberComposerDraftSelection(composerDraftKey, accepted, caret);
                  composerMenu.onSelectionChange(caret);
                }}
                onPasteImages={(uris) => {
                  if (readOnly) return;
                  void nativePasteSubmit.pasteImages(uris);
                }}
                onPasteImagesPending={nativePasteSubmit.imagesPending}
                onPasteText={(paste) => {
                  if (readOnly) return;
                  const insertPaste = () => {
                    const insertion = replaceTextSelection({
                      value: paste.value,
                      selection: paste.selection,
                      text: paste.text,
                    });
                    const selection = { start: insertion.cursor, end: insertion.cursor };
                    props.onChangeDraftMessage(insertion.value);
                    composerMenu.onSelectionChange(selection);
                  };
                  const capabilities = props.serverConfig?.environment.capabilities;
                  const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
                  const maxBytes =
                    advertisedMax === undefined
                      ? null
                      : clampFileAttachmentUploadBytes(advertisedMax);
                  const wouldExceedInputLimit =
                    paste.value.length -
                      Math.max(0, paste.selection.end - paste.selection.start) +
                      paste.text.length >
                    PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                  const retained = getComposerDraftAfterSelection(composerDraftKey, {
                    text: paste.value,
                    ...paste.selection,
                  });
                  const keptCount =
                    queuedEdit === null
                      ? 0
                      : keptQueuedEditAttachments(queuedEdit.edit, retained.context).length;
                  const canAttach =
                    maxBytes !== null &&
                    retained.attachments.length + keptCount < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
                    new TextEncoder().encode(paste.text).byteLength <= maxBytes;
                  if (
                    pastedTextDisposition({
                      text: paste.text,
                      wouldExceedInputLimit,
                      canAttach: true,
                    }) === "attachment"
                  ) {
                    if (canAttach) {
                      const finish = nativePasteSubmit.beginTextPaste();
                      void props.onNativePasteText(paste).then(finish, () => finish(false));
                    } else if (!wouldExceedInputLimit) {
                      insertPaste();
                    } else {
                      Dialog.alert(
                        gt`Pasted text is too large for this message`,
                        gt`Remove some text or an attachment, then paste again.`,
                      );
                    }
                    return;
                  }
                  insertPaste();
                }}
                onContentSizeChange={
                  isExpanded && offersSuggestedPrompt
                    ? ({ height }) => {
                        if (
                          props.suggestedPrompt &&
                          !getComposerDraftSnapshot(composerDraftKey).text
                        ) {
                          setMeasuredSuggestion({ runId: props.suggestedPrompt.runId, height });
                        }
                      }
                    : undefined
                }
                placeholder={
                  offersSuggestedPrompt && !isExpanded ? gt`Ask anything` : props.placeholder
                }
                placeholderHint={isExpanded && offersSuggestedPrompt ? gt`Space to use` : undefined}
                onFocus={handleFocus}
                onBlur={handleBlur}
                enterBehavior={submitEffort ? "send" : undefined}
                onSubmit={
                  submitEffort ??
                  ((alternate) =>
                    void handleSend(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    ))
                }
                submitTitle={sendPresentation.label}
                alternateSubmitTitle={
                  sendPresentation.alternate === null
                    ? sendPresentation.label
                    : messages(FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate])
                }
                scrollEnabled={isExpanded}
                singleLineCentered={!isExpanded}
                contentInsetVertical={
                  isVoiceInputPresented
                    ? dictationInset
                    : isExpanded || Platform.OS === "android"
                      ? 0
                      : collapsedEditorInset(bodyText)
                }
                style={
                  isExpanded
                    ? {
                        minHeight: minEditorHeight,
                        maxHeight: editorMaxHeight,
                        paddingVertical: isVoiceInputPresented ? 0 : EDITOR_VERTICAL_PADDING,
                      }
                    : {
                        // Large text sizes need room for one full line plus the iOS inset.
                        height: Math.max(
                          INLINE_EDITOR_HEIGHT,
                          Math.ceil(bodyText.lineHeight) +
                            (Platform.OS === "android" ? 0 : 2 * collapsedEditorInset(bodyText)),
                        ),
                      }
                }
                textStyle={{
                  ...bodyText,
                  color: foregroundColor,
                }}
              />
            </Animated.View>
            {attachmentLayout === "stack" ? (
              <ComposerImageStack
                uploadConnected={thumbnailConnection}
                environmentId={props.environmentId}
                attachments={stripAttachments}
                onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
              />
            ) : attachmentLayout === "inline" && stripAttachments.length > 0 ? (
              <View className="flex-row gap-1 pl-1">
                {visibleThumbnails.map((attachment) => (
                  <ComposerAttachmentThumbnail
                    uploadConnected={thumbnailConnection}
                    environmentId={props.environmentId}
                    key={attachment.id}
                    attachment={attachment}
                    size={30}
                    borderRadius={8}
                    compact
                    onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
                    onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
                  />
                ))}
                {stripAttachments.length > 3 ? (
                  <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
                    <Text className="text-foreground-muted text-2xs font-supaterm-bold">
                      +{stripAttachments.length - 3}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {!isExpanded ? draftAction : null}
          </View>
          <Animated.View
            accessibilityElementsHidden={!isExpanded}
            collapsable={false}
            importantForAccessibility={isExpanded ? "auto" : "no-hide-descendants"}
            layout={COMPOSER_LAYOUT_TRANSITION}
            pointerEvents={isExpanded ? "auto" : "none"}
            style={
              isExpanded
                ? undefined
                : {
                    position: "absolute",
                    bottom: compactSurfaceInset,
                    left: 0,
                    right: 0,
                  }
            }
          >
            <ComposerDictationToolbar
              showsDictation={isVoiceInputPresented}
              onShown={focusFinish}
              onHidden={focusStart}
              visible={isExpanded}
            >
              {isVoiceInputPresented ? (
                <ComposerDictationSession
                  finishRef={dictationFinishRef}
                  presentation={voicePresentation}
                  voice={voiceInput}
                  sendsVoiceMessage={sendsVoiceMessage}
                  disabled={!canSubmitDraft && !sendsVoiceMessage}
                  onSubmit={() => {
                    sendAfterDictation.current = nativePasteSubmit.afterDictation(
                      undefined,
                      approvalsToDecline,
                    );
                    voiceInput.stopAndSubmit();
                  }}
                />
              ) : (
                <ComposerToolbarRow
                  paddingBottom={0}
                  paddingHorizontal={0}
                  paddingTop={0}
                  style={{ gap: 0, justifyContent: "space-between" }}
                >
                  <ComposerAttachmentButton
                    disabled={isSubmissionLocked}
                    supportsFiles={
                      props.serverConfig?.environment.capabilities.fileAttachments !== undefined
                    }
                    onPickMedia={props.onPickDraftMedia}
                    onPickFiles={props.onPickDraftFiles}
                    {...(canAddSecret
                      ? {
                          onAddSecret: () =>
                            openAddSecret(captureComposerDraftInsertion(composerDraftKey)),
                        }
                      : {})}
                  />
                  <View className="min-w-0 shrink">
                    <ComposerModelControl
                      descriptors={providerOptionDescriptors}
                      selectedModel={currentModelSelection}
                      reportedModelSelection={props.reportedModelSelection}
                      modelOption={currentModelOption}
                      label={currentModelOption?.label ?? currentModelSelection.model}
                      prompt={draftMessage}
                      onPress={openSettings}
                      effortRef={effortTrigger}
                      effortOpen={Boolean(effortPanel)}
                      onOpenReasoning={openEffort}
                    />
                  </View>
                  <ComposerSpeedToggle
                    descriptors={providerOptionDescriptors}
                    onChange={(options) =>
                      props.onUpdateModelSelection({ ...currentModelSelection, options })
                    }
                  />
                  {draftAction}
                </ComposerToolbarRow>
              )}
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {props.connectionState === "connected" && operateDenied ? (
          <Text className="pt-2 text-xs text-foreground-muted">
            <T>This connection cannot control this task. You can still edit your draft.</T>
          </Text>
        ) : null}
      </Animated.View>

      {addingSecret ? (
        <ComposerAddSecretSheet
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          draftKey={props.isDraft ? composerDraftKey : null}
          takenNames={addingSecret.takenNames}
          onAdded={insertSecretReference}
          onClose={() => setAddingSecret(null)}
        />
      ) : null}
      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};
