import { canQueueVoiceMessage } from "@supaterm/client-runtime/thread-outbox";
import { linkReferenceContext } from "@supaterm/client-runtime/message-reference";
import { useReferenceDrop } from "./referenceDrag";
import { Button } from "../ui/button";
import { composerAttachmentCancelGeneration } from "./preparingComposerImages";
import { readCanQueueComposerMessage } from "../../state/composerQueue";
import { createStore } from "zustand";
import { composerRequiresModifier } from "@supaterm/client-runtime/composer-shortcut-context";
import { useComposerTypingGuard } from "./useComposerTypingGuard";
import { insertAttachmentReferencesForDraft } from "./composerAttachmentReferences";
import type { ComposerAttachmentInsertion } from "@supaterm/client-runtime/composer-editor/attachment-insertion";
import { richTextAppendBoundary } from "@supaterm/client-runtime/composer-editor/rich-text-doc";
import { DESKTOP_PASTE_AS_TEXT_EVENT } from "../../lib/desktopPasteAsText";
import { isPreviewFocused } from "../../lib/previewFocus";
import {
  draftRuntimeModeLimitsInstance,
  draftSupportedRuntimeModes,
  runtimeModeConfig,
  runtimeModeOptions as runtimeModes,
} from "./runtimeModeConfig";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  importPastedComposerText,
  type PastedComposerClipboard,
  readPastedComposerClipboard,
  readPastedPlainText,
} from "../composerInlineTokenPaste";
import {
  createPendingUserInputVoicePersistentDraft,
  hasActiveVoiceInputForQuestionRequest,
  questionAttachmentDraftId,
  trackPendingUserInputRequest,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@supaterm/contracts/auth";
import type {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import {
  type ChatAttachment as ContractChatAttachment,
  type ChatFileAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@supaterm/contracts/chatAttachment";
import type {
  ComposerContextId,
  ResponseContextRecord,
  ComposerContextRecord,
} from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { EnvironmentRequestInvalidError } from "@supaterm/contracts/environmentHttp";
import {
  type PreviewAnnotationPayload,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@supaterm/contracts/ipc";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { OrchestrationV2Run } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import type { ServerProvider } from "@supaterm/contracts/server";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import type {
  EnvironmentConnectionPresentation,
  IndirectUploadRoute,
} from "@supaterm/client-runtime/connection";
import type { SpeedToggleLevel } from "@supaterm/client-runtime/provider-speed-toggle";
import {
  settlePromise,
  squashAtomCommandFailure,
  executeAtomQuery,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { isPasteAsTextShortcut } from "@supaterm/client-runtime/text-paste";
import {
  detectPastedSecrets,
  pastedSecretReference,
  pastedSecretReferenceFiles,
  secretRequestFailureMessage,
  type PastedSecretSource,
} from "@supaterm/client-runtime/secret-request";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
  serializeComposerFileLink,
  type ComposerTrigger,
} from "@supaterm/shared/composerTrigger";
import {
  canFallbackLocalFileToPath,
  type FolderDropTarget,
  folderDropTarget,
  resolveLocalFilePath,
} from "./folderDrop";
import { wslImagePasteReader } from "./composerFocusRedirect";
import { splitTransferredFiles } from "./workspaceFileDrop";
import { BackgroundThreadContext, useHiddenUnderAppModal } from "./backgroundThread";
import { createModelSelection, normalizeModelSlug } from "@supaterm/shared/model";
import { USAGE_LIMITS_COMMAND } from "@supaterm/shared/usageLimits";
import {
  lazy,
  memo,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import {
  clampCollapsedComposerCursor,
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  isPathSuggestionCurrent,
  sendAndNextChordMeanings,
  composerStateAtPromptEnd,
  expandCollapsedComposerCursor,
  formatAssistantCitationForComposer,
  isComposerMenuShown,
} from "../../composer-logic";
import { COMPOSER_PLACEHOLDER } from "../../composerPlaceholder";
import { deriveComposerSendState, getAntigravitySendBlockReason } from "../ChatView.logic";
import { threadHasStarted } from "../../lib/chatThreadActions";
import { serializeComposerImages } from "./composerImagePersistence";
import {
  isInsideCollapsedComposerControls,
  isInsideRestingComposerControlScope,
} from "./composerEventScope";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftId,
  composerFileNeedsReattach,
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  composerTargetKey,
  isFollowUpDraft,
  markFollowUpDraft,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../composerDraftStore";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { ComposerStashMenu } from "./ComposerStashMenu";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { useComposerMenuItems } from "./useComposerMenuItems";
import { useComposerRestingTransition } from "./useComposerRestingTransition";
import {
  ComposerCommandMenuLayer,
  DeferredComposerCommandMenuLayer,
} from "./ComposerCommandMenuLayer";
import { useRestingComposerControlsLayout } from "./useRestingComposerControlsLayout";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import {
  RuntimeModeLimitsTargetContext,
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";
import { useComposerProviderModel } from "./useComposerProviderModel";
import { type QueuedMessageStashMove, useComposerStash } from "./useComposerStash";
import { useComposerContextImport } from "./useComposerContextImport";
import {
  type LocalFilePathFallbackEntry,
  useComposerAttachmentIntake,
} from "./useComposerAttachmentIntake";
import {
  cancelHeldComposerSend,
  countPreparingComposerImages,
  useComposerSendHeld,
  usePreparingComposerImages,
  useSubmitAfterPreparingImages,
} from "./preparingComposerImages";
import { ComposerControlsBar } from "./ComposerControlsBar";
import { composerCommandKeyHandler } from "./composerCommandKey";
import { useNextPromptSuggestion } from "./useNextPromptSuggestion";
import { useInputsChanged, useInputsChangedWhileActive } from "./useInputsChanged";
import { useComposerFocusState } from "./useComposerFocusState";
import { useComposerMultilinePrompt } from "./useComposerMultilinePrompt";
import { useAttachmentExits, useAttachmentTrayMotion } from "./composerAttachmentMotion";
import {
  type QueuedAttachmentContextBinding,
  reconcileAttachmentContextReferences,
  useRetainedContextPayloads,
} from "./composerContextUndo";
import { ComposerBanner } from "./ComposerBanner";
import { composerMainSurfaceClassName } from "./ComposerSurface";
import { CollapsedComposerPromptPreview } from "./CollapsedComposerPromptPreview";
import { ComposerBannerStack, type ComposerBannerStackItem } from "./ComposerBannerStack";
import { useDictationShortcut } from "../../speech/useDictationShortcut";
import { useDictationSubmissionShortcut } from "../../speech/useDictationSubmissionShortcut";
import {
  useEnvironmentSpeechInput,
  type VoiceInputPersistentDraft,
} from "../../speech/useEnvironmentSpeechInput";
import type { OutboxVoice } from "../../state/threadOutboxSchema";
import { useNavigate } from "@tanstack/react-router";
import { threadRouteLocation } from "../../threadRoutes";
import {
  ComposerSpeechButton,
  ComposerVoiceSession,
  composerVoiceBannerItem,
} from "./ComposerSpeechButton";
import { VoiceInputSetup } from "./VoiceInputSetup";
import {
  attachmentsToReleaseOnUploadCapabilityLoss,
  classifyComposerAttachmentFile,
  composerOtherFilesForPresentation,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
  fileFitsUploadLimit,
  isPreviewableComposerVideo,
  clipboardHtmlImageContent,
  imagesToAttachBesidePastedText,
  shouldHandleComposerAttachmentPaste,
  readComposerImageBytes,
  clipboardImageNotReady,
} from "./composerAttachmentFiles";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import {
  releaseAttachmentUpload,
  releaseDraftAttachment,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { attachmentUploadBlockReason } from "../../lib/attachmentUploadState";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { resolveChatShortcutCommand, type ShortcutMatchContext } from "../../keybindings";
import {
  type TerminalContextDraft,
  type TerminalContextSelection,
} from "../../lib/terminalContext";
import {
  canReferenceThread,
  toKindScopedComposerContextId,
  isInsideMarkdownCode,
} from "@supaterm/shared/composerContextReferences";
import {
  shouldUseCompactComposerPrimaryActions,
  shouldUseCompactComposerFooter,
  shouldUseRestingComposerLayout,
} from "../composerFooterLayout";
import {
  type ComposerCitationCommentRequest,
  type ComposerPromptEditorHandle,
  type ComposerPromptEditorProps,
  ComposerPromptEditorTiptap as ComposerPromptEditor,
} from "../ComposerPromptEditorTiptap";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  collectInlineContextIds,
  type ComposerContextReference,
  ensureInlineContextReferences,
  formatInlineContextReference,
  insertInlineContextReference,
  inlineContextReferenceReplacement,
  leadingBoundary,
} from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { endsWithDividerOrClosedCodeBlock } from "@supaterm/client-runtime/composer-editor/rich-text-doc";
import {
  attachmentContextRecord,
  copyableAttachmentContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextRecord,
  reviewCommentContextId,
  reviewCommentContextReference,
  reviewCommentContextRecord,
  terminalContextReference,
  terminalContextRecord,
  referenceContextReference,
  type ReferenceContextRecord,
} from "~/lib/composerContextRecords";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import { usePaneInputOwner } from "../../chatPanes/paneScope";
import { useThreadContextDrop, threadContextDropTargetProps } from "./threadContextDrag";
import { droppedThreadContextRecord } from "./threadContextDrop.logic";
import { readThreadShell } from "~/state/entities";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { encodeComposerContextFragment } from "@supaterm/shared/composerContextClipboard";
import { threadContextAttachment } from "~/lib/threadContextAttachment";
import {
  type ComposerCommandItem,
  ComposerCommandMenu,
  composerSuggestionOptionId,
} from "./ComposerCommandMenu";
import {
  ComposerAttachButton,
  ComposerAttachInput,
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerFilePreviewDialog,
  ComposerQueuedAttachmentRow,
  ComposerRestingImagePreviews,
} from "./ComposerAttachmentStrip";
import {
  ComposerPrimaryActions,
  ComposerShortcutCue,
  ComposerStopButton,
  useComposerStop,
  type ComposerStopHandle,
} from "./ComposerPrimaryActions";
import {
  resolveComposerPrimaryAction,
  type ComposerPendingAnswer,
  type ComposerPrimaryActionInput,
} from "./composerPrimaryAction.logic";
import { FileLinkOpenerContext } from "../files/fileLinkOpener";
import { openFileLinkFromChat } from "../files/FilePreviewDialog";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import {
  type ComposerMenuHighlight,
  createComposerMenuHighlight,
  resolveComposerMenuActiveItemId,
  useComposerMenuActiveItemId,
} from "./composerMenuHighlight";
import { buildPullRequestReferenceContext } from "../pullRequest/pullRequestDetail.logic";
import {
  getComposerPromptInjectionState,
  getComposerReasoningStep,
  getComposerSpeedToggleChange,
} from "./composerProviderState";
import { readPromptUltrathink } from "./TraitsPicker";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import {
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import {
  getComposerPromptLengthValidationMessage,
  getComposerSubmissionValidationMessage,
  isComposerSubmissionBlocked,
  submitComposerDraft,
} from "./composerSubmission";
import { ComposerPromptLengthValidation } from "./ComposerPromptLengthValidation";
import { notifyIfDraftWorkPending, pendingDraftWork } from "./pendingDraftWork";
import { importComposerThreadAttachment } from "./composerThreadImport";
import { isTimelineScrollTarget } from "./timelineScrollTarget";
import {
  createComposerScrollGestureState,
  recordComposerScrollGestureEvent,
  shouldCollapseComposerForScrollKey,
  resetComposerScrollGesture,
  suppressActiveComposerScrollGesture,
} from "./composerScrollGesture";
import { observeResize } from "~/lib/observeResize";
import { useOwnerWindow } from "~/lib/ownerWindow";

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);

const COMPOSER_SCROLL_COLLAPSE_THRESHOLD_PX = 24;
const COMPOSER_SCROLL_GESTURE_RESET_MS = 120;

import { toastManager } from "../ui/toast";
import { Spinner } from "../ui/spinner";
import { closeOpenPopups } from "../ui/open-popups";
import { PlayIcon, ReplyIcon } from "@supaterm/icons";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providerRuntimeModeLimitMessage } from "@supaterm/client-runtime/contract-labels";
import { managedRuntimeModeBannerItem } from "./ComposerManagedRuntimeMode";
import { capRuntimeModeOptions } from "./runtimeModeCeiling.logic";
import { ResponseReplyBarLink } from "./AssistantCitationChip";
import { NO_PROVIDER_MODEL_SELECTION } from "../../providerInstances";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../modelSelection";
import type { UnifiedSettings } from "@supaterm/contracts/settings";
import { isVideoAttachment, type SessionPhase, type Thread, type ThreadShell } from "../../types";
import {
  type ComposerPromptHistory,
  type ComposerPromptHistoryPosition,
} from "./composerPromptHistory";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";
import type { PendingApproval, PendingUserInput } from "../../session-logic";
import {
  composerRunsDraftLocally,
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
  type ForkLatest,
} from "@supaterm/client-runtime/state/composer-dispatch";
import type { AttachmentAddition } from "@supaterm/client-runtime/state/attachments";
import { hasNewApproval } from "@supaterm/client-runtime/state/thread-requests";
import { parseCodexFeedbackCommand } from "@supaterm/client-runtime/state/threads";
import {
  providerSkillHasFile,
  providerSkillInstructions,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@supaterm/client-runtime/providerSkills";
import * as Schema from "effect/Schema";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { fillPendingSecretRequest } from "./SecretRequestCard";
import {
  appendPendingKeys,
  getPendingKeys,
  hasPendingKeys,
  isPendingKey,
  usePendingKeys,
} from "./pendingKeys";
import { PastedSecretChips } from "./PastedSecretChips";
import { AddSecretDialog } from "./AddSecretDialog";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useSoftwareKeyboardOpen,
  useHasSoftwareKeyboard,
} from "../../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { TimelineScrollKey } from "./pageScrollController";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { earlyStart } from "../../environments/primary/auth";
import { readHostEnvironmentId } from "../../state/primaryEnvironment";
import {
  readEnvironmentScope,
  readEnvironmentScopeDenied,
  readPreparedConnection,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./queuedMessageEdit";
import { useGT, msg, useMessages, plural, part } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";

/** Reads and disarms a paste-as-text deadline: the shortcut applies to one paste only. */
function consumePasteAsTextShortcut(deadline: { current: number }): boolean {
  const armed = Date.now() <= deadline.current;
  deadline.current = 0;
  return armed;
}

const runtimeModeOptions = runtimeModes.map((mode) => ({ mode, ...runtimeModeConfig[mode] }));

export interface ChatComposerHandle {
  focusAtEnd: () => void;
  focusWhereLeft: () => void;
  focusAt: (cursor: number) => void;
  restoreAfterTimelineReachedEnd: () => void;
  collapseForTimelineScrollKey: (key: string) => void;
  readonly acceptsNewAttachments: boolean;
  addDroppedFiles: (files: File[]) => void;
  /**
   * Stages files only when this composer belongs to `threadRef`: null for another thread, else
   * whether intake staged any of them (it reports its own rejections).
   */
  attachFilesToThread: (
    threadRef: ScopedThreadRef,
    files: File[],
    options?: { readonly focus?: boolean; readonly reservedDraftKey?: string },
  ) => Promise<boolean> | null;
  getAttachmentTargetKey: () => string;
  /** The largest such file `threadRef`'s composer stages, or why it can't; null for another thread. */
  attachmentLimitFor: (
    threadRef: ScopedThreadRef,
    file: Pick<File, "name" | "type">,
  ) =>
    | { readonly maxBytes: number; readonly indirectRoute: IndirectUploadRoute | null }
    | { readonly error: string }
    | null;
  /**
   * Adds a file on this machine by its path, only where the agent may read this machine's files
   * and its backend is known to share this disk. Null for another thread.
   */
  attachLocalFilePathToThread: (
    threadRef: ScopedThreadRef,
    path: string,
  ) => Promise<boolean> | null;
  addDroppedFolders: (folders: File[]) => void;
  hasPendingAttachments: () => boolean;
  insertTextAtEnd: (
    text: string,
    options?: {
      ensureLeadingBoundary?: boolean;
      reservedDraftKey?: string;
      clipboardPaste?: PastedComposerClipboard;
    },
  ) => boolean;
  pasteTextAtEnd: (
    clipboardData: DataTransfer,
    options: { bypassAutoAttachment: boolean; trusted: boolean },
  ) => boolean;
  citeAssistantText: (
    citation: AssistantCitation,
    sourceAnchor?: AssistantCitationSourceAnchor,
  ) => boolean;
  replyToResponse: (response: ResponseContextRecord) => boolean;
  openModelPicker: () => void;
  stepReasoningEffort: (direction: 1 | -1) => void;
  /** Flips Fast mode and returns the new level, or null when the model has no speed option. */
  toggleFastMode: () => SpeedToggleLevel | null;
  /** Sends the draft as the send button would; does nothing when sending isn't possible. */
  submit: () => void;
  /** Starts dictation, or finishes the recording in progress. */
  toggleVoiceInput: () => void;
  toggleModelPicker: () => void;
  openControl: (command: KeybindingCommand) => void;
  isModelPickerOpen: () => boolean;
  isVoiceInputActive: () => boolean;
  /** Stops the running turn through the visible Stop button; false when none is mounted. */
  requestStop: () => boolean;
  isCaretAtStart: () => boolean;
  compactContext: () => void;
  readSnapshot: () => {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  };
  clearPendingAnswer: () => void;
  resetCursorState: (options?: {
    cursor?: number;
    prompt?: string;
    detectTrigger?: boolean;
  }) => void;
  addTerminalContext: (selection: TerminalContextSelection) => void;
  getSendContext: () => {
    dismissShownVoiceError: () => void;
    answeringPendingUserInput: boolean;
    prompt: string;
    images: ComposerImageAttachment[];
    files: ComposerFileAttachment[];
    terminalContexts: TerminalContextDraft[];
    previewAnnotations: PreviewAnnotationPayload[];
    reviewComments: ReviewCommentContext[];
    referenceContexts: ReferenceContextRecord[];
    replyTo: ResponseContextRecord | null;
    selectedPromptEffort: string | null;
    selectedModelSelection: ModelSelection;
    multipleModelSelections: ReadonlyArray<ModelSelection> | null;
    providerAvailable: boolean;
    selectedProvider: ProviderDriverKind;
    selectedModel: string;
    selectedProviderModels: ReadonlyArray<ServerProvider["models"][number]>;
    shownPendingApprovalIds: ReadonlyArray<RuntimeRequestId>;
  };
  validateProviderInput: (providerInput: string) => boolean;
  setMultipleModelSelections: (selections: ReadonlyArray<ModelSelection>) => void;
}

export interface ChatComposerProps {
  /** Runs on each edit of the message, but not of an answer to a question. */
  onPromptEdit: () => void;
  composerDraftTarget: ScopedThreadRef | DraftId;
  environmentId: EnvironmentId;
  canOperateThread: boolean;
  canQueueMessage: boolean;
  attachmentUploadsCapabilityKnown: boolean;
  supportsAttachmentUploads: boolean;
  supportsQuestionAttachments: boolean;
  maxFileAttachmentBytes: number | null;
  indirectUploadRoute: IndirectUploadRoute | null;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
  multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  supportsMultipleModels: boolean;
  onMultipleModelSelectionsChange: React.Dispatch<
    React.SetStateAction<ReadonlyArray<ModelSelection> | null>
  >;

  activeThreadId: ThreadId | null;
  activeThread: Thread | undefined;
  activeThreadShell: ThreadShell | null;
  activeThreadRuns: ReadonlyArray<OrchestrationV2Run>;
  readPromptHistory: () => ComposerPromptHistory;
  isLocalDraftThread: boolean;
  forceExpandedOnMobile: boolean;
  projectSelectionRequired: boolean;

  phase: SessionPhase;
  /** The server holds a steer sent while the turn is still being set up. */
  deferredSteering: boolean;
  canInterrupt: boolean;
  isSendBusy: boolean;
  canResume: boolean;
  isRevertingCheckpoint?: boolean;
  rewindStatus?: string | null;
  sendDisabledReason: string | null;
  isPreparingWorktree: boolean;
  canSteer: boolean;
  bannerItems: readonly ComposerBannerStackItem[];

  onUsageLimitsCommand?: (() => void) | undefined;
  sideChatAvailable?: boolean;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  onFreshSession?: (() => void) | undefined;
  /** Forks the thread; absent where `/fork` is unavailable. */
  onForkLatest?: ForkLatest | undefined;
  /** Makes this thread or draft a captain; absent where `/captain` is unavailable. */
  onBecomeCaptain?: (() => unknown) | undefined;
  environmentUnavailable: {
    readonly label: string;
    readonly connection: EnvironmentConnectionPresentation;
  } | null;

  activePendingApproval: PendingApproval | null;
  pendingApprovals: PendingApproval[];
  onHeldRequestIdsChange: (requestIds: ReadonlySet<string>) => void;
  pendingUserInputs: PendingUserInput[];
  supportsQuestionAutoDismiss?: boolean;
  onQuestionAttachment?: (() => void) | undefined;
  activePendingIsResponding: boolean;
  respondingRequestIds: RuntimeRequestId[];

  runtimeMode: RuntimeMode;

  lockedProvider: ProviderDriverKind | null;
  providerStatuses: ServerProvider[];
  providerCatalogKnown: boolean;
  activeProjectDefaultModelSelection: ModelSelection | null | undefined;
  activeThreadModelSelection: ModelSelection | null | undefined;
  reportedModelSelection?: ModelSelection | null;
  activeProjectId: ProjectId | null;

  compactThreadUnavailable: boolean;
  compactDisabled: boolean;

  resolvedTheme: "light" | "dark";
  settings: UnifiedSettings;
  keybindings: ResolvedKeybindingsConfig;
  scriptKeybindings: ResolvedKeybindingsConfig;
  getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  terminalOpen: boolean;
  gitCwd: string | null;
  pullRequestProjectId: ProjectId | null;
  pullRequestRepository: string | null;
  threadPullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  restingControlsHost: HTMLDivElement | null;
  restingControlsHaveLeadingContext: boolean;
  onRestingControlsVisibilityChange: (visible: boolean) => void;
  getTimelineScrollableNode: () => HTMLElement | null;
  isTimelineAtLogicalEnd: (pendingScrollPx?: number) => boolean;
  timelineOverflows: boolean;
  onComposerOverlayHeightChange: (height: number) => void;
  onRestingChange: (resting: boolean) => void;

  promptRef: React.RefObject<string>;
  composerImagesRef: React.RefObject<ComposerImageAttachment[]>;
  composerFilesRef: React.RefObject<ComposerFileAttachment[]>;
  composerTerminalContextsRef: React.RefObject<TerminalContextDraft[]>;
  composerRef: React.RefObject<ChatComposerHandle | null>;
  onPageScrollKeyDown: (key: TimelineScrollKey, repeat: boolean) => boolean;
  onPageScrollKeyUp: (key: string) => void;
  onPageScrollRelease: () => void;

  // Context strip attached closest to the prompt, below any notices.
  attachedContextStrip?: ReactNode;
  editingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  removedEditingQueuedAttachments?: ReadonlyArray<QueuedAttachmentContextBinding> | undefined;
  onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  onRestoreEditingQueuedAttachment?: ((attachment: ContractChatAttachment) => void) | undefined;
  // True when it took the key, even if the latest queued message cannot be edited yet.
  onEditLatestQueuedMessage: (repeat: boolean) => boolean;
  onCancelQueuedMessageEdit: () => void;
  canMoveEditingQueuedMessageToStash?: boolean | undefined;
  onMoveEditingQueuedMessageToStash?:
    | ((move: QueuedMessageStashMove) => Promise<boolean>)
    | undefined;

  onCompactContext: () => void;
  onSend: (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
  ) => Promise<void>;
  /** Called when Send is pressed; the returned function queues the finished recording. */
  onPrepareVoiceSend: (
    dispatchMode: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
  ) => ((message: OutboxVoice) => Promise<void>) | null;
  onSteerNextQueuedMessage: () => boolean;
  /** Queued messages, or background work the thread waits on. */
  threadOwesWork: () => boolean;
  onResume: () => void;
  onInterrupt: () => void;
  onSelectActivePendingUserInputOption: (questionId: string, optionValue: string) => boolean;
  onAdvanceActivePendingUserInput: () => void;
  onDismissActivePendingUserInput: (requestId: RuntimeRequestId) => void;
  onPreviousActivePendingUserInputQuestion: () => void;
  onChangeActivePendingUserInputCustomAnswer: (
    questionId: string,
    value: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
  ) => void;

  onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => void;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;

  focusComposer: () => void;
  scheduleComposerFocus: () => void;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  onExpandImage: (preview: ExpandedImagePreview) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
}

const LazyComposerAddProviderDialog = lazy(() =>
  import("./ComposerAddProviderDialog").then((module) => ({
    default: module.ComposerAddProviderDialog,
  })),
);

const NO_PROVIDER_SKILLS: ServerProvider["skills"] = [];
const NO_PROVIDER_SLASH_COMMANDS: ServerProvider["slashCommands"] = [];
const NO_SUGGESTIONS: ComposerCommandItem[] = [];

/** Subscribes to the highlighted suggestion the editor names, so moving it leaves the composer alone. */
function ComposerMenuPromptEditor({
  highlight,
  suggestions,
  searchKey,
  defaultToFirst,
  suggestionListId,
  ...editor
}: Omit<ComposerPromptEditorProps, "activeSuggestionId" | "suggestionListId"> & {
  highlight: ComposerMenuHighlight;
  suggestions: ReadonlyArray<ComposerCommandItem>;
  searchKey: string | null;
  defaultToFirst: boolean;
  suggestionListId: string;
}) {
  const activeItemId = useComposerMenuActiveItemId(
    highlight,
    suggestions,
    searchKey,
    defaultToFirst,
  );
  return (
    <ComposerPromptEditor
      {...editor}
      suggestionListId={suggestionListId}
      activeSuggestionId={
        activeItemId === null
          ? undefined
          : composerSuggestionOptionId(suggestionListId, activeItemId)
      }
    />
  );
}

// Component-local cursor clamp cache: avoids re-tokenizing unchanged prompts on caret moves
// and reuses already-bounded selections emitted by the Tiptap editor on edits.
function createPromptCursorClamper() {
  let cachedPrompt: string | undefined;
  let cachedCollapsedLength = 0;
  let boundedEditorPrompt: string | undefined;
  let boundedEditorCursor = -1;
  return {
    markEditorCursor(prompt: string, cursor: number) {
      boundedEditorPrompt = prompt;
      boundedEditorCursor = cursor;
    },
    clamp(prompt: string, cursor: number): number {
      if (prompt === boundedEditorPrompt && cursor === boundedEditorCursor) {
        return cursor;
      }
      if (prompt !== cachedPrompt) {
        cachedCollapsedLength = clampCollapsedComposerCursor(prompt, Number.POSITIVE_INFINITY);
        cachedPrompt = prompt;
      }
      if (!Number.isFinite(cursor)) return cachedCollapsedLength;
      return Math.max(0, Math.min(cachedCollapsedLength, Math.floor(cursor)));
    },
  };
}

function createComposerCitationVoiceDraft(input: {
  readonly label: string | null;
  readonly composerDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly composerDraftTargetKey: string;
  readonly questionAttachmentTarget: string | null;
  readonly questionVoicePersistentDraft: VoiceInputPersistentDraft | undefined;
  readonly openDraftRoute: () => void;
}) {
  const {
    label,
    composerDraftTarget,
    composerDraftTargetKey,
    questionAttachmentTarget,
    questionVoicePersistentDraft,
    openDraftRoute,
  } = input;
  if (questionAttachmentTarget) {
    if (!questionVoicePersistentDraft) return undefined;
    return {
      ownerScope: questionAttachmentTarget,
      label,
      readPrompt: questionVoicePersistentDraft.readStoredText,
      commitPrompt: questionVoicePersistentDraft.commitStoredText,
      open: questionVoicePersistentDraft.open,
    };
  }
  return {
    ownerScope: composerDraftTargetKey,
    label,
    readPrompt: () =>
      useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ?? "",
    commitPrompt: (nextPrompt: string) =>
      useComposerDraftStore.getState().setPrompt(composerDraftTarget, nextPrompt),
    open: openDraftRoute,
  };
}

export const ChatComposer = memo(function ChatComposer(props: ChatComposerProps) {
  const gt = useGT();
  const m = useMessages();
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = useHiddenUnderAppModal();
  const {
    composerDraftTarget,
    environmentId,
    canOperateThread,
    canQueueMessage,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    indirectUploadRoute,
    routeKind,
    routeThreadRef,
    draftId,
    multipleModelSelections,
    supportsMultipleModels,
    onMultipleModelSelectionsChange: setMultipleModelSelections,
    activeThreadId,
    activeThread,
    activeThreadShell,
    activeThreadRuns,
    readPromptHistory,
    isLocalDraftThread: _isLocalDraftThread,
    forceExpandedOnMobile,
    projectSelectionRequired,
    phase,
    deferredSteering,
    canInterrupt,
    isSendBusy,
    canResume,
    isRevertingCheckpoint = false,
    sendDisabledReason: externalSendDisabledReason,
    isPreparingWorktree,
    canSteer,
    environmentUnavailable,
    activePendingApproval: incomingPendingApproval,
    pendingApprovals,
    onHeldRequestIdsChange,
    pendingUserInputs: incomingPendingUserInputs,
    activePendingIsResponding: incomingPendingIsResponding,
    respondingRequestIds,
    runtimeMode,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    activeProjectDefaultModelSelection,
    activeThreadModelSelection,
    reportedModelSelection,
    activeProjectId,
    compactThreadUnavailable,
    compactDisabled,
    resolvedTheme,
    settings,
    keybindings,
    scriptKeybindings,
    getShortcutContext,
    terminalOpen,
    gitCwd,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    restingControlsHost,
    restingControlsHaveLeadingContext,
    onRestingControlsVisibilityChange,
    getTimelineScrollableNode,
    isTimelineAtLogicalEnd,
    timelineOverflows,
    onComposerOverlayHeightChange,
    onRestingChange,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    onPageScrollKeyDown,
    onPageScrollKeyUp,
    onPageScrollRelease,
    onCompactContext,
    onSend,
    onPrepareVoiceSend,
    onSteerNextQueuedMessage,
    threadOwesWork,
    onResume,
    onInterrupt,
    onSelectActivePendingUserInputOption,
    onAdvanceActivePendingUserInput,
    onDismissActivePendingUserInput,
    onPreviousActivePendingUserInputQuestion,
    onChangeActivePendingUserInputCustomAnswer,
    onProviderModelSelect,
    onOpenProviderSetup,
    getModelDisabledReason,
    handleRuntimeModeChange,
    focusComposer,
    scheduleComposerFocus,
    setThreadError,
    onExpandImage,
    onFileOpen,
    editingQueuedAttachments,
    removedEditingQueuedAttachments,
    onRemoveEditingQueuedAttachment,
    onRestoreEditingQueuedAttachment,
    onEditLatestQueuedMessage,
    onCancelQueuedMessageEdit,
    canMoveEditingQueuedMessageToStash,
    onMoveEditingQueuedMessageToStash,
  } = props;
  const {
    activePendingProgress: incomingPendingProgress,
    activePendingResolvedAnswers,
    activePendingDraftAnswers,
    activePendingQuestionIndex,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId,
    activePendingUserInput: incomingPendingUserInputs[0] ?? null,
    onQuestionAttachment: props.onQuestionAttachment,
    supportsQuestionAttachments,
  });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  const {
    heldRequestIds,
    onDraftChange: onTypingGuardDraftChange,
    onFocus: onTypingGuardFocus,
    onBlur: onTypingGuardBlur,
    onSend: onTypingGuardSend,
  } = useComposerTypingGuard(composerDraftTargetKey, [
    ...pendingApprovals.map((request) => request.requestId),
    ...incomingPendingUserInputs.map((request) => request.requestId),
  ]);
  // A layout effect so the timeline never paints a held approval as answerable.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes held requests to the timeline without lifting per-keystroke typing state
  useLayoutEffect(() => {
    onHeldRequestIdsChange(heldRequestIds);
  }, [heldRequestIds, onHeldRequestIdsChange]);
  const activePendingApproval =
    incomingPendingApproval && !heldRequestIds.has(incomingPendingApproval.requestId)
      ? incomingPendingApproval
      : null;
  const holdingUserInput = incomingPendingUserInputs[0]
    ? heldRequestIds.has(incomingPendingUserInputs[0].requestId)
    : false;
  const pendingUserInputs = holdingUserInput ? [] : incomingPendingUserInputs;
  const activePendingProgress = holdingUserInput ? null : incomingPendingProgress;
  const activePendingIsResponding = !holdingUserInput && incomingPendingIsResponding;
  const isLiteralPendingAnswer = activePendingProgress?.activeQuestion?.initialAnswer !== undefined;
  const isEditingQueuedMessage = editingQueuedAttachments !== null;
  const applyThreadModelPick = useApplyThreadModelPick();
  const composerDraft = useComposerThreadDraft(composerDraftTarget);
  const composerDraftTargetKeyRef = useRef("");
  const committedComposerDraftTargetRef = useRef(composerDraftTarget);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed draft target to refs read by async handlers
  useLayoutEffect(() => {
    composerDraftTargetKeyRef.current = composerDraftTargetKey;
    committedComposerDraftTargetRef.current = composerDraftTarget;
  });
  const questionAttachmentTarget =
    pendingUserInputs[0] && activePendingProgress?.activeQuestion
      ? questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          pendingUserInputs[0].requestId,
          activePendingProgress.activeQuestion.id,
        )
      : null;
  const queuedEditOwnsComposer =
    questionAttachmentTarget === null && pendingUserInputs.length === 0;
  const activeEditingQueuedAttachments = queuedEditOwnsComposer ? editingQueuedAttachments : null;
  const activeRemovedEditingQueuedAttachments = queuedEditOwnsComposer
    ? removedEditingQueuedAttachments
    : undefined;
  const attachmentDraftTarget = questionAttachmentTarget ?? composerDraftTarget;
  const attachmentDraft = useComposerThreadDraft(attachmentDraftTarget);
  const questionRequest = pendingUserInputs[0];
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the open question request so off-screen voice commits ignore requests resolved afterward
  useLayoutEffect(() => {
    if (!activeThreadId || !questionRequest) return;
    trackPendingUserInputRequest(environmentId, activeThreadId, questionRequest.requestId);
  }, [activeThreadId, environmentId, questionRequest]);
  const attachmentTargetKey = composerTargetKey(attachmentDraftTarget);
  // An import that finishes after a draft change must compare against the draft open *now*, not
  // the one captured in the closure that started it.
  const attachmentTargetKeyRef = useRef(attachmentTargetKey);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed attachment target key to a ref so async imports reject after a draft switch
  useLayoutEffect(() => {
    attachmentTargetKeyRef.current = attachmentTargetKey;
  });
  const composerMountedRef = useRef(true);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tracks unmount so an awaited folder conversion cannot write into ChatView's reused promptRef
  useLayoutEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const questionPreparations = useQuestionAttachmentPreparation((state) => state.counts);
  const prompt = composerDraft.prompt;
  const composerImages = attachmentDraft.images;
  const composerFiles = attachmentDraft.files;
  const inlineFileIdSet = (() => {
    if (questionAttachmentTarget || composerFiles.length === 0) return new Set<string>();
    const contextIds = new Set(collectInlineContextIds(prompt));
    return new Set(
      composerFiles
        .filter((file) => contextIds.has(toKindScopedComposerContextId("file", file.id)))
        .map((file) => file.id),
    );
  })();
  const composerVideos = composerFiles.filter((file) =>
    isPreviewableComposerVideo(file, environmentId),
  );
  const composerOtherFiles = composerOtherFilesForPresentation(
    composerFiles,
    environmentId,
    inlineFileIdSet,
  );
  const composerTerminalContexts = composerDraft.terminalContexts;
  const composerPreviewAnnotations = composerDraft.previewAnnotations;
  const composerReviewComments = composerDraft.reviewComments;
  const composerReferenceContexts = attachmentDraft.referenceContexts;
  const replyTo = composerDraft.replyTo;
  const previewAnnotationIds = new Set(
    composerPreviewAnnotations.map((annotation) => annotation.id),
  );
  const standaloneComposerImages = composerImages.filter(
    (image) => !previewAnnotationIds.has(image.id),
  );
  const allPreparingComposerImages = usePreparingComposerImages(attachmentTargetKey);
  const preparingComposerImages = allPreparingComposerImages.filter((image) => !image.hidden);
  // A message send waits for these itself; an answer waits in the composer below.
  const messageHasPreparingImages =
    questionAttachmentTarget === null && allPreparingComposerImages.length > 0;
  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSend = () => cancelHeldComposerSend(composerDraftTargetKey);
  const handleMultipleModelSelectionsChangeStable = useStableCallback(
    (next: React.SetStateAction<ReadonlyArray<ModelSelection> | null>) => {
      cancelHeldSend();
      setMultipleModelSelections(next);
    },
  );
  const nonPersistedComposerImageIds = attachmentDraft.nonPersistedImageIds;
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const openPrLink = useOpenPrLink(routeThreadRef);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const previewFile = composerFiles.find((file) => file.id === previewFileId);
  const expandComposerImage = (imageId: string) => {
    const preview =
      buildExpandedImagePreview(composerImages, imageId, saveComposerImageEditStable) ??
      buildExpandedImagePreview(
        (activeEditingQueuedAttachments ?? []).flatMap(({ attachment, url }) =>
          isQueuedImageAttachment(attachment) && url ? [{ ...attachment, previewUrl: url }] : [],
        ),
        imageId,
      );
    if (preview) onExpandImage(preview);
  };
  const composerContextActionsBase = {
    environmentId,
    threadRef: routeThreadRef,
    cwd: gitCwd ?? undefined,
    projectId: activeProjectId ?? undefined,
    openFile: (fileId: string) => {
      if (composerFiles.some((file) => file.id === fileId)) {
        setPreviewFileId(fileId);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (queuedFile && isQueuedFileAttachment(queuedFile)) onFileOpen(queuedFile);
    },
    // Without it a failed file's name keeps opening its preview, as it did before the retry.
    ...(canOperateThread
      ? {
          retryFileUpload: (fileId: string) => {
            const file = composerFiles.find((candidate) => candidate.id === fileId);
            if (!file) return;
            retryAttachmentUpload({
              environmentId,
              image: file,
              draftTarget: attachmentDraftTarget,
            });
          },
        }
      : {}),
    openMention: (path: string, line?: number) =>
      useRightPanelStore.getState().openFile(routeThreadRef, path, line),
    expandVideo: (fileId: string) => {
      const file = composerFiles.find((candidate) => candidate.id === fileId);
      if (file && isVideoAttachment(file)) {
        const localPreview = buildExpandedImagePreview([file], file.id);
        if (localPreview) {
          onExpandImage(localPreview);
          return;
        }
        if (file.uploadedAttachmentId === undefined || file.uploadEnvironmentId !== environmentId) {
          return;
        }
        const persistedPreview = buildAttachmentVideoPreview(environmentId, {
          type: "file",
          id: file.uploadedAttachmentId,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        if (persistedPreview) onExpandImage(persistedPreview);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (!queuedFile || !isQueuedFileAttachment(queuedFile) || !isVideoAttachment(queuedFile)) {
        return;
      }
      const persistedPreview = buildAttachmentVideoPreview(environmentId, queuedFile);
      if (persistedPreview) onExpandImage(persistedPreview);
    },
    openPullRequest: (event: React.MouseEvent<HTMLElement>, url: string) => {
      openPrLink(event, url);
    },
  };
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const composerContextRecords = composerContextRecordsFromDraft({
    linkedEnvironments,
    terminalContexts: composerTerminalContexts,
    reviewComments: composerReviewComments,
    previewAnnotations: composerPreviewAnnotations,
    referenceContexts: composerReferenceContexts,
    images: composerImages,
    files: composerFiles,
    existingAttachments: activeEditingQueuedAttachments ?? undefined,
    environmentId,
    uploadsByImageId,
  });
  const needsReattachFileCount = composerFiles.filter(composerFileNeedsReattach).length;
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const fileCapabilityBlockReason = fileAttachmentCapabilityBlockReason(
    {
      files: composerFiles,
      environmentId,
      attachmentUploadsCapabilityKnown,
      supportsAttachmentUploads,
      maxFileAttachmentBytes,
      indirectRoute: indirectUploadRoute,
    },
    m,
  );
  const [keys, setPendingKeys] = usePendingKeys(composerDraftTargetKey, attachmentTargetKey);
  const [addingSecret, setAddingSecret] = useState<{
    readonly targetKey: string;
    readonly takenNames: readonly string[];
    readonly insertAt: { readonly prompt: string; readonly at: number };
  } | null>(null);
  // The dialog belongs to the draft it opened for; switching threads or to a question's draft closes it.
  if (addingSecret !== null && addingSecret.targetKey !== attachmentTargetKey) {
    setAddingSecret(null);
  }
  /** `at` is where the key goes: the caret, or where `/secret` was typed. */
  const startAddingSecret = (at: number) =>
    setAddingSecret({
      targetKey: attachmentTargetKey,
      takenNames: [
        ...pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
        ...keys.map((key) => key.name),
      ],
      insertAt: { prompt: promptRef.current, at },
    });
  const savedNames = keys.length
    ? pastedSecretReferenceFiles(activePendingProgress?.customAnswer ?? prompt).map(
        (ref) => ref.name,
      )
    : [];
  const names = new Set(savedNames);
  const duplicateNames = keys.some((key) => {
    if (names.has(key.name)) return true;
    names.add(key.name);
    return false;
  });
  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const permitted = useAtomValue(serverEnvironment.storePastedSecret.permissionAtom(environmentId));
  const canStorePastedSecrets = canOperateThread && permitted && supportsPastedSecretFiles;
  const requiresSelections =
    activePendingProgress?.activeQuestion?.multiSelect === true &&
    activePendingProgress.activeQuestion.required === true &&
    activePendingProgress.activeQuestion.minSelections !== undefined;
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const [savingKeys, setSavingKeys] = useState(false);
  const savingRef = useRef(false);
  const attachmentBlockReason =
    (keys.length
      ? duplicateNames
        ? gt`Resolve duplicate key names before sending.`
        : gt`Secure or remove pending keys before sending.`
      : null) ??
    (questionAttachmentTarget &&
    !supportsQuestionAttachments &&
    (composerImages.length > 0 || composerFiles.length > 0)
      ? gt`Update this server to send files with question answers`
      : null) ??
    fileCapabilityBlockReason ??
    (questionAttachmentTarget && supportsAttachmentUploads
      ? needsReattachFileCount > 0
        ? needsReattachFileCount === 1
          ? gt`Attach the interrupted file again or remove it`
          : gt`Attach the interrupted files again or remove them`
        : attachmentUploadBlockReason(
            {
              imageIds: [...composerImages, ...composerFiles].map((attachment) => attachment.id),
              uploadsByImageId,
              environmentId,
            },
            m,
          )
      : null);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const removeComposerDraftImage = useComposerDraftStore((store) => store.removeImage);
  const replaceComposerDraftImageFile = useComposerDraftStore((store) => store.replaceImageFile);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);
  const insertComposerDraftTerminalContext = useComposerDraftStore(
    (store) => store.insertTerminalContext,
  );
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const clearComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.clearPersistedAttachments,
  );
  const syncComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.syncPersistedAttachments,
  );
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftReplyTo = useComposerDraftStore((store) => store.setReplyTo);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts or releases server attachment uploads as upload capability, limits and draft attachments change
  useEffect(() => {
    if (!attachmentUploadsCapabilityKnown) {
      return;
    }
    if (!supportsAttachmentUploads) {
      // The capability can flap on reconnect or version skew. Deleting a
      // persisted hydrated upload here would make the next send fail
      // verification while the file still sits in the draft.
      for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss([
        ...composerImages,
        ...composerFiles,
      ])) {
        releaseAttachmentUpload(attachment.id);
      }
      return;
    }
    if (!canOperateThread) return;
    const fitsLimit = (file: ComposerFileAttachment) =>
      fileFitsUploadLimit(file, maxFileAttachmentBytes, environmentId);
    const invalidFiles = composerFiles.filter((file) => !fitsLimit(file));
    for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss(invalidFiles)) {
      releaseAttachmentUpload(attachment.id);
    }
    const uploadableFiles = composerFiles.filter(fitsLimit);
    const uploadableAttachments = [...composerImages, ...uploadableFiles];
    for (const attachment of uploadableAttachments) {
      if (attachment.type === "file" && composerFileNeedsReattach(attachment)) {
        continue;
      }
      startAttachmentUpload({
        environmentId,
        image: attachment,
        draftTarget: attachmentDraftTarget,
      });
    }
  }, [
    attachmentUploadsCapabilityKnown,
    attachmentDraftTarget,
    canOperateThread,
    composerFiles,
    composerImages,
    environmentId,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
  ]);

  const {
    providerInstanceEntries,
    selectedProviderEntry,
    lockedContinuationGroupKey,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions,
    selectedModel,
    composerProviderState,
  } = useComposerProviderModel({
    providerStatuses,
    settings,
    activeProjectId,
    threadRef: composerDraftTarget,
    threadModelSelection: activeThreadModelSelection,
    projectModelSelection: activeProjectDefaultModelSelection,
    promptInjectionState: getComposerPromptInjectionState(prompt),
    threadStarted: threadHasStarted(activeThread),
    candidateInstanceIds: [
      activeThread?.runtime?.providerInstanceId,
      activeThreadModelSelection?.instanceId,
      activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider,
    lockedInstanceId:
      activeThreadModelSelection?.instanceId ?? activeThread?.runtime?.providerInstanceId,
  });
  const noProviderAvailable =
    selectedProviderEntry === undefined && multipleModelSelections === null;
  const providerCatalogPending = noProviderAvailable && !providerCatalogKnown;
  const showProviderUnavailable = noProviderAvailable && !providerCatalogPending;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  // One object per open, so a late close from an earlier wizard cannot clear a newer one.
  const [addProviderRequest, setAddProviderRequest] = useState<{
    environmentId: EnvironmentId;
  } | null>(null);
  const openAddProvider = useStableCallback(() => setAddProviderRequest({ environmentId }));
  // Called before the derivation below: a hook between it and its uses stops React Compiler
  // from caching the mode options, and the footer then re-renders on every keystroke.
  const managedPolicy = useManagedPolicy(environmentId);
  // Same gate as Settings: a policy that allows no provider leaves nothing to add.
  const canAddProvider =
    canManageProviders && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const runtimeModeLimitsFor = runtimeModeLimitsTarget(
    environmentId,
    draftRuntimeModeLimitsInstance(selectedProviderEntry?.instanceId, multipleModelSelections),
    gitCwd,
  );
  const runtimeModeLimits = useProviderRuntimeModeLimits(runtimeModeLimitsFor);
  const supportedRuntimeModes = draftSupportedRuntimeModes(
    selectedProviderEntry?.snapshot.supportedRuntimeModes,
    multipleModelSelections,
    providerStatuses,
  );
  const supportedRuntimeModeOptions =
    supportedRuntimeModes && supportedRuntimeModes.length > 0
      ? runtimeModeOptions.filter((option) => supportedRuntimeModes.includes(option.mode))
      : runtimeModeOptions;
  const compatibleRuntimeMode = supportedRuntimeModeOptions.some(
    (option) => option.mode === runtimeMode,
  )
    ? runtimeMode
    : (supportedRuntimeModeOptions[0]?.mode ?? runtimeMode);
  const runtimeModeCeiling = capRuntimeModeOptions(
    managedPolicy,
    supportedRuntimeModeOptions,
    runtimeMode,
    m,
  );
  // Modes above an administrator's ceiling, or that the provider cannot run in this folder,
  // stay listed, disabled with the reason.
  const compatibleRuntimeModeOptions = runtimeModeCeiling.options.map((option) => {
    const disabledReason =
      option.disabledReason ?? providerRuntimeModeLimitMessage(runtimeModeLimits, option.mode, m);
    return disabledReason === undefined ? option : { ...option, disabledReason };
  });

  const canQueueSelectedProvider =
    !noProviderAvailable ||
    (environmentUnavailable !== null &&
      selectedInstanceId !== NO_PROVIDER_MODEL_SELECTION.instanceId &&
      selectedModel.length > 0);
  const providerSendBlockReason =
    environmentUnavailable !== null
      ? null
      : selectedProviderEntry?.isAvailable === false
        ? gt`This provider is unavailable. Choose another provider or try again later.`
        : getAntigravitySendBlockReason(selectedProviderEntry?.snapshot, selectedModel, m);
  const sendDisabledReason =
    externalSendDisabledReason ??
    (multipleModelSelections?.length === 0 ? gt`Select at least one model.` : null) ??
    (activePendingProgress
      ? attachmentBlockReason
      : (attachmentBlockReason ??
        runtimeModeCeiling.denial ??
        (multipleModelSelections === null ? providerSendBlockReason : null)));
  const submissionTarget = activePendingProgress ? "pending-user-input" : "provider-turn";
  const submissionBlocked = isComposerSubmissionBlocked({
    submissionTarget,
    noProviderAvailable: !canQueueSelectedProvider,
    sendDisabledReason,
    attachmentBlockReason,
    environmentUnavailable: environmentUnavailable !== null,
  });
  const submitAfterPreparingImages = useSubmitAfterPreparingImages(
    attachmentTargetKey,
    submissionBlocked,
    JSON.stringify([
      activePendingProgress?.customAnswer ?? "",
      activePendingProgress?.selectedOptionValues ?? [],
    ]),
    [...composerImages, ...composerFiles].map((attachment) => attachment.id),
  );
  const selectedProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const selectedProviderSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SKILLS;
  const selectedProviderSlashCommands = selectedProviderStatus
    ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SLASH_COMMANDS;
  const { refresh: refreshWorkspaceSnapshotOnTyping, scanning: workspaceSkillsScanning } =
    useProviderWorkspaceSnapshotRefresh({
      environmentId,
      gitCwd,
      instanceId: selectedProviderEntry?.instanceId,
    });

  const selectedPromptEffort = composerProviderState.promptEffort;
  const selectedModelOptionsForDispatch =
    selectedProviderEntry || selectedProvider === "opencode"
      ? composerProviderState.modelOptionsForDispatch
      : composerModelOptions?.[selectedInstanceId];
  const selectedModelSelection: ModelSelection = createModelSelection(
    selectedInstanceId,
    selectedModel,
    selectedModelOptionsForDispatch,
  );
  const selectedModelForPicker = selectedModel;
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === selectedInstanceId ? selectedModelForPicker : null,
        // The composer only resolves to a hidden model when a started thread keeps its own.
        { keepHiddenSelection: true },
      ),
    );
  }

  const selectedModelForPickerWithCustomFallback = (() => {
    const currentOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
    return currentOptions.some((option) => option.slug === selectedModelForPicker)
      ? selectedModelForPicker
      : (normalizeModelSlug(selectedModelForPicker, selectedProvider) ?? selectedModelForPicker);
  })();

  const [composerCursor, setComposerCursor] = useState(() => {
    const value = isLiteralPendingAnswer ? (activePendingProgress?.customAnswer ?? prompt) : prompt;
    return collapseExpandedComposerCursor(value, value.length, isLiteralPendingAnswer);
  });
  const [promptCursorClamper] = useState(createPromptCursorClamper);
  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    editTrigger: editComposerTrigger,
    followCaret: followComposerCaret,
    resolveTrigger: resolveComposerTrigger,
    settleTrigger: settleComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
    resetTrigger: resetComposerTrigger,
  } = useComposerTriggerState(() =>
    isLiteralPendingAnswer ? null : detectComposerTrigger(prompt, prompt.length),
  );
  const [composerMenuHighlight] = useState(createComposerMenuHighlight);
  const { clear: clearComposerHighlight } = composerMenuHighlight;
  const composerSuggestionId = useId();
  const composerSuggestionListId = `${composerSuggestionId}-${encodeURIComponent(draftId ?? activeThreadId ?? "new")}-suggestions`;
  const promptHistoryPositionRef = useRef<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>(null);
  const pendingPromptHistoryRef = useRef<{ targetKey: string } | null>(null);
  const [isComposerFooterCompact, setIsComposerFooterCompact] = useState(false);
  const [isComposerPrimaryActionsCompact, setIsComposerPrimaryActionsCompact] = useState(false);
  const [modelPickerOpen] = useState(() => createStore(() => false));
  const isMobileViewport = useMediaQuery("max-sm");
  const isPaneInputOwner = usePaneInputOwner();
  const view = useOwnerWindow();
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const {
    isComposerFocused,
    setIsComposerFocused,
    isComposerScrollCollapsed,
    setIsComposerScrollCollapsed,
    restoreAfterTimelineReachedEnd,
  } = useComposerFocusState();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const [composerSubmissionError, setComposerSubmissionError] = useState<string | null>(null);
  const [providerInputSubmissionError, setProviderInputSubmissionError] = useState<string | null>(
    null,
  );
  const [composerMenuAnchor, setComposerMenuAnchor] = useState<HTMLDivElement | null>(null);
  const [hasWrappedPrompt, observeWrappedPrompt] = useComposerMultilinePrompt();
  const hasMultilinePrompt = prompt.includes("\n") || hasWrappedPrompt;
  // Mirrors the dictation session, which starts later in this component, so its controls stay
  // on screen while a recording owes the draft its transcript.
  const [voiceSessionOpen, setVoiceSessionOpen] = useState(false);
  const [otherQuestionVoiceOpen, setOtherQuestionVoiceOpen] = useState(false);
  const isComposerCollapsedMobile =
    isMobileViewport &&
    keys.length === 0 &&
    !forceExpandedOnMobile &&
    !isComposerFocused &&
    !hasMultilinePrompt &&
    !voiceSessionOpen &&
    pendingUserInputs.length === 0;

  const composerEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const footerStopRef = useRef<ComposerStopHandle>(null);
  const collapsedStopRef = useRef<ComposerStopHandle>(null);
  const pasteAsTextShortcutUntilRef = useRef(0);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerAttachInputRef = useRef<HTMLInputElement>(null);
  const composerSurfaceRef = useRef<HTMLDivElement>(null);
  const providerInputRejectedRef = useRef(false);
  const composerSelectLockRef = useRef(false);
  const composerMenuItemsRef = useRef<ComposerCommandItem[]>([]);
  const composerBlurFrameRef = useRef<number | null>(null);
  const mobileComposerExpandFrameRef = useRef<number | null>(null);
  const mobileComposerExpandReleaseFrameRef = useRef<number | null>(null);
  const mobileComposerExpandInFlightRef = useRef(false);
  const composerScrollCollapseTimeoutRef = useRef<number | null>(null);
  const composerScrollCollapseEligibleRef = useRef(false);
  const windowRefocusInFlightRef = useRef(false);
  const composerScrollGestureRef = useRef(createComposerScrollGestureState());
  const pendingThreadImportsRef = useRef<Map<string, number>>(new Map());
  const isRevertingCheckpointRef = useRef(isRevertingCheckpoint);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed checkpoint revert flag to a ref read by async handlers
  useLayoutEffect(() => {
    isRevertingCheckpointRef.current = isRevertingCheckpoint;
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to window keydown, blur and the desktop paste-as-text event to arm plain-text paste
  useEffect(() => {
    const armPasteAsTextShortcut = () => {
      // Electron can deliver its native menu action just before the paste
      // event, while browsers normally deliver keydown first. A short deadline
      // bridges both event paths without leaving later pastes in bypass mode.
      pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Node &&
        composerFormRef.current?.contains(event.target) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        armPasteAsTextShortcut();
      }
    };
    const onBlur = () => {
      pasteAsTextShortcutUntilRef.current = 0;
    };
    const onDesktopPasteAsText = () => {
      if (!isPaneInputOwner()) return;
      const activeElement = view.document.activeElement;
      const blocksPasteToFocus =
        activeElement instanceof Element &&
        activeElement.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"]',
        ) !== null;
      if (
        (activeElement instanceof Node && composerFormRef.current?.contains(activeElement)) ||
        (!blocksPasteToFocus && !isPreviewFocused(view.document))
      ) {
        armPasteAsTextShortcut();
      }
    };
    view.addEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
    view.addEventListener("keydown", onKeyDown, true);
    view.addEventListener("blur", onBlur);
    return () => {
      view.removeEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
      view.removeEventListener("keydown", onKeyDown, true);
      view.removeEventListener("blur", onBlur);
    };
  }, [isPaneInputOwner, view]);

  const composerSendState = deriveComposerSendState({
    prompt,
    imageCount:
      composerImages.length + composerFiles.length + (editingQueuedAttachments?.length ?? 0),
    terminalContexts: composerTerminalContexts,
    elementContextCount:
      composerPreviewAnnotations.length +
      composerReviewComments.length +
      composerReferenceContexts.length,
  });
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const compactSlashCommandAvailable =
    composerTrigger?.kind === "slash-command" &&
    !compactThreadUnavailable &&
    prompt.slice(composerTrigger.rangeEnd).trim() === "" &&
    composerImages.length + composerFiles.length === 0 &&
    composerDraft.persistedAttachments.length === 0 &&
    composerTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0;
  const {
    items: composerMenuItems,
    settledTrigger: settledComposerTrigger,
    isLoading: isComposerMenuLoading,
    emptyState: composerMenuEmptyState,
  } = useComposerMenuItems({
    composerTrigger,
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeThreadId,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    providerInstanceEntries,
    modelOptionsByInstance,
    compactSlashCommandAvailable,
    sideChatAvailable: props.sideChatAvailable === true,
    freshSessionAvailable: props.onFreshSession !== undefined,
    captainAvailable: props.onBecomeCaptain !== undefined,
    forkAvailable: props.onForkLatest !== undefined,
    secretAvailable:
      canStorePastedSecrets &&
      !requiresSelections &&
      composerTrigger !== null &&
      !isInsideMarkdownCode(
        activePendingProgress?.customAnswer ?? prompt,
        composerTrigger.rangeEnd,
      ),
    selectedProvider,
    selectedProviderSkills:
      composerTrigger &&
      (activePendingProgress?.customAnswer ?? prompt)[composerTrigger.rangeStart] === ":"
        ? selectedProviderSkills.filter(providerSkillHasFile)
        : selectedProviderSkills,
    selectedProviderSlashCommands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning,
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- search results from the server decide whether text typed past a space is still a name
  useLayoutEffect(() => {
    if (settledComposerTrigger !== composerTrigger) {
      settleComposerTrigger(composerTrigger, settledComposerTrigger);
    }
  });
  const isSlashSkillTrigger = composerTrigger?.kind === "slash-skill";
  const composerMenuOpen =
    isComposerMenuShown(composerTrigger, composerMenuItems.length) &&
    (!isSlashSkillTrigger || composerMenuItems.length > 0);
  const composerSessionKey = `${draftId ?? ""}:${activeThreadId ?? ""}:${isLiteralPendingAnswer}`;
  // Names the session too, so a highlight never carries over to another draft or thread.
  const composerMenuSearchKey = composerTrigger
    ? `${composerSessionKey}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const composerMenuDefaultsToFirst =
    !isSlashSkillTrigger || composerMenuItems[0]?.type === "slash-command";
  /** Reads past the last render: a key can follow the highlight before React commits it. */
  const readActiveComposerMenuItemId = () =>
    resolveComposerMenuActiveItemId({
      items: composerMenuItems,
      currentSearchKey: composerMenuSearchKey,
      defaultToFirst: composerMenuDefaultsToFirst,
      ...composerMenuHighlight.getState(),
    });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed composer menu state to refs and the highlight store read by editor key handlers
  useLayoutEffect(() => {
    composerMenuItemsRef.current = composerMenuItems;
    // A pick from an earlier search must not return when its query does.
    const { highlightedItemId, highlightedSearchKey } = composerMenuHighlight.getState();
    if (
      highlightedItemId !== null &&
      (highlightedSearchKey !== composerMenuSearchKey ||
        !composerMenuItems.some((item) => item.id === highlightedItemId))
    ) {
      clearComposerHighlight();
    }
  });

  const nonPersistedComposerImageIdSet = new Set(nonPersistedComposerImageIds);

  const isComposerApprovalState = activePendingApproval !== null;
  // A send declines the approvals shown here to redirect the agent, so it steers the waiting
  // turn instead of queueing behind it. Approvals the typing guard holds stay unseen and pending.
  const followUpBehavior = pendingApprovals.some(
    (approval) => !heldRequestIds.has(approval.requestId),
  )
    ? "steer"
    : settings.followUpBehavior;
  const composerSuggestionsVisible = composerMenuOpen;
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const isChoiceOnlyPendingQuestion =
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const showComposerTopDrawer = pendingUserInputs.length > 0;
  const showCollapsedMobilePromptRow = isComposerCollapsedMobile;
  const showComposerAttachAction =
    fileStagingLimit !== null &&
    (!activePendingProgress ||
      (supportsQuestionAttachments &&
        activePendingProgress.activeQuestion?.allowCustomAnswer !== false));
  const composerFooterHasWideActions = activePendingProgress !== null;

  const editPromptFromTraits = (edit: (prompt: string) => string) => {
    const currentPrompt = getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const nextPrompt = edit(currentPrompt);
    if (nextPrompt === currentPrompt) return;
    if (nextPrompt === promptRef.current) {
      scheduleComposerFocus();
      return;
    }
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    const nextCursor = collapseExpandedComposerCursor(nextPrompt, nextPrompt.length);
    setComposerCursor(nextCursor);
    setComposerTrigger(detectComposerTrigger(nextPrompt, nextPrompt.length));
    scheduleComposerFocus();
  };
  const editPromptFromTraitsStable = useStableCallback(editPromptFromTraits);
  const promptUltrathink = readPromptUltrathink(prompt);

  const [inlineRestingControlsHost, setInlineRestingControlsHost] = useState<HTMLDivElement | null>(
    null,
  );
  const {
    controlsRef: restingComposerControlsRef,
    attachControls: attachRestingComposerControls,
    hiddenBlockCount: restingControlsHiddenBlockCount,
    iconOnlyBlockCount: restingControlsIconOnlyBlockCount,
    controlsVisible: restingControlsVisible,
  } = useRestingComposerControlsLayout(restingControlsHost ?? inlineRestingControlsHost);
  const {
    attachControls: attachExpandedComposerControls,
    hiddenBlockCount: expandedControlsHiddenBlockCount,
    iconOnlyBlockCount: expandedControlsIconOnlyBlockCount,
  } = useRestingComposerControlsLayout(null, true);
  const pendingPrimaryAction = activePendingProgress
    ? ({
        questionIndex: activePendingProgress.questionIndex,
        isLastQuestion: activePendingProgress.isLastQuestion,
        canAdvance:
          activePendingProgress.canAdvance &&
          !attachmentBlockReason &&
          !(questionPreparations[attachmentTargetKey] ?? 0) &&
          !(activePendingProgress.isLastQuestion && otherQuestionVoiceOpen),
        // activePendingIsResponding is also set for a request that can no longer be answered.
        response:
          activePendingUserInput?.responseCapability === "not_resumable"
            ? "not-resumable"
            : activePendingIsResponding
              ? "submitting"
              : "ready",
        isComplete: Boolean(activePendingResolvedAnswers),
      } satisfies ComposerPendingAnswer)
    : null;
  const hasMessageToSend = composerSendState.hasSendableContent || messageHasPreparingImages;
  const showResumeAction =
    canResume &&
    !composerDraftHasUserContent(composerDraft) &&
    !messageHasPreparingImages &&
    !isEditingQueuedMessage;
  const turnRunning = phase === "running" || (deferredSteering && phase === "connecting");
  // A send waits for compressing images, so they count as attached.
  const holdsNoAttachedContext =
    composerImages.length + composerFiles.length + allPreparingComposerImages.length === 0 &&
    composerSendState.sendableTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0 &&
    composerReferenceContexts.length === 0;
  const codexFeedbackOffered = selectedProvider === "codex" && multipleModelSelections === null;
  const commandRunsLocally = composerRunsDraftLocally({
    text: prompt,
    commandText: composerSendState.trimmedPrompt,
    holdsOnlyText: holdsNoAttachedContext && replyTo === null,
    sideChat: props.sideChatAvailable === true,
    usageLimits:
      props.onUsageLimitsCommand !== undefined && !composerDraftHasNonPromptContent(composerDraft),
    codexFeedback: codexFeedbackOffered,
    freshSession: props.onFreshSession !== undefined,
    fork: props.onForkLatest !== undefined,
    captain: props.onBecomeCaptain !== undefined,
  });
  // `/feedback` runs with a pending reply too, which then stays in the bar.
  const feedbackRunsLocally =
    codexFeedbackOffered &&
    holdsNoAttachedContext &&
    parseCodexFeedbackCommand(composerSendState.trimmedPrompt) !== null;
  const draftRunsLocally = commandRunsLocally || feedbackRunsLocally;
  const composerPrimaryActionFacts = {
    canOperateThread,
    canQueueMessage,
    pendingAction: pendingPrimaryAction,
    isRunning: turnRunning && !draftRunsLocally,
    canInterrupt,
    followUpBehavior,
    canSteer,
    isSendBusy,
    // An answer follows only its own blockers, as submitComposer does.
    sendDisabledReason: activePendingProgress ? attachmentBlockReason : sendDisabledReason,
    isEnvironmentUnavailable: environmentUnavailable !== null,
    providerAvailability: canQueueSelectedProvider
      ? "ready"
      : showProviderUnavailable
        ? "unavailable"
        : "pending",
    isProjectSelectionRequired: projectSelectionRequired,
    isPreparingWorktree,
    isSendHeld: composerSendHeld,
    hasSendableContent: hasMessageToSend || voiceSessionOpen,
    canResume: showResumeAction,
    isEditingQueuedMessage,
  } satisfies Omit<ComposerPrimaryActionInput, "alternateModifier" | "stopPhase">;
  const collapsedComposerStop = useComposerStop({
    runId: activeThread?.runtime?.activeRunId ?? null,
    canInterrupt,
    canOperateThread,
    onInterrupt,
    stopRef: collapsedStopRef,
  });
  // Collapsed only with no pending question; during a run it offers only Stop.
  const collapsedComposerPrimaryAction = resolveComposerPrimaryAction({
    ...composerPrimaryActionFacts,
    pendingAction: null,
    stopPhase: collapsedComposerStop.phase,
    alternateModifier: false,
  });
  const collapsedComposerPrimaryActionDisabled =
    phase === "running" ||
    collapsedComposerPrimaryAction.busy ||
    collapsedComposerPrimaryAction.blocked !== null;
  const collapsedComposerResumes = collapsedComposerPrimaryAction.kind === "resume";
  const collapsedComposerPrimaryActionLabel = composerSendHeld
    ? gt`Sending when ready`
    : collapsedComposerResumes
      ? gt`Resume thread`
      : gt`Send message`;
  const showMobilePendingAnswerActions =
    isMobileViewport &&
    !isComposerCollapsedMobile &&
    !voiceSessionOpen &&
    pendingPrimaryAction !== null;

  const setPrompt = (nextPrompt: string) => {
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
  };

  const addComposerImage = (image: ComposerImageAttachment, addition?: AttachmentAddition) =>
    addComposerDraftImages(attachmentDraftTarget, [image], addition ? { addition } : undefined);

  const addComposerImagesToDraft = (
    images: ComposerImageAttachment[],
    addition?: AttachmentAddition,
  ) => addComposerDraftImages(attachmentDraftTarget, images, addition ? { addition } : undefined);

  const addComposerFilesToDraft = (
    files: ComposerFileAttachment[],
    options?: {
      readonly allowDuplicates?: boolean;
      readonly addition?: AttachmentAddition;
      readonly appendReference?: boolean;
    },
  ) =>
    addComposerDraftFiles(attachmentDraftTarget, files, {
      ...options,
      appendReference: options?.appendReference ?? questionAttachmentTarget === null,
    });

  const removeComposerImageFromDraft = (imageId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    releaseAttachmentUpload(imageId);
    removeComposerDraftImage(attachmentDraftTarget, imageId);
  };

  const removeComposerFileFromDraft = (fileId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    // Release by the draft attachment, not the bare queue key: a hydrated
    // file's upload lives server-side under its persisted attachment id.
    const file = composerFilesRef.current.find((candidate) => candidate.id === fileId);
    if (file) {
      releaseDraftAttachment(file);
    } else {
      releaseAttachmentUpload(fileId);
    }
    removeComposerDraftFile(attachmentDraftTarget, fileId);
  };

  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.addPreviewAnnotation,
  );
  const addComposerDraftReferenceContexts = useComposerDraftStore(
    (store) => store.addReferenceContexts,
  );
  const setComposerDraftReferenceContexts = useComposerDraftStore(
    (store) => store.setReferenceContexts,
  );
  const buildContextClipboardFragment = (contextIds: ReadonlyArray<string>): string | null => {
    const wanted = new Set(contextIds);
    const copiedFiles = new Map<string, File>();
    for (const annotation of composerPreviewAnnotations) {
      if (
        wanted.has(previewAnnotationContextId(annotation.id)) &&
        composerImages.some((image) => image.id === annotation.id)
      ) {
        wanted.add(toKindScopedComposerContextId("image", annotation.id));
      }
    }
    const records: ComposerContextRecord[] = [
      ...composerTerminalContexts
        .filter((c) => wanted.has(terminalContextReference(c).contextId))
        .map(terminalContextRecord),
      ...composerReferenceContexts.filter((record) => wanted.has(record.contextId)),
      ...composerReviewComments
        .filter((c) => wanted.has(reviewCommentContextId(c.id)))
        .map(reviewCommentContextRecord),
      ...composerPreviewAnnotations
        .filter((a) => wanted.has(previewAnnotationContextId(a.id)))
        .map((annotation) =>
          previewAnnotationContextRecord(annotation, {
            screenshotContextId: composerImages.some((image) => image.id === annotation.id)
              ? annotation.id
              : undefined,
          }),
        ),
      ...[...composerImages, ...composerFiles]
        .filter((attachment) =>
          wanted.has(toKindScopedComposerContextId(attachment.type, attachment.id)),
        )
        .flatMap((attachment) => {
          const record = copyableAttachmentContextRecord(
            attachment,
            uploadsByImageId[attachment.id],
          );
          if (!record) return [];
          if (attachment.file) copiedFiles.set(record.attachmentId, attachment.file);
          return [record];
        }),
      ...(activeEditingQueuedAttachments ?? []).flatMap(({ attachment, contextIds }) => {
        if (!isQueuedImageAttachment(attachment) && !isQueuedFileAttachment(attachment)) return [];
        return (contextIds ?? [])
          .filter((contextId) => wanted.has(contextId))
          .map((contextId) =>
            attachmentContextRecord({
              attachment,
              attachmentId: attachment.id,
              contextId,
            }),
          );
      }),
    ];
    if (records.length === 0) return null;
    const fragment = encodeComposerContextFragment({
      version: 1,
      source: { environmentId, ...(activeThread ? { threadId: activeThread.id } : {}) },
      records,
    });
    if (fragment) rememberCopiedComposerAttachments(environmentId, copiedFiles);
    return fragment;
  };
  const saveComposerImageEdit = async (imageId: string, file: File) => {
    if (questionAttachmentTarget && activePendingIsResponding) return null;
    const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
      resize: readResizeImageAttachments(),
    }).catch(() => null);
    if (!prepared?.ok) return null;
    await readComposerImageBytes(prepared.file);
    // The edited bytes replace the old ones under the same id, so its finished upload is stale.
    releaseAttachmentUpload(imageId);
    if (!replaceComposerDraftImageFile(attachmentDraftTarget, imageId, prepared.file)) return null;
    const stored = getComposerDraft(attachmentDraftTarget)?.images.find(
      (image) => image.id === imageId,
    );
    return stored ? { src: stored.previewUrl, file: stored.file } : null;
  };
  const saveComposerImageEditStable = useStableCallback(saveComposerImageEdit);
  // Stable after the callbacks it reads, so the compiler can cache the actions every chip reads.
  const expandImageStable = useStableCallback(expandComposerImage);
  const composerContextActions = { ...composerContextActionsBase, expandImage: expandImageStable };
  const buildContextClipboardFragmentStable = useStableCallback(buildContextClipboardFragment);
  const {
    loadThreadTranscript,
    countReservedAttachments,
    countReservedAttachmentsStable,
    importContextRecords,
    importContextFragment,
    importContextFragmentStable,
  } = useComposerContextImport({
    environmentId,
    linkedEnvironments,
    activeThread,
    activeThreadId,
    composerDraftTarget,
    attachmentDraftTarget,
    attachmentTargetKey,
    questionAttachmentTarget,
    pendingUserInputs,
    composerContextRecords,
    composerImages,
    pendingThreadImportsRef,
    addComposerFilesToDraft,
    removedQueuedAttachments: activeRemovedEditingQueuedAttachments,
    onRestoreQueuedAttachment: onRestoreEditingQueuedAttachment,
  });

  const answeringPendingQuestion = activePendingProgress !== null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the shared prompt ref in step with the committed draft prompt for imperative handlers
  useEffect(() => {
    if (isLiteralPendingAnswer) return;
    // A handoff can fill an empty draft after the composer mounted and took focus; its caret
    // belongs after that text, not at the start where the empty draft left it.
    if (!answeringPendingQuestion && promptRef.current === "" && prompt !== "") {
      const { cursor, trigger } = composerStateAtPromptEnd(prompt);
      setComposerCursor(cursor);
      resetComposerTrigger(trigger);
    }
    promptRef.current = prompt;
  }, [answeringPendingQuestion, isLiteralPendingAnswer, prompt, promptRef, resetComposerTrigger]);
  const composerEditableText = activePendingProgress ? activePendingProgress.customAnswer : prompt;
  const clampedComposerCursor = activePendingProgress
    ? clampCollapsedComposerCursor(composerEditableText, composerCursor, isLiteralPendingAnswer)
    : promptCursorClamper.clamp(prompt, composerCursor);
  if (clampedComposerCursor !== composerCursor) {
    setComposerCursor(clampedComposerCursor);
  }

  if (composerSubmissionError !== null) {
    const nextError = getComposerPromptLengthValidationMessage(prompt, m);
    if (nextError !== composerSubmissionError) {
      setComposerSubmissionError(nextError);
    }
  }

  const providerInputChanged = useInputsChangedWhileActive(providerInputSubmissionError !== null, [
    composerPreviewAnnotations,
    composerReviewComments,
    composerTerminalContexts,
    prompt,
    selectedModel,
    selectedPromptEffort,
    selectedProvider,
  ]);
  if (providerInputChanged) {
    setProviderInputSubmissionError(null);
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the shared images ref in step with committed draft images for async handlers
  useEffect(() => {
    composerImagesRef.current = composerImages;
  }, [composerImages, composerImagesRef]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the shared files ref in step with committed draft files for async handlers
  useEffect(() => {
    composerFilesRef.current = composerFiles;
  }, [composerFiles, composerFilesRef]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the shared terminal contexts ref in step with committed draft contexts for async handlers
  useEffect(() => {
    composerTerminalContextsRef.current = composerTerminalContexts;
  }, [composerTerminalContexts, composerTerminalContextsRef]);

  const lastSyncedPendingInputRef = useRef<{
    requestId: string | null;
    questionId: string | null;
  } | null>(null);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- moves the prompt ref and caret to the end when the pending question or its answer changes externally
  useEffect(() => {
    const nextCustomAnswer = activePendingProgress?.customAnswer;
    if (typeof nextCustomAnswer !== "string") {
      if (lastSyncedPendingInputRef.current !== null) {
        promptRef.current = prompt;
        const { cursor, trigger } = composerStateAtPromptEnd(prompt);
        setComposerCursor(cursor);
        resetComposerTrigger(trigger);
      }
      lastSyncedPendingInputRef.current = null;
      return;
    }

    const nextRequestId = activePendingUserInput?.requestId ?? null;
    const nextQuestionId = activePendingProgress?.activeQuestion?.id ?? null;
    const questionChanged =
      lastSyncedPendingInputRef.current?.requestId !== nextRequestId ||
      lastSyncedPendingInputRef.current?.questionId !== nextQuestionId;
    const textChangedExternally = promptRef.current !== nextCustomAnswer;

    lastSyncedPendingInputRef.current = {
      requestId: nextRequestId,
      questionId: nextQuestionId,
    };

    if (!questionChanged && !textChangedExternally) {
      return;
    }

    promptRef.current = nextCustomAnswer;
    const { cursor, trigger } = composerStateAtPromptEnd(nextCustomAnswer, isLiteralPendingAnswer);
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    clearComposerHighlight();
  }, [
    activePendingProgress?.customAnswer,
    activePendingProgress?.activeQuestion?.id,
    isLiteralPendingAnswer,
    activePendingUserInput?.requestId,
    prompt,
    promptRef,
    resetComposerTrigger,
    clearComposerHighlight,
  ]);

  const composerTargetChanged = useInputsChanged([draftId, activeThreadId]);
  if (composerTargetChanged) {
    setComposerSubmissionError(null);
    setProviderInputSubmissionError(null);
    setIsComposerScrollCollapsed(false);
  }
  const editorResetTargetRef = useRef({ draftId, activeThreadId });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- moves the editor caret and composer trigger to the prompt end after the draft or thread changes
  useEffect(() => {
    const previous = editorResetTargetRef.current;
    if (previous.draftId === draftId && previous.activeThreadId === activeThreadId) return;
    editorResetTargetRef.current = { draftId, activeThreadId };
    const { cursor, trigger } = composerStateAtPromptEnd(promptRef.current, isLiteralPendingAnswer);
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
  }, [draftId, activeThreadId, isLiteralPendingAnswer, promptRef, resetComposerTrigger]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- observes composer form resizes to switch the footer and primary actions between compact layouts
  useLayoutEffect(() => {
    const composerForm = composerFormRef.current;
    if (!composerForm) return;
    const measureComposerFormWidth = () => composerForm.clientWidth;
    const measureFooterCompactness = () => {
      const composerFormWidth = measureComposerFormWidth();
      const footerCompact = shouldUseCompactComposerFooter(composerFormWidth, {
        hasWideActions: composerFooterHasWideActions,
      });
      const primaryActionsCompact =
        footerCompact &&
        shouldUseCompactComposerPrimaryActions(composerFormWidth, {
          hasWideActions: composerFooterHasWideActions,
        });
      return {
        primaryActionsCompact,
        footerCompact,
      };
    };

    const initialCompactness = measureFooterCompactness();
    setIsComposerPrimaryActionsCompact(initialCompactness.primaryActionsCompact);
    setIsComposerFooterCompact(initialCompactness.footerCompact);
    return observeResize(composerForm, () => {
      const nextCompactness = measureFooterCompactness();
      setIsComposerPrimaryActionsCompact((previous) =>
        previous === nextCompactness.primaryActionsCompact
          ? previous
          : nextCompactness.primaryActionsCompact,
      );
      setIsComposerFooterCompact((previous) =>
        previous === nextCompactness.footerCompact ? previous : nextCompactness.footerCompact,
      );
    });
  }, [composerFooterHasWideActions]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads draft images as data URLs and persists them to the draft store, dropping stale results on cleanup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (composerImages.length === 0) {
        clearComposerDraftPersistedAttachments(attachmentDraftTarget);
        return;
      }
      const getPersistedAttachmentsForThread = () =>
        getComposerDraft(attachmentDraftTarget)?.persistedAttachments ?? [];
      try {
        const currentPersistedAttachments = getPersistedAttachmentsForThread();
        const serialized = await serializeComposerImages(
          composerImages,
          currentPersistedAttachments,
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, serialized);
      } catch {
        const currentImageIds = new Set(composerImages.map((image) => image.id));
        const fallbackPersistedAttachments = getPersistedAttachmentsForThread();
        const fallbackPersistedIds: Array<string> = [];
        for (const attachment of fallbackPersistedAttachments) {
          if (currentImageIds.has(attachment.id)) {
            fallbackPersistedIds.push(attachment.id);
          }
        }
        const fallbackPersistedIdSet = new Set(fallbackPersistedIds);
        const fallbackAttachments = fallbackPersistedAttachments.filter((attachment) =>
          fallbackPersistedIdSet.has(attachment.id),
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, fallbackAttachments);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    attachmentDraftTarget,
    clearComposerDraftPersistedAttachments,
    composerImages,
    getComposerDraft,
    syncComposerDraftPersistedAttachments,
  ]);

  const expandComposerForEditorChange = () => {
    suppressActiveComposerScrollGesture(
      composerScrollGestureRef.current,
      window.performance.now(),
      COMPOSER_SCROLL_GESTURE_RESET_MS,
    );
    setIsComposerScrollCollapsed(false);
  };
  const expandComposerForEditorChangeStable = useStableCallback(expandComposerForEditorChange);

  const retainedContextPayloads = useRetainedContextPayloads(composerDraftTargetKey);

  const onPromptChange = (
    nextPrompt: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
    contextIds: string[],
    textChanged: boolean,
    fromHistory = false,
  ) => {
    expandComposerForEditorChange();
    // Typing is when the menu is about to need skills, so it re-checks a
    // snapshot that has aged past its TTL.
    refreshWorkspaceSnapshotOnTyping();
    const updateTrigger = () => {
      if (textChanged) {
        editComposerTrigger(nextPrompt, expandedCursor, cursorAdjacentToMention);
      } else {
        followComposerCaret(nextPrompt, expandedCursor, cursorAdjacentToMention);
      }
    };
    const activeQuestion = activePendingProgress?.activeQuestion;
    if (activeQuestion && pendingUserInputs.length > 0) {
      if (activeQuestion.allowCustomAnswer === false) return;
      setComposerCursor(nextCursor);
      updateTrigger();
      onChangeActivePendingUserInputCustomAnswer(
        activeQuestion.id,
        nextPrompt,
        nextCursor,
        expandedCursor,
        cursorAdjacentToMention,
      );
      return;
    }
    onTypingGuardDraftChange();
    if (textChanged) props.onPromptEdit();
    if (textChanged) pendingPromptHistoryRef.current = null;
    promptRef.current = nextPrompt;
    setPrompt(nextPrompt);
    if (promptHistoryPositionRef.current?.position.recalled !== nextPrompt) {
      promptHistoryPositionRef.current = null;
    }
    if (!isLiteralPendingAnswer) {
      promptCursorClamper.markEditorCursor(nextPrompt, nextCursor);
    }
    setComposerCursor(nextCursor);
    updateTrigger();
    if (contextIds.length === 0 && composerContextRecords.size === 0) return;
    const referenced = new Set(contextIds);
    const retained = retainedContextPayloads;

    const liveTerminalIds = new Set<string>(
      composerTerminalContexts.map((context) => terminalContextReference(context).contextId),
    );
    const restoredTerminals = [...referenced].flatMap((contextId) => {
      if (liveTerminalIds.has(contextId)) return [];
      const context = retained.terminals.get(contextId);
      return context ? [context] : [];
    });
    const nextTerminals = [
      ...composerTerminalContexts.filter((context) =>
        referenced.has(terminalContextReference(context).contextId),
      ),
      ...restoredTerminals,
    ];
    for (const context of composerTerminalContexts) {
      const contextId = terminalContextReference(context).contextId;
      if (!referenced.has(contextId)) retained.terminals.set(contextId, context);
    }
    if (nextTerminals.length !== composerTerminalContexts.length || restoredTerminals.length > 0) {
      setComposerDraftTerminalContexts(composerDraftTarget, nextTerminals);
    }

    const liveReferenceIds = new Set<string>(
      composerReferenceContexts.map((record) => record.contextId),
    );
    const restoredReferences = [...referenced].flatMap((contextId) => {
      if (liveReferenceIds.has(contextId)) return [];
      const record = retained.references.get(contextId);
      return record ? [record] : [];
    });
    const nextReferences = [
      ...composerReferenceContexts.filter((record) => referenced.has(record.contextId)),
      ...restoredReferences,
    ];
    for (const record of composerReferenceContexts) {
      if (!referenced.has(record.contextId)) retained.references.set(record.contextId, record);
    }
    if (
      nextReferences.length !== composerReferenceContexts.length ||
      restoredReferences.length > 0
    ) {
      setComposerDraftReferenceContexts(composerDraftTarget, nextReferences);
    }

    for (const comment of composerReviewComments) {
      const contextId = reviewCommentContextId(comment.id);
      if (!referenced.has(contextId)) {
        retained.reviewComments.set(contextId, comment);
        removeComposerDraftReviewComment(composerDraftTarget, comment.id);
      }
    }
    const liveReviewIds = new Set<string>(
      composerReviewComments.map((comment) => reviewCommentContextId(comment.id)),
    );
    for (const contextId of referenced) {
      if (liveReviewIds.has(contextId)) continue;
      const comment = retained.reviewComments.get(contextId);
      if (comment) {
        addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
      }
    }

    const attachmentChanges = reconcileAttachmentContextReferences({
      referencedContextIds: referenced,
      files: composerFiles,
      queuedAttachments: (activeEditingQueuedAttachments ?? []).map(
        ({ attachment, contextIds }) => ({
          attachment,
          contextIds: contextIds ?? [],
        }),
      ),
      removedQueuedAttachments: activeRemovedEditingQueuedAttachments ?? [],
      fromHistory,
      images: composerImages,
      previewAnnotations: composerPreviewAnnotations,
      retained: retainedContextPayloads,
    });
    for (const annotationId of attachmentChanges.annotationIdsToRemove) {
      removeComposerDraftPreviewAnnotation(composerDraftTarget, annotationId);
    }
    for (const restored of attachmentChanges.annotationsToRestore) {
      if (restored.image) addComposerDraftImages(attachmentDraftTarget, [restored.image]);
      addComposerDraftPreviewAnnotation(composerDraftTarget, restored.annotation, {
        appendReference: false,
      });
    }
    for (const fileId of attachmentChanges.filesToRemove) {
      removeComposerDraftFile(attachmentDraftTarget, fileId);
    }
    if (attachmentChanges.filesToRestore.length > 0) {
      addComposerDraftFiles(attachmentDraftTarget, attachmentChanges.filesToRestore, {
        allowDuplicates: true,
      });
    }
    for (const attachmentId of attachmentChanges.queuedAttachmentIdsToRemove) {
      onRemoveEditingQueuedAttachment(attachmentId);
    }
    for (const attachment of attachmentChanges.queuedAttachmentsToRestore) {
      onRestoreEditingQueuedAttachment?.(attachment);
    }
  };
  const onPromptChangeStable = useStableCallback(onPromptChange);

  const pendingPromptCursorRef = useRef<{
    targetKey: string;
    prompt: string;
    expandedCursor: number;
  } | null>(null);

  const applyPromptReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: {
      expectedText?: string;
      expandedCursorAfterReplace?: number;
      focusEditorAfterReplace?: boolean;
      citationComment?: {
        start: number;
        sourceAnchor: AssistantCitationSourceAnchor | undefined;
        insertedSpaces: ComposerCitationCommentRequest["insertedSpaces"];
      };
    },
  ): boolean => {
    if (
      activePendingUserInput &&
      activePendingProgress?.activeQuestion?.allowCustomAnswer === false
    ) {
      return false;
    }
    const currentText = promptRef.current;
    const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
    const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
    if (
      options?.expectedText !== undefined &&
      currentText.slice(safeStart, safeEnd) !== options.expectedText
    ) {
      return false;
    }
    const next = replaceTextRange(promptRef.current, rangeStart, rangeEnd, replacement);
    const nextCursor = collapseExpandedComposerCursor(
      next.text,
      options?.expandedCursorAfterReplace ?? next.cursor,
      isLiteralPendingAnswer,
    );
    const nextExpandedCursor = expandCollapsedComposerCursor(
      next.text,
      nextCursor,
      isLiteralPendingAnswer,
    );
    if (options?.citationComment) {
      composerEditorRef.current?.requestCitationComment({
        previousValue: currentText,
        value: next.text,
        citationStart: options.citationComment.start,
        sourceAnchor: options.citationComment.sourceAnchor,
        insertedSpaces: options.citationComment.insertedSpaces,
      });
    }
    promptRef.current = next.text;
    pendingPromptCursorRef.current = {
      targetKey: attachmentTargetKeyRef.current,
      prompt: next.text,
      expandedCursor: nextExpandedCursor,
    };
    const activePendingQuestion = activePendingProgress?.activeQuestion;
    if (activePendingQuestion && activePendingUserInput) {
      onChangeActivePendingUserInputCustomAnswer(
        activePendingQuestion.id,
        next.text,
        nextCursor,
        nextExpandedCursor,
        isLiteralPendingAnswer,
      );
    } else {
      setPrompt(next.text);
      onTypingGuardDraftChange();
    }
    setComposerCursor(nextCursor);
    setComposerTrigger(
      isLiteralPendingAnswer ? null : detectComposerTrigger(next.text, nextExpandedCursor),
    );
    if (options?.focusEditorAfterReplace !== false) {
      window.requestAnimationFrame(() => {
        if (promptRef.current !== next.text) return;
        composerEditorRef.current?.focusAt(nextCursor);
      });
    }
    return true;
  };
  const applyPromptReplacementStable = useStableCallback(applyPromptReplacement);

  const navigate = useNavigate();
  const dictationDisabled =
    !canOperateThread ||
    environmentUnavailable !== null ||
    projectSelectionRequired ||
    activePendingIsResponding ||
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const openDraftRoute = () =>
    void navigate(
      threadRouteLocation(
        routeKind === "draft" && typeof composerDraftTarget === "string"
          ? { kind: "draft", draftId: composerDraftTarget }
          : { kind: "server", threadRef: routeThreadRef },
      ),
    );
  const activeQuestionForSpeech = activePendingProgress?.activeQuestion ?? null;
  const questionVoicePersistentDraft =
    questionAttachmentTarget &&
    activeThreadId &&
    questionRequest &&
    activePendingProgress &&
    activeQuestionForSpeech
      ? createPendingUserInputVoicePersistentDraft({
          environmentId,
          threadId: activeThreadId,
          requestId: questionRequest.requestId,
          question: activeQuestionForSpeech,
          questionIndex: activePendingProgress.questionIndex,
          onOpen: () =>
            void navigate(threadRouteLocation({ kind: "server", threadRef: routeThreadRef })),
        })
      : undefined;
  const speechInput = useEnvironmentSpeechInput({
    allowDraftEdits: true,
    waitForDraft: (signal) => composerEditorRef.current?.waitForComposition(signal),
    waitForSubmission: (signal) => pendingDraftWork.wait(attachmentTargetKey, signal),
    environmentId,
    projectId: activeProjectId,
    ownerKey: questionAttachmentTarget ?? composerDraftTargetKey,
    disabled: dictationDisabled,
    disconnected: environmentUnavailable !== null || !canOperateThread,
    label: activeThread?.title ?? null,
    partialText: false,
    persistentDraft: questionAttachmentTarget
      ? questionVoicePersistentDraft
      : {
          readStoredText: () =>
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ?? "",
          commitStoredText: (text) => setComposerDraftPrompt(composerDraftTarget, text),
          open: openDraftRoute,
        },
    appendBoundary:
      settings.composerRichTextEnabled && !isLiteralPendingAnswer
        ? richTextAppendBoundary
        : undefined,
    readDraft: () => ({
      text: promptRef.current,
      selection: composerEditorRef.current?.readSelectionRange("dictation") ?? {
        start: promptRef.current.length,
        end: promptRef.current.length,
      },
    }),
    commitDraft: (text, selection) =>
      applyPromptReplacementStable(0, promptRef.current.length, text, {
        expandedCursorAfterReplace: selection.start,
        focusEditorAfterReplace: !backgroundThread,
      }),
  });
  const { blocksSubmission: voiceInputActive, submitAfterDictation } = speechInput;
  if (voiceSessionOpen !== voiceInputActive) setVoiceSessionOpen(voiceInputActive);
  // Another question in the same card may still be recording or transcribing while on the last question.
  const otherQuestionVoiceActive =
    speechInput.busyElsewhere &&
    activeThreadId !== null &&
    activePendingUserInput !== null &&
    hasActiveVoiceInputForQuestionRequest(
      environmentId,
      activeThreadId,
      activePendingUserInput.requestId,
      activePendingUserInput.questions,
    );
  if (otherQuestionVoiceOpen !== otherQuestionVoiceActive) {
    setOtherQuestionVoiceOpen(otherQuestionVoiceActive);
  }
  const citationVoiceDraft = createComposerCitationVoiceDraft({
    label: activeThread?.title ?? null,
    composerDraftTarget,
    composerDraftTargetKey,
    questionAttachmentTarget,
    questionVoicePersistentDraft,
    openDraftRoute,
  });
  const committedQuestionVoiceDraftRef = useRef<{
    readonly draftKey: string;
    readonly draft: VoiceInputPersistentDraft;
  } | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the active question draft for citation saves that run during thread switches
  useLayoutEffect(() => {
    committedQuestionVoiceDraftRef.current =
      questionAttachmentTarget && questionVoicePersistentDraft
        ? { draftKey: `${composerDraftTargetKey}\u0000answer`, draft: questionVoicePersistentDraft }
        : null;
  });
  const canSendVoiceMessage =
    (routeKind === "server" || _isLocalDraftThread) &&
    activeThread !== undefined &&
    !submissionBlocked &&
    !composerSendHeld &&
    !messageHasPreparingImages &&
    !isComposerApprovalState &&
    multipleModelSelections === null &&
    !isEditingQueuedMessage &&
    activePendingProgress === null &&
    pendingUserInputs.length === 0 &&
    canQueueVoiceMessage({
      text: prompt,
      attachments: [...composerImages, ...composerFiles],
    });
  const micDisabled = dictationDisabled && !speechInput.destinationDisconnected;
  const dictationShortcutLabel = useDictationShortcut({
    keybindings,
    speech: speechInput,
    disabled: micDisabled,
    terminalOpen,
    isModelPickerOpen: modelPickerOpen.getState,
    ...(backgroundThread ? { targetRef: composerFormRef } : {}),
  });

  const readComposerSnapshot = (): {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  } => {
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      return editorSnapshot;
    }
    return {
      value: promptRef.current,
      cursor: composerCursor,
      expandedCursor: expandCollapsedComposerCursor(
        promptRef.current,
        composerCursor,
        isLiteralPendingAnswer,
      ),
      contextIds: isLiteralPendingAnswer ? [] : collectInlineContextIds(promptRef.current),
    };
  };
  const readComposerSnapshotStable = useStableCallback(readComposerSnapshot);
  const downloadSpeechModel = useStableCallback(() => void speechInput.setup.download());
  const cancelSpeechModelDownload = useStableCallback(
    () => void speechInput.setup.cancelDownload(),
  );
  const startSetupRecording = useStableCallback(() => void speechInput.setup.startRecording());

  const resolveActiveComposerTrigger = (): {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  } => {
    const snapshot = readComposerSnapshot();
    return {
      snapshot,
      trigger: isLiteralPendingAnswer
        ? null
        : resolveComposerTrigger(snapshot.value, snapshot.expandedCursor),
    };
  };

  const { onUsageLimitsCommand, onFreshSession, onForkLatest, onBecomeCaptain } = props;
  const skillTextSessionKey = `${environmentId}:${gitCwd}:${draftId ?? ""}:${activeThreadId ?? ""}:${isLiteralPendingAnswer}`;
  const insertSkillText = useStableCallback(
    (input: {
      sessionKey: string;
      targetKey: string;
      prompt: string;
      trigger: ComposerTrigger;
      instructions: string | null;
    }) => {
      if (
        !composerEditorRef.current ||
        input.sessionKey !== skillTextSessionKey ||
        input.targetKey !== attachmentTargetKey ||
        promptRef.current !== input.prompt
      )
        return;
      const selection = composerEditorRef.current.readSelectionRange();
      if (selection.start !== input.trigger.rangeEnd || selection.end !== input.trigger.rangeEnd)
        return;
      if (input.instructions === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't insert skill instructions. Choose a complete, readable local skill file.`,
        });
        return;
      }
      const lengthError = answeringPendingQuestion
        ? null
        : getComposerPromptLengthValidationMessage(
            `${input.prompt.slice(0, input.trigger.rangeStart)}${input.instructions}\n${input.prompt.slice(input.trigger.rangeEnd)}`,
            m,
          );
      if (lengthError !== null) {
        toastManager.add({ type: "error", title: lengthError });
        return;
      }
      if (
        applyPromptReplacement(
          input.trigger.rangeStart,
          input.trigger.rangeEnd,
          `${input.instructions}\n`,
          {
            expectedText: input.prompt.slice(input.trigger.rangeStart, input.trigger.rangeEnd),
          },
        )
      )
        clearComposerHighlight();
    },
  );
  const onSelectComposerItem = (item: ComposerCommandItem) => {
    if (composerSelectLockRef.current) return;
    composerSelectLockRef.current = true;
    window.requestAnimationFrame(() => {
      composerSelectLockRef.current = false;
    });
    const { snapshot, trigger } = resolveActiveComposerTrigger();
    if (!trigger) return;
    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, environmentId, gitCwd)) return;
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        clearComposerHighlight();
      }
      return;
    }
    if (item.type === "slash-command") {
      if (item.command === "model") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          clearComposerHighlight();
          modelPickerOpen.setState(true);
        }
        return;
      }
      if (item.command === "secret") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          clearComposerHighlight();
          startAddingSecret(trigger.rangeStart);
        }
        return;
      }
      if (item.command === "clear" || item.command === "fork" || item.command === "captain") {
        const clearCommand = () => {
          if (readComposerSnapshot().value !== snapshot.value) return false;
          // Sending /fork refuses a draft with attachments or context; the menu matches it.
          if (item.command === "fork") {
            const draft = getComposerDraft(composerDraftTarget);
            if (
              (draft && composerDraftHasUserContent({ ...draft, prompt: "" })) ||
              countPreparingComposerImages(composerDraftTargetKey) > 0
            )
              return false;
          }
          const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
            expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          });
          if (applied) clearComposerHighlight();
          return applied;
        };
        if (item.command === "fork") void onForkLatest?.(clearCommand);
        else if (clearCommand()) {
          if (item.command === "captain") void onBecomeCaptain?.();
          else onFreshSession?.();
        }
        return;
      }
      if (item.command === "side" || item.command === "btw") {
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          trigger.rangeEnd,
          `/${item.command} `,
          { expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd) },
        );
        if (applied) clearComposerHighlight();
        return;
      }
      return;
    }
    if (item.type === "provider-slash-command") {
      if (
        item.command.name === USAGE_LIMITS_COMMAND.name &&
        onUsageLimitsCommand &&
        !composerDraftHasNonPromptContent(getComposerDraft(composerDraftTarget))
      ) {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          clearComposerHighlight();
          onUsageLimitsCommand();
        }
        return;
      }
      const replacement = `/${item.command.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        clearComposerHighlight();
      }
      return;
    }
    if (item.type === "skill") {
      if (snapshot.value[trigger.rangeStart] === ":") {
        if (!environmentId || !gitCwd) return;
        const workKey = attachmentTargetKey;
        if (pendingDraftWork.has(workKey)) return;
        void pendingDraftWork.readSkillText(workKey, async () => {
          const result = await executeAtomQuery(
            appAtomRegistry,
            projectEnvironment.readFile({
              environmentId,
              input: { cwd: gitCwd, relativePath: item.skill.path },
            }),
            { refresh: true, signal: AbortSignal.timeout(15_000) },
          );
          insertSkillText({
            sessionKey: skillTextSessionKey,
            targetKey: workKey,
            prompt: snapshot.value,
            trigger,
            instructions:
              result._tag === "Success" ? providerSkillInstructions(result.value) : null,
          });
        });
        return;
      }
      const replacement = `$${item.skill.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        clearComposerHighlight();
      }
      return;
    }
    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !composerMenuItemsRef.current.some((candidate) => candidate.id === item.id)
      ) {
        return;
      }
      const comment = buildPullRequestReferenceContext(item.pullRequest);
      const replacement = `${formatInlineContextReference(reviewCommentContextReference(comment))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftReviewComment(composerDraftTarget, comment, {
          appendReference: false,
        });
        clearComposerHighlight();
      }
      return;
    }
    if (item.type === "thread" || item.type === "model" || item.type === "environment") {
      if (trigger.kind !== "path") return;
      const { record } = item;
      const replacement = `${formatInlineContextReference(referenceContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftReferenceContexts(attachmentDraftTarget, [record], {
          appendReference: false,
        });
        clearComposerHighlight();
      }
      return;
    }
  };
  const onSelectComposerItemStable = useStableCallback(onSelectComposerItem);

  const onDismissComposerMenuStable = useStableCallback(() => {
    dismissComposerTrigger(composerTrigger);
  });

  const nudgeComposerMenuHighlight = (key: "ArrowDown" | "ArrowUp") => {
    if (composerMenuItems.length === 0) return;
    const activeItemId = readActiveComposerMenuItemId();
    const highlightedIndex = composerMenuItems.findIndex((item) => item.id === activeItemId);
    const normalizedIndex = highlightedIndex >= 0 ? highlightedIndex : key === "ArrowDown" ? -1 : 0;
    const offset = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      (normalizedIndex + offset + composerMenuItems.length) % composerMenuItems.length;
    const nextItem = composerMenuItems[nextIndex];
    composerMenuHighlight.setState({
      highlightedItemId: nextItem?.id ?? null,
      highlightedSearchKey: composerMenuSearchKey,
    });
  };

  const blurMobileComposerAfterSend = () => {
    if (!isSoftwareKeyboardOpen) return;
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    const activeElement = view.document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    setIsComposerFocused(false);
  };

  const shouldBlurMobileComposerOnSubmit = () => {
    if (!isSoftwareKeyboardOpen) return false;
    if (isSendBusy || submissionBlocked || phase === "running") {
      return false;
    }
    if (activePendingProgress) {
      return activePendingProgress.isLastQuestion && Boolean(activePendingResolvedAnswers);
    }
    return hasMessageToSend;
  };

  const submitComposerRef = useRef<
    (
      dispatchMode?: ComposerDispatchMode,
      submissionIntent?: ComposerSubmissionIntent,
      options?: {
        readonly afterDictation?: boolean;
        readonly approvalsAtSend?: ReadonlyArray<PendingApproval>;
        readonly fromShortcut?: boolean;
      },
    ) => void
  >(() => {});
  const turnActive = phase === "running" || phase === "connecting";
  const draftHasContent = composerDraftHasUserContent(composerDraft);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the server ends the turn, so the draft written during it is marked while both are there
  useLayoutEffect(() => {
    if (turnActive && draftHasContent) markFollowUpDraft(composerDraftTarget);
  }, [turnActive, draftHasContent, composerDraftTarget]);
  // Send-and-next shares its default chord with steer/queue and Send now. While the thread still
  // looks like it means those, the chord must not leave it.
  const readSendAndNextChord = (event: KeyboardEvent) => {
    const { sendsQueuedMessage, followsUp } = sendAndNextChordMeanings({
      event,
      keybindings,
      context: () => getShortcutContext(event.target),
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isDraftThread: routeKind === "draft",
      sendShortcut: settings.sendShortcut,
      prompt: promptRef.current,
    });
    return {
      sendsQueuedMessage,
      staysInThread: followsUp && (isFollowUpDraft(composerDraftTarget) || threadOwesWork()),
    };
  };
  const submitComposer = (
    event?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    options?: {
      readonly afterDictation?: boolean;
      readonly approvalsAtSend?: ReadonlyArray<PendingApproval>;
      readonly fromShortcut?: boolean;
      readonly ctrlEnter?: boolean;
      readonly sendsQueuedMessage?: boolean;
      readonly staysInThread?: boolean;
    },
  ): Promise<void> | null => {
    const sendIntent = options?.staysInThread ? "foreground" : submissionIntent;
    if (voiceInputActive && !options?.afterDictation) {
      event?.preventDefault();
      const deliverVoiceMessage =
        speechInput.state.phase === "recording" &&
        canSendVoiceMessage &&
        !hasPendingKeys(attachmentTargetKey) &&
        !pendingDraftWork.has(attachmentTargetKey) &&
        readCanQueueComposerMessage(environmentId)
          ? onPrepareVoiceSend(
              dispatchMode ??
                resolveComposerDispatchMode({
                  running: turnRunning,
                  alternateModifier: false,
                  activeTurnDefault: followUpBehavior,
                  canSteer,
                }),
              sendIntent,
            )
          : null;
      if (deliverVoiceMessage) {
        void speechInput.send(deliverVoiceMessage);
        return null;
      }
      if (speechInput.freezesEditor) return null;
      const queuedOwnerKey = attachmentTargetKey;
      const cancelGeneration = composerAttachmentCancelGeneration(queuedOwnerKey);
      // The typing guard may still hide an approval, which the user has not seen.
      const approvalsAtSend = pendingApprovals.filter(
        (approval) => !heldRequestIds.has(approval.requestId),
      );
      submitAfterDictation(() => {
        if (composerAttachmentCancelGeneration(queuedOwnerKey) !== cancelGeneration) return;
        if (composerMountedRef.current && attachmentTargetKeyRef.current === queuedOwnerKey) {
          submitComposerRef.current(dispatchMode, sendIntent, {
            afterDictation: true,
            approvalsAtSend,
          });
        }
      });
      return null;
    }
    if (
      (activePendingProgress?.isLastQuestion && otherQuestionVoiceActive) ||
      speechInput.preparing ||
      hasPendingKeys(attachmentTargetKey) ||
      submissionBlocked ||
      !(activePendingProgress
        ? readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
        : readCanQueueComposerMessage(environmentId))
    ) {
      event?.preventDefault();
      return null;
    }
    if (composerSendHeld) {
      event?.preventDefault();
      return null;
    }
    if (
      options?.approvalsAtSend &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      hasNewApproval(options.approvalsAtSend, pendingApprovals)
    ) {
      // Show the approval that held the draft, even if the typing guard still hides it.
      onTypingGuardSend();
      return null;
    }
    // Sending now would leave a still-compressing image out of the answer, so wait for it.
    if (
      activeThreadId &&
      questionAttachmentTarget &&
      submitAfterPreparingImages(() => submitComposerRef.current(dispatchMode, sendIntent))
    ) {
      event?.preventDefault();
      return null;
    }
    if (notifyIfDraftWorkPending(attachmentTargetKey, m)) {
      event?.preventDefault();
      return null;
    }
    if (
      options?.sendsQueuedMessage &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      onSteerNextQueuedMessage()
    ) {
      return null;
    }
    if (
      options?.fromShortcut &&
      // Send-and-next shares Mod+Shift+Enter with the queue shortcut when sending needs a modifier,
      // and migrated non-Mac configs keep composer Mod+Enter after prepended Ctrl+Enter.
      ((submissionIntent === "next" &&
        (composerRequiresModifier(settings.sendShortcut, promptRef.current) ||
          (options.ctrlEnter === true && !isMacPlatform(navigator.platform)))) ||
        (submissionIntent === "alternate" &&
          (dispatchMode === "steer" ||
            (options.ctrlEnter === true && !isMacPlatform(navigator.platform))))) &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      promptRef.current.trim().length === 0 &&
      !composerDraftHasUserContent(getComposerDraft(composerDraftTarget)) &&
      countPreparingComposerImages(attachmentTargetKey) === 0 &&
      onSteerNextQueuedMessage()
    ) {
      return null;
    }
    // An empty draft has nothing to send; Enter does what the Resume thread button does.
    if (showResumeAction && !activePendingProgress) {
      event?.preventDefault();
      if (!isSendBusy && environmentUnavailable === null) onResume();
      return null;
    }
    let sending: Promise<void> | null = null;
    const submission = submitComposerDraft({
      resolve: m,
      prompt: promptRef.current,
      submissionTarget,
      event,
      onSend: (sendEvent) => {
        providerInputRejectedRef.current = false;
        sending = onSend(
          sendEvent,
          dispatchMode ??
            resolveComposerDispatchMode({
              running: turnRunning,
              alternateModifier: false,
              activeTurnDefault: followUpBehavior,
              canSteer,
            }),
          sendIntent,
        );
        return !providerInputRejectedRef.current;
      },
    });
    setComposerSubmissionError(submission.validationMessage);
    if (!submission.didDispatch) return null;
    onTypingGuardSend();
    if (shouldBlurMobileComposerOnSubmit()) {
      blurMobileComposerAfterSend();
    }
    return sending;
  };
  const submitComposerStable = useStableCallback(submitComposer);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed submission handler to the send held for compressing images
  useLayoutEffect(() => {
    submitComposerRef.current = (mode, intent, options) =>
      void submitComposerStable(undefined, mode, intent, options);
  }, [submitComposerStable]);
  useDictationSubmissionShortcut({
    enabled: voiceInputActive && !speechInput.preparing,
    onKeyDown: (event) => {
      const intent = composerSubmissionIntentForKey({
        event,
        keybindings,
        context: getShortcutContext(event.target),
        isSoftwareKeyboardOpen,
        hasSoftwareKeyboard,
        isDraftThread: routeKind === "draft",
        isRunning: turnRunning,
        sendShortcut: settings.sendShortcut,
        prompt: promptRef.current,
      });
      if (!intent) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      submitComposer(
        undefined,
        resolveComposerDispatchMode({
          running: turnRunning,
          alternateModifier: intent === "alternate",
          canSteer,
          activeTurnDefault: followUpBehavior,
        }),
        intent === "next" && readSendAndNextChord(event).staysInThread ? "foreground" : intent,
      );
    },
  });
  const handleSubmitMessage = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const alternateModifier = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    submitComposer(
      event,
      resolveComposerDispatchMode({
        running: turnRunning,
        alternateModifier,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
      turnRunning && alternateModifier ? "alternate" : undefined,
    );
  };
  const handleSubmitMessageStable = useStableCallback(handleSubmitMessage);
  const submitCitationAndSend = () =>
    submitComposer(
      undefined,
      resolveComposerDispatchMode({
        running: turnRunning,
        alternateModifier: false,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
    ) !== null;
  const submitCitationAndSendStable = useStableCallback(submitCitationAndSend);
  // A question or another thread took the editor while a citation comment was
  // unsaved. Keep the comment in the prompt that comes back afterward.
  const saveCitationDraftToPrompt = (
    replacedValue: string,
    savedValue: string,
    draftKey: string,
  ) => {
    const previousQuestion = committedQuestionVoiceDraftRef.current;
    if (previousQuestion && previousQuestion.draftKey === draftKey) {
      if (previousQuestion.draft.readStoredText() !== replacedValue) return;
      previousQuestion.draft.commitStoredText(savedValue);
      return;
    }
    if (draftKey !== composerDraftTargetKey) {
      // The editor's layout effect runs before this component's, so the ref still holds the thread being left.
      const previousTarget = committedComposerDraftTargetRef.current;
      if (composerTargetKey(previousTarget) !== draftKey) return;
      if ((getComposerDraft(previousTarget)?.prompt ?? "") !== replacedValue) return;
      setComposerDraftPrompt(previousTarget, savedValue);
      return;
    }
    if (replacedValue !== prompt) return;
    if (promptRef.current === replacedValue) promptRef.current = savedValue;
    setPrompt(savedValue);
  };
  const saveCitationDraftToPromptStable = useStableCallback(saveCitationDraftToPrompt);
  const compactThreadContext = () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      compactDisabled ||
      noProviderAvailable ||
      activePendingApproval !== null ||
      pendingUserInputs.length > 0 ||
      phase === "running" ||
      isSendBusy ||
      !activeThreadId
    ) {
      return;
    }
    onCompactContext();
  };
  const compactThreadContextStable = useStableCallback(compactThreadContext);
  const expandMobileComposer = () => {
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    if (mobileComposerExpandFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
    }
    if (mobileComposerExpandReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
    }
    mobileComposerExpandInFlightRef.current = true;
    setIsComposerFocused(true);
    mobileComposerExpandFrameRef.current = window.requestAnimationFrame(() => {
      mobileComposerExpandFrameRef.current = null;
      composerEditorRef.current?.focusWhereLeft();
      mobileComposerExpandReleaseFrameRef.current = window.requestAnimationFrame(() => {
        mobileComposerExpandReleaseFrameRef.current = null;
        mobileComposerExpandInFlightRef.current = false;
      });
    });
  };
  const expandMobileComposerStable = useStableCallback(expandMobileComposer);

  const nextPrompt = useNextPromptSuggestion({
    environmentId,
    threadId: routeKind === "server" ? activeThreadId : null,
    enabled: settings.promptSuggestionsEnabled,
    latestRun: activeThreadShell?.latestRun,
    runs: activeThreadRuns,
  });
  // Matches when the editor shows its placeholder, so a key never accepts text the user cannot see.
  const offer =
    nextPrompt.suggestion !== null &&
    !speechInput.freezesEditor &&
    composerContextRecords.size === 0 &&
    !isComposerApprovalState &&
    activePendingProgress === null &&
    !projectSelectionRequired &&
    !showProviderUnavailable
      ? nextPrompt.suggestion
      : null;
  const promptSuggestion =
    offer !== null && prompt === "" ? { text: offer.text, dismiss: nextPrompt.dismiss } : null;

  const canRecallPromptHistory = useStableCallback(
    (targetKey: string, edge: "start" | "end") =>
      composerDraftTargetKey === targetKey &&
      pendingUserInputs.length === 0 &&
      composerImagesRef.current.length === 0 &&
      composerFilesRef.current.length === 0 &&
      composerTerminalContextsRef.current.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerEditorRef.current?.isCaretOnVisualEdge(edge) === true,
  );

  const composerCommandKeys = (keyEvent?: KeyboardEvent) =>
    composerCommandKeyHandler({
      keybindings,
      getShortcutContext,
      sendShortcut: settings.sendShortcut,
      composerRichTextEnabled: settings.composerRichTextEnabled,
      routeKind,
      turnRunning,
      canSteer,
      followUpBehavior,
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isLiteralPendingAnswer,
      isEditingQueuedMessage,
      readPromptHistory,
      canRecallPromptHistory,
      pendingPromptHistoryRef,
      promptHistoryPositionRef,
      composerDraftTarget,
      promptRef,
      promptSuggestion,
      composerEditorRef,
      composerMenuItemsRef,
      readActiveComposerMenuItemId,
      setComposerDraftPrompt,
      setComposerDraftReferenceContexts,
      setComposerCursor,
      setComposerTrigger,
      clearComposerHighlight,
      dismissComposerTrigger,
      nudgeComposerMenuHighlight,
      onSelectComposerItem,
      resolveActiveComposerTrigger,
      readComposerSnapshot,
      applyPromptReplacement,
      submitComposer: (submitEvent, mode, intent) =>
        submitComposer(submitEvent, mode, intent, {
          fromShortcut: true,
          ctrlEnter:
            keyEvent?.key === "Enter" &&
            keyEvent.ctrlKey &&
            !keyEvent.metaKey &&
            !keyEvent.shiftKey &&
            !keyEvent.altKey,
          ...(intent === "next" && keyEvent ? readSendAndNextChord(keyEvent) : {}),
        }),
      onEditLatestQueuedMessage,
      onCancelQueuedMessageEdit,
    });
  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem?: boolean) => {
    if (key === "Escape" && composerSendHeld && !event.isComposing) {
      cancelHeldSend();
      return true;
    }
    return composerCommandKeys(event).onComposerCommandKey(key, event, isTaskItem);
  };

  const {
    stashShortcut,
    stashDraft,
    stashQueue,
    isStashMenuOpen,
    closeStashMenu,
    stashPulseKey,
    stashSendAllBlockedReason,
    restoreStashEntryStable,
    deleteStashEntryStable,
    sendAllStashEntriesStable,
    toggleStashMenuStable,
  } = useComposerStash({
    environmentId,
    linkedEnvironments,
    composerDraftTarget,
    attachmentDraftTarget,
    composerDraft,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    keybindings,
    terminalOpen,
    isPaneInputOwner,
    routeKind,
    projectSelectionRequired,
    isRevertingCheckpoint,
    isEditingQueuedMessage,
    pendingUserInputs,
    activePendingProgress,
    canQueueMessage,
    canQueueSelectedProvider,
    isSendBusy,
    sendDisabledReason,
    prompt,
    composerMenuOpen,
    isComposerModelPickerOpen: modelPickerOpen.getState,
    isComposerCollapsedMobile,
    composerPreviewAnnotations,
    composerReviewComments,
    composerReferenceContexts,
    attachmentTargetKeyRef,
    composerDraftTargetKeyRef,
    hasPendingKeys: keys.length > 0,
    composerEditorRef,
    isRevertingCheckpointRef,
    pendingThreadImportsRef,
    setComposerCursor,
    setComposerTrigger,
    importContextRecords,
    expandMobileComposer: expandMobileComposerStable,
    submitComposer: submitComposerStable,
    editingQueuedMessage:
      activeEditingQueuedAttachments !== null && onMoveEditingQueuedMessageToStash
        ? {
            canMoveToStash: canMoveEditingQueuedMessageToStash === true,
            onMovedToStash: onMoveEditingQueuedMessageToStash,
          }
        : null,
  });
  const runtimeModeCeilingBanner =
    runtimeModeCeiling.denial === undefined || activePendingProgress
      ? null
      : managedRuntimeModeBannerItem(
          runtimeModeCeiling.denial,
          runtimeModeCeiling.fallback,
          handleRuntimeModeChange,
          m,
        );
  const policyBannerItems = runtimeModeCeilingBanner
    ? [...props.bannerItems, runtimeModeCeilingBanner]
    : props.bannerItems;
  const bannerItems: readonly ComposerBannerStackItem[] = replyTo
    ? [
        ...policyBannerItems,
        {
          id: "reply-to",
          variant: "default",
          icon: <ReplyIcon />,
          title: replyTo.subagents
            ? gt`Replying to ${{ titles: replyTo.subagents.map((subagent) => subagent.title).join(", ") }}`
            : gt({ context: "banner title; the message being replied to follows" })`Replying to`,
          description: (
            <ResponseReplyBarLink citation={replyTo.citation} threadRef={routeThreadRef} />
          ),
          dismissLabel: gt`Cancel reply`,
          onDismiss: () => setComposerDraftReplyTo(composerDraftTarget, null),
        },
      ]
    : policyBannerItems;
  const hasImageAttachmentAttention = standaloneComposerImages.some((image) => {
    const upload = uploadsByImageId[image.id];
    const failedInCurrentEnvironment =
      supportsAttachmentUploads &&
      upload?.status === "failed" &&
      upload.environmentId === environmentId;
    return nonPersistedComposerImageIdSet.has(image.id) && !failedInCurrentEnvironment;
  });
  // Banners dock above the surface rather than inside it, so they do not hold the composer open;
  // only surface-internal chrome does.
  const composerHasExpandedChrome =
    voiceInputActive ||
    isEditingQueuedMessage ||
    showComposerTopDrawer ||
    composerMenuOpen ||
    isStashMenuOpen ||
    isPreparingWorktree ||
    projectSelectionRequired ||
    composerSubmissionError !== null ||
    providerInputSubmissionError !== null ||
    hasImageAttachmentAttention ||
    preparingComposerImages.length > 0;
  const isComposerResting = shouldUseRestingComposerLayout({
    isExistingThread: routeKind === "server" && activeThreadId !== null,
    isMobileViewport,
    isScrollCollapsed: isComposerScrollCollapsed,
    hasExpandedChrome: composerHasExpandedChrome,
    hasMultilinePrompt,
    timelineOverflows,
  });
  const expandedComposerImages = isComposerResting ? [] : standaloneComposerImages;
  const { trayRef: attachmentTrayRef, tray: attachmentTray } = useAttachmentTrayMotion(
    attachmentTargetKey,
    [
      ...(editingQueuedAttachments ?? []).map(({ attachment }) => attachment.id),
      ...composerImages.map((image) => image.id),
      ...preparingComposerImages.map((image) => image.id),
      ...composerFiles.map((file) => file.id),
    ],
    `${isComposerResting}:${isComposerCollapsedMobile}:${pendingUserInputs.length > 0}`,
  );
  const queuedAttachmentExits = useAttachmentExits(
    attachmentTray,
    editingQueuedAttachments ?? [],
    ({ attachment }) => attachment.id,
  );
  const imageExits = useAttachmentExits(
    attachmentTray,
    expandedComposerImages,
    (image) => image.id,
  );
  const videoExits = useAttachmentExits(attachmentTray, composerVideos, (file) => file.id);
  const otherFileExits = useAttachmentExits(attachmentTray, composerOtherFiles, (file) => file.id);
  const composerControlsCollapsed = isComposerResting || isComposerCollapsedMobile;
  // A scroll-collapsed desktop composer is a bare input. Only the phone layout keeps its controls,
  // in the context strip when there is one and otherwise in a compact row inside the input.
  const showInlineRestingControls = isComposerCollapsedMobile && restingControlsHost === null;
  const composerControlsVisibleInStrip =
    isComposerCollapsedMobile && restingControlsHost !== null && restingControlsVisible;
  const composerControlsHidden =
    isComposerResting || (isComposerCollapsedMobile && !restingControlsVisible);
  // Popovers and menus stack above app modals, so one left open would cover Settings or Usage.
  const composerMenusClosed = composerControlsHidden || backgroundThread;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reports whether resting controls show in the strip to ChatView before paint
  useLayoutEffect(() => {
    onRestingControlsVisibilityChange(composerControlsVisibleInStrip);
  }, [composerControlsVisibleInStrip, onRestingControlsVisibilityChange]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reports the resting state to ChatView's ref before paint
  useLayoutEffect(() => {
    onRestingChange(isComposerResting);
  }, [isComposerResting, onRestingChange]);

  const [restingActionsElement, setRestingActionsElement] = useState<HTMLDivElement | null>(null);
  const [restingActionsWidth, setRestingActionsWidth] = useState<number | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- observes resizes of the resting actions DOM node to measure its width
  useLayoutEffect(() => {
    if (!isComposerResting || !restingActionsElement) return;
    const measure = () => setRestingActionsWidth(restingActionsElement.offsetWidth);
    measure();
    return observeResize(restingActionsElement, measure);
  }, [isComposerResting, restingActionsElement]);
  const showMoreRestingImages = () => {
    if (isComposerCollapsedMobile) {
      expandMobileComposer();
      return;
    }
    setIsComposerScrollCollapsed(false);
    setIsComposerFocused(true);
    scheduleComposerFocus();
  };
  const collapsedComposerImagePreviews =
    standaloneComposerImages.length > 0 ? (
      <ComposerRestingImagePreviews
        images={standaloneComposerImages}
        allImages={composerImages}
        resolvedTheme={resolvedTheme}
        onExpandImage={onExpandImage}
        onSaveImageEdit={saveComposerImageEditStable}
        onShowMore={showMoreRestingImages}
      />
    ) : null;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const composerMainSurfaceRef = useComposerRestingTransition(
    composerControlsCollapsed,
    isComposerResting,
    restingComposerControlsRef,
    onComposerOverlayHeightChange,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const canTrackComposerScrollGesture =
    routeKind === "server" && activeThreadId !== null && !isMobileViewport;
  const canScrollCollapseComposer =
    canTrackComposerScrollGesture && !hasMultilinePrompt && !composerHasExpandedChrome;
  // Clear rather than mask: once eligibility drops, the composer stays expanded until the next
  // scroll gesture even if it becomes eligible again.
  if (!canScrollCollapseComposer && isComposerScrollCollapsed) {
    setIsComposerScrollCollapsed(false);
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed scroll-collapse eligibility to a ref read by the wheel listener
  useLayoutEffect(() => {
    composerScrollCollapseEligibleRef.current = canScrollCollapseComposer && !isComposerResting;
  });

  // Returning to the window re-fires focus on the element that already held
  // it. That focus arrives after the window's own event, so a window focus
  // marks the frame in which it should be ignored by the form's capture.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- window focus listener and animation frame that ignore activation focus while the composer is collapsed
  useEffect(() => {
    if (!isComposerScrollCollapsed) return;
    let frame: number | null = null;
    const onWindowFocus = () => {
      windowRefocusInFlightRef.current = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        windowRefocusInFlightRef.current = false;
      });
    };
    view.addEventListener("focus", onWindowFocus);
    return () => {
      view.removeEventListener("focus", onWindowFocus);
      if (frame !== null) window.cancelAnimationFrame(frame);
      windowRefocusInFlightRef.current = false;
    };
  }, [isComposerScrollCollapsed, view]);

  const finishScrollGesture = () => {
    if (composerScrollCollapseTimeoutRef.current !== null) {
      window.clearTimeout(composerScrollCollapseTimeoutRef.current);
    }
    composerScrollCollapseTimeoutRef.current = null;
    resetComposerScrollGesture(composerScrollGestureRef.current);
  };
  const finishScrollGestureStable = useStableCallback(finishScrollGesture);

  const scrollGestureThreadIdRef = useRef(activeThreadId);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ends the in-flight scroll gesture and clears its collapse timer when the active thread changes
  useEffect(() => {
    if (scrollGestureThreadIdRef.current === activeThreadId) return;
    scrollGestureThreadIdRef.current = activeThreadId;
    finishScrollGestureStable();
  }, [activeThreadId, finishScrollGestureStable]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes a capture-phase document wheel listener that collapses the composer on timeline scroll
  useEffect(() => {
    if (!canTrackComposerScrollGesture) return;

    const handleTimelineWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !(event.target instanceof Element)) {
        return;
      }

      const scrollNode = getTimelineScrollableNode();
      if (!scrollNode) return;
      const targetsTimeline = isTimelineScrollTarget(event.target, scrollNode, event.deltaY);
      if (
        !scrollNode.contains(event.target) &&
        !composerScrollGestureRef.current.collapseSuppressed
      )
        return;

      if (composerScrollCollapseTimeoutRef.current !== null) {
        window.clearTimeout(composerScrollCollapseTimeoutRef.current);
      }
      composerScrollCollapseTimeoutRef.current = window.setTimeout(
        finishScrollGestureStable,
        COMPOSER_SCROLL_GESTURE_RESET_MS,
      );

      const canScrollInGestureDirection =
        targetsTimeline &&
        (event.deltaY < 0
          ? scrollNode.scrollTop > 0
          : scrollNode.scrollTop < scrollNode.scrollHeight - scrollNode.clientHeight);
      const deltaPx =
        Math.abs(event.deltaY) *
        (event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? scrollNode.clientHeight
            : 1);
      const shouldCollapse = recordComposerScrollGestureEvent(composerScrollGestureRef.current, {
        now: window.performance.now(),
        deltaPx,
        collapseThresholdPx: COMPOSER_SCROLL_COLLAPSE_THRESHOLD_PX,
        collapseEligible: targetsTimeline && composerScrollCollapseEligibleRef.current,
        canScrollInGestureDirection,
        // Wheel events fire before they scroll, so judge the end band where this one lands.
        atLogicalEnd: isTimelineAtLogicalEnd(Math.sign(event.deltaY) * deltaPx),
      });
      if (!shouldCollapse) {
        return;
      }

      setIsComposerScrollCollapsed(true);
    };

    view.document.addEventListener("wheel", handleTimelineWheel, { capture: true, passive: true });
    return () => {
      view.document.removeEventListener("wheel", handleTimelineWheel, true);
      finishScrollGestureStable();
    };
  }, [
    canTrackComposerScrollGesture,
    finishScrollGestureStable,
    getTimelineScrollableNode,
    isTimelineAtLogicalEnd,
    setIsComposerScrollCollapsed,
    view,
  ]);

  const restingHiddenBlockCount = composerControlsCollapsed
    ? restingControlsHiddenBlockCount
    : expandedControlsHiddenBlockCount;
  const iconOnlyBlockCount = composerControlsCollapsed
    ? restingControlsIconOnlyBlockCount
    : expandedControlsIconOnlyBlockCount;
  const composerControls = (
    <RuntimeModeLimitsTargetContext value={runtimeModeLimitsFor}>
      <ComposerControlsBar
        environmentId={environmentId}
        workspaceCwd={gitCwd}
        routeKind={typeof composerDraftTarget === "string" ? "draft" : routeKind}
        routeThreadRef={routeThreadRef}
        draftId={typeof composerDraftTarget === "string" ? composerDraftTarget : draftId}
        selectedProvider={selectedProvider}
        selectedInstanceId={selectedInstanceId}
        selectedModel={selectedModel}
        selectedProviderModels={selectedProviderModels}
        composerModelOptions={composerModelOptions}
        reportedModelSelection={reportedModelSelection}
        promptUltrathink={promptUltrathink}
        onPromptEdit={editPromptFromTraitsStable}
        compatibleRuntimeMode={compatibleRuntimeMode}
        compatibleRuntimeModeOptions={compatibleRuntimeModeOptions}
        handleRuntimeModeChange={handleRuntimeModeChange}
        composerControlsCollapsed={composerControlsCollapsed}
        composerControlsHidden={composerMenusClosed}
        restingHiddenBlockCount={restingHiddenBlockCount}
        iconOnlyBlockCount={iconOnlyBlockCount}
        showInlineRestingControls={showInlineRestingControls}
        showLeadingSeparator={
          composerControlsCollapsed &&
          restingControlsHost !== null &&
          restingControlsHaveLeadingContext
        }
        onOpenProviderSetup={onOpenProviderSetup}
        onAddProvider={canAddProvider ? openAddProvider : undefined}
        providerCatalogPending={providerCatalogPending}
        isSendBusy={isSendBusy}
        multipleModelsEnabled={routeKind === "draft" && supportsMultipleModels}
        multipleModelSelections={multipleModelSelections}
        onMultipleModelSelectionsChange={handleMultipleModelSelectionsChangeStable}
        selectedModelSelection={selectedModelSelection}
        onProviderModelSelect={onProviderModelSelect}
        activeThreadModelSelection={activeThreadModelSelection}
        selectedModelForPickerWithCustomFallback={selectedModelForPickerWithCustomFallback}
        lockedProvider={lockedProvider}
        lockedContinuationGroupKey={lockedContinuationGroupKey}
        providerInstanceEntries={providerInstanceEntries}
        keybindings={keybindings}
        modelOptionsByInstance={modelOptionsByInstance}
        terminalOpen={terminalOpen}
        modelPickerOpen={modelPickerOpen}
        modelPickerIconClassName={composerProviderState.modelPickerIconClassName}
        getModelDisabledReason={getModelDisabledReason}
      />
    </RuntimeModeLimitsTargetContext>
  );
  const voiceBannerItem = composerVoiceBannerItem(
    speechInput.state,
    {
      onRetry: () => void speechInput.start(),
      onDismiss: speechInput.cancel,
      retryDisabled: micDisabled,
    },
    m,
  );
  const bannerStackItems = voiceBannerItem ? [voiceBannerItem, ...bannerItems] : bannerItems;
  const rewindBanner: ComposerBannerStackItem | null = props.rewindStatus
    ? {
        id: "rewind",
        variant: "info",
        icon: <Spinner size="xs" reverse aria-hidden="true" />,
        title: props.rewindStatus,
      }
    : null;

  const canInsertComposerText =
    !activePendingIsResponding &&
    (pendingUserInputs.length === 0 || Boolean(activePendingProgress?.activeQuestion)) &&
    !projectSelectionRequired;

  const readLiveComposerSelection = (): { start: number; end: number } => {
    const prompt = promptRef.current;
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      if (editorSnapshot.value === prompt) {
        return (
          composerEditorRef.current?.readSelectionRange() ?? {
            start: editorSnapshot.expandedCursor,
            end: editorSnapshot.expandedCursor,
          }
        );
      }
      const pending = pendingPromptCursorRef.current;
      const cursor =
        pending?.targetKey === attachmentTargetKeyRef.current && pending.prompt === prompt
          ? pending.expandedCursor
          : prompt.length;
      return { start: cursor, end: cursor };
    }
    const cursor = readComposerSnapshot().expandedCursor;
    return { start: cursor, end: cursor };
  };

  const insertComposerText = (
    text: string,
    /** A number is an expanded prompt offset. */
    position: "cursor" | "end" | number,
    options?: {
      ensureLeadingBoundary?: boolean;
      reservedDraftKey?: string;
      citationComment?: { sourceAnchor: AssistantCitationSourceAnchor | undefined };
      clipboardPaste?: PastedComposerClipboard;
      focus?: boolean;
    },
  ): boolean => {
    if (
      text.length === 0 ||
      !canInsertComposerText ||
      (speechInput.freezesEditor && options?.reservedDraftKey !== attachmentTargetKey) ||
      (options?.citationComment && !composerEditorRef.current)
    ) {
      return false;
    }
    if (options?.clipboardPaste) {
      text = importPastedComposerText(options.clipboardPaste, importContextFragment);
    }
    const prompt = promptRef.current;
    const cursor =
      position === "cursor"
        ? readLiveComposerSelection().start
        : position === "end"
          ? prompt.length
          : position;
    const continuesOnNewLine =
      cursor === prompt.length &&
      settings.composerRichTextEnabled &&
      !isLiteralPendingAnswer &&
      !/^\r?\n/.test(text) &&
      endsWithDividerOrClosedCodeBlock(prompt);
    const boundary = options?.ensureLeadingBoundary
      ? leadingBoundary(prompt, cursor)
      : continuesOnNewLine
        ? "\n"
        : "";
    const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, cursor, text);
    return applyPromptReplacement(
      cursor,
      rangeEnd,
      `${boundary}${text}`,
      options?.citationComment
        ? {
            citationComment: {
              start: cursor + boundary.length,
              sourceAnchor: options.citationComment.sourceAnchor,
              insertedSpaces: { before: boundary !== "", after: rangeEnd === cursor },
            },
            focusEditorAfterReplace: false,
          }
        : options?.focus === false
          ? { focusEditorAfterReplace: false }
          : undefined,
    );
  };
  const insertComposerTextStable = useStableCallback(insertComposerText);

  const insertAttachmentReferences = (
    references: ReadonlyArray<ComposerContextReference>,
    /** `keepsCaret` leaves the caret with its text instead of moving it behind the chips. */
    selection?: { start: number; end: number; keepsCaret?: boolean },
    pendingInsertion?: ComposerAttachmentInsertion,
    focus = true,
  ): boolean => {
    if (references.length === 0) return false;
    // Question answers carry attachments beside the answer, never as chips. Falling back to
    // the thread prompt here would hide the file behind a reference the question never shows.
    if (questionAttachmentTarget) return false;
    return insertAttachmentReferencesForDraft({
      target: composerDraftTarget,
      liveAttachmentTargetKey: attachmentTargetKeyRef.current,
      references,
      insertReferences: () => {
        if (pendingInsertion?.insert(references)) return true;
        if (selection) {
          const edit = inlineContextReferenceReplacement(promptRef.current, selection, references);
          const caret = selection.keepsCaret ? readLiveComposerSelection().start : undefined;
          return applyPromptReplacementStable(edit.start, edit.end, edit.text, {
            focusEditorAfterReplace: focus,
            ...(caret === undefined
              ? {}
              : {
                  expandedCursorAfterReplace:
                    caret < edit.end ? caret : caret + edit.text.length - (edit.end - edit.start),
                }),
          });
        }
        const text = references.map(formatInlineContextReference).join(" ");
        const inserted = insertComposerTextStable(`${text} `, "cursor", {
          ensureLeadingBoundary: true,
          focus,
        });
        if (!inserted) {
          setPrompt(ensureInlineContextReferences(promptRef.current, references));
        }
        return true;
      },
    });
  };

  const resolveFolderTarget = (trustSavedLoopback = true) =>
    folderDropTarget({
      trustSavedLoopback,
      localEnvironmentDisabled: isLocalEnvironmentDisabled(),
      environmentId,
      primaryEnvironmentId,
      hostEnvironmentId: readHostEnvironmentId(),
      connection: readPreparedConnection(environmentId),
      isDesktopRenderer: window.desktopBridge !== undefined,
      primaryRunsInWsl:
        window.desktopBridge
          ?.getLocalEnvironmentBootstraps()
          .some(
            (bootstrap) =>
              bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID &&
              typeof bootstrap.runningDistro === "string",
          ) === true,
    });

  const resolveBackendPath = async (
    path: string,
    target: FolderDropTarget,
  ): Promise<string | null> => {
    if (typeof target === "string") return path;
    const converted = await window.desktopBridge
      ?.toLocalBackendPath(target.wslBackendId, path)
      .catch(() => null);
    return typeof converted === "string" && converted.length > 0 ? converted : null;
  };

  const canUseLocalFileFallback = (target: FolderDropTarget = resolveFolderTarget()) =>
    canFallbackLocalFileToPath({
      runtimeMode: compatibleRuntimeMode,
      runtimeModeCeilingDenial: runtimeModeCeiling.denial,
      runtimeModeLimits,
      // Writing to customAnswer clears selected options and is ignored when selections are required.
      canInsertComposerText:
        canInsertComposerText &&
        (activePendingProgress?.selectedOptionValues.length ?? 0) === 0 &&
        !requiresSelections,
      target,
    });

  const createLocalFileFallbackPathResolver = () => {
    if (!canUseLocalFileFallback()) return null;
    const sharesDisk = resolveFolderTarget(false) !== "remote";
    return (file: File, replacesUpload: boolean) =>
      replacesUpload && !sharesDisk
        ? null
        : resolveLocalFilePath(file, window.desktopBridge?.getPathForFile);
  };

  const commitLocalFileFallbackPaths = (
    paths: ReadonlyArray<string>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
    },
    verifiedTarget?: FolderDropTarget,
  ): boolean => {
    if (
      paths.length === 0 ||
      !composerMountedRef.current ||
      attachmentTargetKeyRef.current !== options.originTargetKey ||
      !canUseLocalFileFallback(verifiedTarget)
    ) {
      return false;
    }
    const text = `${paths
      .map((path) => (isLiteralPendingAnswer ? path : serializeComposerFileLink(path)))
      .join(" ")} `;
    const prompt = promptRef.current;
    const selection = options.selection ?? readLiveComposerSelection();
    const inserted = applyPromptReplacementStable(
      selection.start,
      extendReplacementRangeForTrailingSpace(prompt, selection.end, text),
      `${leadingBoundary(prompt, selection.start)}${text}`,
      options.focus === false ? { focusEditorAfterReplace: false } : undefined,
    );
    if (inserted && isComposerCollapsedMobile) expandMobileComposer();
    return inserted;
  };
  const commitLocalFileFallbackPathsStable = useStableCallback(commitLocalFileFallbackPaths);

  const insertLocalFileFallbackPaths = async (
    entries: ReadonlyArray<LocalFilePathFallbackEntry>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
    },
  ) => {
    // The editor now shows another draft, so no path goes in. A file that can upload still
    // belongs to the draft it was added to.
    const draftLeft = {
      insertedCount: 0,
      failedEntries: entries.filter((entry) => entry.file !== undefined),
      draftLeft: true,
    };
    if (!composerMountedRef.current || attachmentTargetKeyRef.current !== options.originTargetKey) {
      return draftLeft;
    }
    if (entries.length === 0) return { insertedCount: 0, failedEntries: [] };
    const target = resolveFolderTarget();
    if (!canUseLocalFileFallback(target)) {
      return { insertedCount: 0, failedEntries: entries };
    }
    const promptBeforeConvert = promptRef.current;
    const initialSelection = options.selection ?? readLiveComposerSelection();
    if (typeof target === "string") {
      const inserted = commitLocalFileFallbackPaths(
        entries.map((entry) => entry.path),
        {
          originTargetKey: options.originTargetKey,
          selection: initialSelection,
          ...(options.focus === undefined ? {} : { focus: options.focus }),
        },
        target,
      );
      return inserted
        ? { insertedCount: entries.length, failedEntries: [] }
        : { insertedCount: 0, failedEntries: entries };
    }
    cancelHeldComposerSend(options.originTargetKey);
    pendingDraftWork.begin(options.originTargetKey);
    return Promise.all(entries.map((entry) => resolveBackendPath(entry.path, target)))
      .then((converted) => {
        if (
          !composerMountedRef.current ||
          attachmentTargetKeyRef.current !== options.originTargetKey
        ) {
          return draftLeft;
        }
        const paths = converted.filter((path): path is string => path !== null);
        const failedEntries = entries.filter((_, index) => converted[index] === null);
        if (paths.length === 0) return { insertedCount: 0, failedEntries };
        const selection = promptRef.current === promptBeforeConvert ? initialSelection : undefined;
        const inserted = commitLocalFileFallbackPathsStable(paths, {
          originTargetKey: options.originTargetKey,
          ...(selection === undefined ? {} : { selection }),
          ...(options.focus === undefined ? {} : { focus: options.focus }),
        });
        return inserted
          ? { insertedCount: paths.length, failedEntries }
          : { insertedCount: 0, failedEntries: entries };
      })
      .finally(() => {
        pendingDraftWork.end(options.originTargetKey);
      });
  };
  const insertLocalFileFallbackPathsStable = useStableCallback(insertLocalFileFallbackPaths);

  const isPasteAsTextShortcutTaken = () => {
    const mac = isMacPlatform(navigator.platform);
    const command = resolveChatShortcutCommand(
      { key: "v", code: "KeyV", shiftKey: true, altKey: false, metaKey: mac, ctrlKey: !mac },
      keybindings,
      scriptKeybindings,
      {
        readContext: () => ({
          ...getShortcutContext(null),
          composerFocus: true,
          editableFocus: true,
          terminalFocus: false,
          previewFocus: false,
        }),
      },
    );
    return command !== null;
  };

  const { addComposerAttachments, stageComposerAttachments, removeComposerImage, foldPastedText } =
    useComposerAttachmentIntake({
      isPasteAsTextShortcutTaken,
      activeThreadId,
      activePendingProgress,
      activePendingIsResponding,
      pendingUserInputs,
      supportsQuestionAttachments,
      isLiteralPendingAnswer,
      projectSelectionRequired,
      questionAttachmentTarget,
      attachmentTargetKey,
      attachmentDraftTarget,
      fileStagingLimit,
      indirectUploadRoute,
      existingAttachmentNames: activeEditingQueuedAttachments?.map(
        ({ attachment }) => attachment.name,
      ),
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerEditorRef,
      isRevertingCheckpointRef,
      setThreadError,
      countReservedAttachments,
      addComposerImage,
      addComposerImagesToDraft,
      addComposerFilesToDraft,
      removeComposerImageFromDraft,
      exitImage: imageExits.exit,
      insertAttachmentReferences,
      createLocalFileFallbackPathResolver,
      insertLocalFileFallbackPaths: insertLocalFileFallbackPathsStable,
    });

  const addComposerAttachmentsAndFocus = (files: File[]) => {
    const draftKey = attachmentTargetKeyRef.current;
    // Inserting a chip refocuses the editor after the draft renders. Intake can finish after a
    // switch to another chat; leave that chat's focus alone.
    void addComposerAttachments(files).then((inserted) => {
      const sameDraft = composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
      if (!inserted && sameDraft) focusComposer();
    });
  };

  const onComposerCommandKeyStable = useStableCallback(onComposerCommandKey);
  const acceptPromptSuggestionStable = useStableCallback(() => {
    composerCommandKeys().acceptPromptSuggestion();
    focusComposer();
  });
  const isPathQueryActiveStable = useStableCallback(
    () => resolveActiveComposerTrigger().trigger?.kind === "path",
  );

  const insertComposerTextAtEnd: ChatComposerHandle["insertTextAtEnd"] = (text, options) => {
    const inserted = insertComposerText(text, "end", options);
    if (inserted && isComposerCollapsedMobile) {
      // The expanded editor is hidden at phone widths, so its scheduled
      // focus cannot expand the composer by itself. Reveal it before the
      // focus frame runs to preserve type-to-focus and external inserts.
      expandMobileComposer();
    }
    return inserted;
  };
  const insertComposerTextAtEndStable = useStableCallback(insertComposerTextAtEnd);

  const insertComposerFolders = async (
    folders: readonly { readonly name: string; readonly path: string | null }[],
    target: FolderDropTarget,
    draftKey: string,
  ) => {
    let insertedAny = false;
    for (const folder of folders) {
      const path = folder.path === null ? null : await resolveBackendPath(folder.path, target);
      // ChatView is reused across threads, so a slow conversion must not land in the next draft.
      if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey) return;
      if (path === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't get the path of "${{ name: folder.name }}"`,
          description: gt`Type the folder path with @ instead.`,
        });
        continue;
      }
      const inserted = insertComposerTextAtEndStable(`${serializeComposerFileLink(path)} `, {
        ensureLeadingBoundary: true,
        reservedDraftKey: draftKey,
      });
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt`Unable to add folder`,
          description: gt`The composer is busy; try again once it is ready.`,
        });
        break;
      }
      insertedAny = true;
    }
    // An insert focuses the editor next frame; focusing now would write the old prompt back.
    if (!insertedAny) focusComposer();
  };

  const addFolderPaths = (
    folders: readonly { readonly name: string; readonly path: string | null }[],
    target: FolderDropTarget,
    draftKey: string,
  ) => {
    // Hold send until every conversion lands, or the folder misses the message.
    pendingDraftWork.begin(draftKey);
    void insertComposerFolders(folders, target, draftKey).finally(() =>
      pendingDraftWork.end(draftKey),
    );
  };

  const addComposerFolders = (folders: File[]) => {
    const target = resolveFolderTarget();
    if (target === "remote") {
      toastManager.add({
        type: "error",
        title: gt`Folders can only be referenced on a server running on this computer`,
      });
      return;
    }
    const getPathForFile = window.desktopBridge?.getPathForFile;
    addFolderPaths(
      folders.map((folder) => ({
        name: folder.name,
        path: resolveLocalFilePath(folder, getPathForFile),
      })),
      target,
      attachmentTargetKeyRef.current,
    );
  };
  const addComposerFoldersStable = useStableCallback(addComposerFolders);

  // A synchronous IPC read on desktop; the setting only changes with a restart, so read it once.
  const [localEnvironmentDisabledAtMount] = useState(isLocalEnvironmentDisabled);
  const preparedConnection = usePreparedConnection(environmentId);
  const pickFolder = window.desktopBridge?.pickFolder;
  // The picker returns a path on this computer, so it is offered under the same rule as dropped
  // folders. It refuses to open while the local environment is off, even for a loopback server.
  const canPickLocalFolder =
    pickFolder !== undefined &&
    !localEnvironmentDisabledAtMount &&
    folderDropTarget({
      localEnvironmentDisabled: localEnvironmentDisabledAtMount,
      environmentId,
      primaryEnvironmentId,
      connection: Option.getOrNull(preparedConnection),
      isDesktopRenderer: true,
      // Only "remote" or not matters here; WSL conversion is decided when a folder is picked.
      primaryRunsInWsl: false,
    }) !== "remote";
  const pickComposerFolder = async () => {
    const target = resolveFolderTarget();
    if (!pickFolder || target === "remote") return;
    const draftKey = attachmentTargetKeyRef.current;
    // gitCwd is a path on the backend; it only names a folder here when no WSL conversion applies.
    const initialPath = target === "local" ? gitCwd : null;
    const path = await pickFolder(initialPath ? { initialPath } : undefined).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't open the folder picker` });
      return null;
    });
    if (path === null) return;
    addFolderPaths([{ name: path, path }], target, draftKey);
  };
  const pickComposerFolderStable = useStableCallback(pickComposerFolder);

  const offerToStorePastedSecret = (
    clipboard: PastedComposerClipboard,
    data: DataTransfer,
    selection: { readonly start: number; readonly end: number } | null,
  ): boolean => {
    const plain = readPastedPlainText(data);
    const paste = detectPastedSecrets(plain, clipboard.text);
    if (!paste) return false;
    const [first] = paste.secrets;
    if (
      canOperateThread &&
      first &&
      paste.secrets.length === 1 &&
      !paste.text &&
      fillPendingSecretRequest(
        environmentId,
        activeThreadId ?? routeThreadRef.threadId,
        first.value,
      )
    ) {
      return true;
    }
    // While the desktop's own server starts, the key waits to be secured.
    if (
      !canStorePastedSecrets &&
      (earlyStart.environmentId !== environmentId ||
        !supportsPastedSecretFiles ||
        readEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope))
    ) {
      return false;
    }
    const moveToDraft = requiresSelections || isChoiceOnlyPendingQuestion;
    setPendingKeys(
      (current) => appendPendingKeys(current, paste.secrets),
      moveToDraft ? composerDraftTargetKey : attachmentTargetKey,
    );
    if (moveToDraft) {
      toastManager.add({
        type: "info",
        title: gt`This answer requires a selection. Review the pasted keys in your draft after answering.`,
      });
      if (!paste.text) return true;
    }
    if (
      !selection &&
      composerEditorRef.current?.pasteAtCodeBlockEnd(detectPastedSecrets(plain)?.text ?? "")
    ) {
      return true;
    }
    const remaining = importPastedComposerText(
      {
        // A removed key line can take a file's chip with it, and only question answers keep files without one.
        text: questionAttachmentTarget
          ? paste.text
          : ensureInlineContextReferences(
              paste.text,
              clipboard.context?.records.filter((record) => record.kind === "file") ?? [],
            ),
        context: clipboard.context,
      },
      importContextFragment,
    );
    if (selection && (remaining || selection.start !== selection.end)) {
      applyPromptReplacement(selection.start, selection.end, remaining);
    } else if (remaining) {
      insertComposerTextAtEnd(remaining);
    } else {
      focusComposer();
    }
    return true;
  };
  const removeKey = useStableCallback((id: number) =>
    setPendingKeys((current) => current.filter((key) => key.id !== id)),
  );
  const pastePlainKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (item && insertComposerTextAtEnd(item.text, { ensureLeadingBoundary: true })) removeKey(id);
  });
  const renameKey = useStableCallback((id: number, name: string) => {
    setPendingKeys((current) => current.map((key) => (key.id === id ? { ...key, name } : key)));
  });
  const replaceKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (!item) return;
    const saved = pastedSecretReferenceFiles(promptRef.current).find(
      (ref) => ref.name === item.name,
    );
    if (saved) applyPromptReplacement(saved.start, saved.end, "");
    else {
      const original = keys.find((key) => key.name === item.name);
      if (original && original.id !== id) removeKey(original.id);
    }
  });
  /** `insertAt` places the references where the dialog opened, while the draft is unchanged. */
  const saveKeys = async (
    pending: typeof keys,
    insertAt?: { readonly prompt: string; readonly at: number },
  ) => {
    try {
      const saved = [];
      for (const key of pending) {
        const threadId = activeThreadId ?? routeThreadRef.threadId;
        const result = await storeKey({
          environmentId,
          input:
            key.reference === undefined
              ? { threadId, value: key.value }
              : { threadId, reference: key.reference },
        });
        if (
          !composerMountedRef.current ||
          attachmentTargetKey !== attachmentTargetKeyRef.current ||
          !isPendingKey(attachmentTargetKey, key) ||
          (draftId &&
            useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId !==
              environmentId)
        )
          return;
        if (result._tag !== "Success") {
          toastManager.add({
            type: "error",
            title: gt`Could not secure all keys. Try again.`,
            // A provider read can fail for a reason the user can fix, like a locked vault.
            ...(key.reference !== undefined && !isAtomCommandInterrupted(result)
              ? { description: secretRequestFailureMessage(squashAtomCommandFailure(result), m) }
              : {}),
          });
          break;
        }
        saved.push({ key, file: result.value.file });
      }
      const liveNames = new Set(
        pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
      );
      const ready = saved.filter(({ key }) => !liveNames.has(key.name));
      const references = ready.map(({ key, file }) => pastedSecretReference(key.name, file));
      const insertOptions = { ensureLeadingBoundary: true, reservedDraftKey: attachmentTargetKey };
      const text = references.join(" ") + " ";
      if (
        references.length &&
        (insertAt?.prompt === promptRef.current
          ? insertComposerTextStable(text, insertAt.at, insertOptions)
          : insertComposerTextAtEndStable(text, insertOptions))
      ) {
        const inserted = new Set(ready.map(({ key }) => key));
        setPendingKeys((current) => current.filter((key) => !inserted.has(key)));
      }
    } catch {
      toastManager.add({ type: "error", title: gt`Could not secure all keys. Try again.` });
    }
  };
  // A key added while another save runs is saved right after it instead of being left pending.
  const queuedSave = useRef<{ readonly insertAt?: Parameters<typeof saveKeys>[1] } | null>(null);
  const secureKeys = function secure(
    pending: typeof keys = keys,
    insertAt?: Parameters<typeof saveKeys>[1],
  ) {
    if (!canStorePastedSecrets || duplicateNames) return;
    if (savingRef.current) {
      queuedSave.current = insertAt === undefined ? {} : { insertAt };
      return;
    }
    savingRef.current = true;
    setSavingKeys(true);
    const draftKey = attachmentTargetKey;
    pendingDraftWork.begin(draftKey);
    void saveKeys(pending, insertAt).finally(() => {
      pendingDraftWork.end(draftKey);
      savingRef.current = false;
      setSavingKeys(false);
      const queued = queuedSave.current;
      queuedSave.current = null;
      if (queued !== null) secure(getPendingKeys(draftKey), queued.insertAt);
    });
  };
  const secureKeysStable = useStableCallback(secureKeys);
  const openAddSecret = useStableCallback(() =>
    startAddingSecret(readLiveComposerSelection().start),
  );
  // An explicitly added key is secured right away, with any keys already waiting beside it.
  const addSecret = (name: string, secret: PastedSecretSource) => {
    const insertAt = addingSecret?.insertAt;
    const key =
      "value" in secret
        ? { name, value: secret.value, text: secret.value }
        : {
            name,
            value: secret.reference.reference,
            text: secret.reference.reference,
            reference: secret.reference,
          };
    setPendingKeys((current) => appendPendingKeys(current, [key]));
    secureKeys(getPendingKeys(attachmentTargetKey), insertAt);
  };

  /** Handles files and keys for focused and unfocused pastes; `handled` means nothing is left to insert as text. */
  const routeComposerPaste = (
    clipboardData: DataTransfer,
    bypassAutoAttachment: boolean,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
    options: { readonly appendAtEnd?: boolean; readonly trusted: boolean },
  ): { handled: true } | { handled: false; paste: PastedComposerClipboard } => {
    const appendAtEnd = options.appendAtEnd ?? false;
    const takeImage = !bypassAutoAttachment && wslImagePasteReader(clipboardData, options.trusted);
    if (takeImage) {
      const draftKey = attachmentTargetKeyRef.current;
      void pendingDraftWork.stageAttachment(draftKey, async () => {
        const png = await takeImage().catch(() => null);
        // An empty clipboard is a no-op and must not invalidate an already queued send.
        if (!png) return true;
        if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey)
          return false;
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        const file = new File([Uint8Array.from(png)], "image.png", { type: "image/png" });
        const result = await stageComposerAttachments([file]);
        return result.staged > 0;
      });
      return { handled: true };
    }
    const { files, folders, unreadyImages } = splitTransferredFiles(clipboardData);
    if (clipboardImageNotReady({ types: clipboardData.types, files, folders, unreadyImages })) {
      setThreadError(
        activeThreadId,
        m(msg("The pasted image has not finished copying. Paste again in a moment.")),
      );
      if (appendAtEnd) focusComposer();
      return { handled: true };
    }
    const plainText = clipboardData.getData("text/plain");
    const paste = readClipboard(bypassAutoAttachment);
    const pastedContext = Boolean(paste.context?.records.length);
    // A copied draft brings its pictures and files as records; the clipboard's copies would repeat them.
    const pastedContextHasFiles = Boolean(
      paste.context?.records.some((record) => record.kind === "image" || record.kind === "file"),
    );
    const canAttachFiles = !pastedContextHasFiles && activeThreadId !== null && files.length > 0;
    const htmlImageContent =
      canAttachFiles && plainText.length > 0
        ? clipboardHtmlImageContent(clipboardData.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (canAttachFiles &&
        !pastedContext &&
        shouldHandleComposerAttachmentPaste({
          files,
          plainText,
          bypassAutoAttachment,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
      if (folders.length > 0) addComposerFoldersStable(folders);
      if (files.length > 0) {
        const draftKey = attachmentTargetKeyRef.current;
        void addComposerAttachments(files, {
          skipImageInlineChip: bypassAutoAttachment,
        }).then((inserted) => {
          if (!appendAtEnd || inserted) return;
          const sameDraft =
            composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
          if (sameDraft) focusComposer();
        });
      }
      return { handled: true };
    }
    const handledKeys =
      !bypassAutoAttachment &&
      offerToStorePastedSecret(
        paste,
        clipboardData,
        appendAtEnd ? null : readLiveComposerSelection(),
      );
    if (!pastedContextHasFiles) {
      const imagesBesideText = imagesToAttachBesidePastedText({
        files,
        plainText,
        bypassAutoAttachment,
        // Text that resolved to chips is the message, not the URL a Copy Image puts beside its <img>.
        htmlHasImageAndText:
          htmlImageContent === "image-and-text" ||
          (pastedContext && htmlImageContent === "only-image"),
      });
      if (imagesBesideText.length > 0) {
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        void addComposerAttachments(imagesBesideText);
      }
    }
    return handledKeys ? { handled: true } : { handled: false, paste };
  };
  const routeComposerPasteStable = useStableCallback(routeComposerPaste);

  const onComposerPaste = (
    event: React.ClipboardEvent<HTMLElement>,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
  ) => {
    if (speechInput.freezesEditor) {
      event.preventDefault();
      return;
    }
    const bypassAutoAttachment = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    const routed = routeComposerPaste(event.clipboardData, bypassAutoAttachment, readClipboard, {
      trusted: event.isTrusted,
    });
    if (routed.handled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (routed.paste.context?.records.length) return;
    if (!foldPastedText(routed.paste.text, bypassAutoAttachment)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };
  // The editor is memoized; fresh closures here re-render it on every parent
  // render, which during a stream is every delta.
  const onComposerPasteStable = useStableCallback(onComposerPaste);
  const insertContextReferencesAtCaret = (
    references: ReadonlyArray<ComposerContextReference>,
  ): boolean =>
    insertComposerText(`${references.map(formatInlineContextReference).join(" ")} `, "cursor", {
      ensureLeadingBoundary: true,
    });
  const insertContextReferencesAtCaretStable = useStableCallback(insertContextReferencesAtCaret);
  const setContextInsertionHandler = useComposerDraftStore(
    (store) => store.setContextInsertionHandler,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers this composer's context insertion handler in the draft store for the current target
  useEffect(() => {
    return setContextInsertionHandler(composerDraftTarget, insertContextReferencesAtCaretStable);
  }, [composerDraftTarget, insertContextReferencesAtCaretStable, setContextInsertionHandler]);

  useReferenceDrop(composerFormRef, (reference) => {
    if (reference.type === "thread") return;
    const reject = () => toastManager.add({ type: "error", title: gt`Unable to add to chat` });
    if (reference.type === "file" || reference.type === "mention") {
      if (
        (reference.environmentId !== null && reference.environmentId !== environmentId) ||
        (reference.workspaceRoot !== undefined && reference.workspaceRoot !== gitCwd)
      ) {
        reject();
        return;
      }
      const text =
        reference.type === "file" ? serializeComposerFileLink(reference.path) : reference.text;
      if (!insertComposerText(`${text} `, "cursor", { ensureLeadingBoundary: true })) reject();
      else if (isComposerCollapsedMobile) expandMobileComposerStable();
      return;
    }
    const fields =
      reference.type === "link"
        ? linkReferenceContext(reference.url, reference.title)
        : buildPullRequestReferenceContext(reference.pullRequest);
    if (!fields) {
      reject();
      return;
    }
    const comment = { ...fields, id: randomUUID() };
    if (!insertContextReferencesAtCaret([reviewCommentContextReference(comment)])) {
      reject();
      return;
    }
    if (isComposerCollapsedMobile) expandMobileComposerStable();
    addComposerDraftReviewComment(questionAttachmentTarget ?? composerDraftTarget, comment, {
      appendReference: false,
    });
  });

  const attachDroppedThreadFile = useStableCallback(
    async (file: File, addition: AttachmentAddition) =>
      (await stageComposerAttachments([file], { addition })).staged > 0,
  );
  const importDroppedThread = async (ref: ScopedThreadRef, isActive: () => boolean) => {
    const targetKey = attachmentTargetKey;
    pendingDraftWork.begin(targetKey);
    const loadingToast = toastManager.add({
      type: "loading",
      title: gt`Loading thread context…`,
      timeout: 0,
      data: { threadRef: routeThreadRef, hideCopyButton: true },
    });
    const importResult = await settlePromise(() =>
      importComposerThreadAttachment({
        targetKey,
        pendingImports: pendingThreadImportsRef.current,
        countReservedAttachments: countReservedAttachmentsStable,
        load: async () => {
          const result = await loadThreadTranscript({
            environmentId: ref.environmentId,
            input: { threadId: ref.threadId },
          });
          if (result._tag !== "Success") {
            throw squashAtomCommandFailure(result);
          }
          return threadContextAttachment(ref.environmentId, result.value);
        },
        isActive,
        attach: attachDroppedThreadFile,
        onLimitReached: () => {
          if (activeThreadId) {
            setThreadError(
              activeThreadId,
              gt`${plural({ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }, { one: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`, other: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.` })}`,
            );
          }
        },
      }),
    );
    if (importResult._tag === "Failure" && isActive()) {
      const error = squashAtomCommandFailure(importResult);
      toastManager.add({
        type: "error",
        title: gt`Unable to read the dropped thread`,
        description:
          isEnvironmentRequestInvalidError(error) && error.reason === "thread_transcript_too_large"
            ? gt`This thread exceeds the attachment size limit. Try a shorter thread.`
            : gt`Check that its environment is connected and up to date, then try again.`,
      });
    }
    toastManager.close(loadingToast);
    pendingDraftWork.end(targetKey);
  };

  useThreadContextDrop(composerFormRef, environmentId, attachmentTargetKey, (refs, isActive) => {
    const records = refs.flatMap((ref) => {
      // The agent reads a linked machine's thread itself, like the `@` picker's; any other
      // machine's comes in as its transcript.
      if (!canReferenceThread({ environmentId, linkedEnvironments }, ref.environmentId)) {
        void importDroppedThread(
          ref,
          () => isActive() && attachmentTargetKeyRef.current === attachmentTargetKey,
        );
        return [];
      }
      const record = droppedThreadContextRecord(ref, readThreadShell(ref));
      return record ? [record] : [];
    });
    if (records.length === 0) return;
    if (questionAttachmentTarget !== null) {
      const canAnswer =
        canOperateThread &&
        !activePendingIsResponding &&
        activePendingProgress?.activeQuestion?.allowCustomAnswer !== false;
      const text = `${records.map((record) => formatInlineContextReference(referenceContextReference(record))).join(" ")} `;
      const snapshot = readComposerSnapshotStable();
      const cursor = snapshot.expandedCursor;
      const inserted =
        canAnswer &&
        applyPromptReplacementStable(
          cursor,
          extendReplacementRangeForTrailingSpace(snapshot.value, cursor, text),
          `${leadingBoundary(snapshot.value, cursor)}${text}`,
        );
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt`Unable to add thread`,
          description: gt`The composer is busy; try again once it is ready.`,
        });
        return;
      }
      addComposerDraftReferenceContexts(questionAttachmentTarget, records, {
        appendReference: false,
      });
      if (isComposerCollapsedMobile) expandMobileComposerStable();
    } else {
      addComposerDraftReferenceContexts(composerDraftTarget, records);
    }
  });

  const handleInterruptPrimaryAction = () => {
    void onInterrupt();
  };
  const handleInterruptPrimaryActionStable = useStableCallback(handleInterruptPrimaryAction);
  const scheduleComposerCollapseCheck = () => {
    if (!isMobileViewport || mobileComposerExpandInFlightRef.current) {
      return;
    }
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
    }
    composerBlurFrameRef.current = window.requestAnimationFrame(() => {
      composerBlurFrameRef.current = null;
      if (mobileComposerExpandInFlightRef.current) {
        return;
      }
      const composerSurface = composerSurfaceRef.current;
      const composerForm = composerFormRef.current;
      const activeElement = view.document.activeElement;
      if (isInsideRestingComposerControlScope(activeElement)) {
        return;
      }
      if (
        activeElement instanceof Node &&
        ((composerSurface && composerSurface.contains(activeElement)) ||
          (composerForm && composerForm.contains(activeElement)))
      ) {
        return;
      }
      setIsComposerFocused(false);
    });
  };
  const scheduleComposerCollapseCheckStable = useStableCallback(scheduleComposerCollapseCheck);

  const activePendingUserInputRequestId = activePendingUserInput?.requestId ?? null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- schedules the collapse check after a dismissed question unmounts focused controls without a blur
  useEffect(() => {
    if (activePendingUserInputRequestId !== null) return;
    scheduleComposerCollapseCheckStable();
  }, [activePendingUserInputRequestId, scheduleComposerCollapseCheckStable]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels pending blur and mobile expand animation frames when the composer unmounts
  useEffect(() => {
    return () => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
      }
      if (mobileComposerExpandFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
      }
      if (mobileComposerExpandReleaseFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
      }
    };
  }, []);

  const openModelPicker = () => {
    if (composerControlsHidden) {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      setIsComposerScrollCollapsed(false);
      setIsComposerFocused(true);
    }
    modelPickerOpen.setState(true);
  };
  const openModelPickerStable = useStableCallback(openModelPicker);

  const composerBelongsToThread = (threadRef: ScopedThreadRef) =>
    threadRef.environmentId === environmentId && threadRef.threadId === activeThreadId;

  useImperativeHandle(composerRef, () => ({
    focusAtEnd: () => {
      composerEditorRef.current?.focusAtEnd();
    },
    focusWhereLeft: () => {
      composerEditorRef.current?.focusWhereLeft();
    },
    focusAt: (cursor: number) => {
      composerEditorRef.current?.focusAt(cursor);
    },
    restoreAfterTimelineReachedEnd,
    collapseForTimelineScrollKey: (key) => {
      const scrollNode = getTimelineScrollableNode();
      if (
        composerScrollCollapseEligibleRef.current &&
        scrollNode &&
        shouldCollapseComposerForScrollKey({
          key,
          scrollTop: scrollNode.scrollTop,
          scrollHeight: scrollNode.scrollHeight,
          clientHeight: scrollNode.clientHeight,
          isAtLogicalEnd: isTimelineAtLogicalEnd(),
        })
      ) {
        setIsComposerScrollCollapsed(true);
      }
    },
    acceptsNewAttachments: !speechInput.freezesEditor,
    addDroppedFiles: addComposerAttachmentsAndFocus,
    attachFilesToThread: (threadRef, files, options) => {
      if (!composerBelongsToThread(threadRef)) return null;
      const draftKey = attachmentTargetKeyRef.current;
      if (speechInput.freezesEditor && options?.reservedDraftKey !== draftKey) return null;
      return stageComposerAttachments(files, options).then(({ inserted, staged }) => {
        // Intake can finish after a switch to another chat; leave that chat's caret alone.
        const sameDraft = composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
        if (!inserted && sameDraft && options?.focus !== false) focusComposer();
        return staged > 0;
      });
    },
    getAttachmentTargetKey: () => attachmentTargetKeyRef.current,
    attachmentLimitFor: (threadRef, file) => {
      if (!composerBelongsToThread(threadRef)) return null;
      // Images are compressed during intake, so only the app ceiling applies before reading.
      if (classifyComposerAttachmentFile(file) !== "file") {
        return { maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES, indirectRoute: null };
      }
      return fileStagingLimit === null
        ? { error: gt`This server does not support file attachments.` }
        : { maxBytes: fileStagingLimit, indirectRoute: indirectUploadRoute };
    },
    attachLocalFilePathToThread: (threadRef, path) => {
      if (!composerBelongsToThread(threadRef)) return null;
      // The caller can upload instead, so the backend must be known to share this disk.
      if (resolveFolderTarget(false) === "remote") return Promise.resolve(false);
      return insertLocalFileFallbackPathsStable([{ path, fallbackError: "" }], {
        originTargetKey: attachmentTargetKeyRef.current,
      }).then(({ insertedCount }) => insertedCount > 0);
    },
    addDroppedFolders: addComposerFoldersStable,
    hasPendingAttachments: () =>
      countPreparingComposerImages(attachmentTargetKey) > 0 ||
      pendingDraftWork.has(attachmentTargetKey),
    insertTextAtEnd: insertComposerTextAtEndStable,
    pasteTextAtEnd: (clipboardData, options) => {
      if (!canInsertComposerText) return false;
      const shortcutArmed = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
      const bypassAutoAttachment = options.bypassAutoAttachment || shortcutArmed;
      const routed = routeComposerPasteStable(
        clipboardData,
        bypassAutoAttachment,
        (plainTextOnly) =>
          readPastedComposerClipboard(clipboardData, plainTextOnly || isLiteralPendingAnswer),
        { appendAtEnd: true, trusted: options.trusted },
      );
      if (routed.handled) return true;
      const paste = routed.paste;
      if (composerEditorRef.current?.pasteAtCodeBlockEnd(readPastedPlainText(clipboardData)))
        return true;
      if (paste.context?.records.length) {
        return insertComposerTextAtEndStable(paste.text, { clipboardPaste: paste });
      }
      const promptLength = promptRef.current.length;
      if (
        foldPastedText(paste.text, bypassAutoAttachment, {
          start: promptLength,
          end: promptLength,
        })
      ) {
        focusComposer();
        return true;
      }
      return insertComposerTextAtEndStable(paste.text);
    },
    citeAssistantText: (citation, sourceAnchor) =>
      insertComposerTextStable(
        formatAssistantCitationForComposer(citation, citation.comment),
        "cursor",
        { ensureLeadingBoundary: true, citationComment: { sourceAnchor } },
      ),
    replyToResponse: (response) => {
      // An open question owns the composer, and its answer would not carry the reply.
      if (pendingUserInputs.length > 0 || projectSelectionRequired) return false;
      setComposerDraftReplyTo(composerDraftTarget, response);
      focusComposer();
      return true;
    },
    openModelPicker: openModelPickerStable,
    stepReasoningEffort: (direction) => {
      if (
        noProviderAvailable ||
        pendingUserInputs.length > 0 ||
        // A queued-message edit draft is discarded when the edit ends.
        isEditingQueuedMessage
      ) {
        return;
      }
      const change = getComposerReasoningStep(
        {
          provider: selectedProvider,
          instanceId: selectedInstanceId,
          model: selectedModel,
          models: selectedProviderModels,
          modelOptions: composerModelOptions?.[selectedInstanceId],
          reportedModelSelection,
          prompt: promptRef.current,
          cursor: readComposerSnapshotStable().expandedCursor,
          direction,
        },
        m,
      );
      if (!change) return;
      useComposerDraftStore
        .getState()
        .setProviderModelOptions(composerDraftTarget, selectedProvider, change.modelOptions, {
          instanceId: selectedInstanceId,
          model: selectedModel,
          persistSticky: true,
        });
      applyThreadModelPick(composerDraftTarget);
      if (change.prompt !== promptRef.current) {
        applyPromptReplacementStable(0, promptRef.current.length, change.prompt, {
          expandedCursorAfterReplace: change.cursor,
        });
      }
    },
    toggleFastMode: () => {
      if (noProviderAvailable || isEditingQueuedMessage) return null;
      const change = getComposerSpeedToggleChange({
        provider: selectedProvider,
        models: selectedProviderModels,
        model: selectedModel,
        prompt: promptRef.current,
        modelOptions: composerModelOptions?.[selectedInstanceId],
      });
      if (!change) return null;
      useComposerDraftStore
        .getState()
        .setProviderModelOptions(composerDraftTarget, selectedProvider, change.modelOptions, {
          instanceId: selectedInstanceId,
          model: selectedModel,
          persistSticky: true,
        });
      applyThreadModelPick(composerDraftTarget);
      return change.level;
    },
    submit: () => submitComposerStable(),
    toggleVoiceInput: () =>
      void (speechInput.state.phase === "recording" ? speechInput.stop() : speechInput.start()),
    toggleModelPicker: () => {
      if (modelPickerOpen.getState()) {
        modelPickerOpen.setState(false);
      } else {
        openModelPickerStable();
      }
    },
    openControl: (command) => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      flushSync(() => {
        setIsComposerScrollCollapsed(false);
        setIsComposerFocused(true);
      });
      const shell = composerFormRef.current?.closest('[data-slot="composer-shell"]');
      const trigger = Array.from(
        shell?.querySelectorAll<HTMLButtonElement>(
          `button[data-composer-shortcut~="${command}"]:not(:disabled)`,
        ) ?? [],
      ).find(
        (element) =>
          !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true }),
      );
      if (!trigger) return;
      if (trigger.getAttribute("aria-expanded") !== "true") closeOpenPopups();
      trigger.focus({ preventScroll: true });
      trigger.click();
    },
    compactContext: compactThreadContextStable,
    isModelPickerOpen: modelPickerOpen.getState,
    clearPendingAnswer: () => {
      if (activePendingProgress?.activeQuestion) {
        applyPromptReplacementStable(0, promptRef.current.length, "", {
          focusEditorAfterReplace: false,
        });
      }
    },

    isVoiceInputActive: () => voiceInputActive,
    requestStop: () => {
      const stop = (isComposerCollapsedMobile ? collapsedStopRef : footerStopRef).current;
      stop?.requestStop();
      return stop !== null;
    },
    isCaretAtStart: () => {
      const range = composerEditorRef.current?.readSelectionRange();
      return range !== undefined && range.start === 0 && range.end === 0;
    },
    readSnapshot: () => {
      return readComposerSnapshotStable();
    },
    resetCursorState: (options?: { cursor?: number; prompt?: string; detectTrigger?: boolean }) => {
      const promptForState = options?.prompt ?? promptRef.current;
      const cursor = clampCollapsedComposerCursor(
        promptForState,
        options?.cursor ?? 0,
        isLiteralPendingAnswer,
      );
      clearComposerHighlight();
      setComposerCursor(cursor);
      resetComposerTrigger(
        options?.detectTrigger && !isLiteralPendingAnswer
          ? detectComposerTrigger(
              promptForState,
              expandCollapsedComposerCursor(promptForState, cursor),
            )
          : null,
      );
    },
    addTerminalContext: (selection: TerminalContextSelection) => {
      if (!activeThread) return;
      // Answers are plain text, so a terminal excerpt cannot ride along with one. Writing it
      // to the thread draft instead would hide it until the question closes.
      if (activePendingProgress) {
        toastManager.add({
          type: "info",
          title: m(msg("Terminal output can't be added to a question answer.")),
          description: m(msg("Answer or dismiss the question first, then add it to chat.")),
        });
        return;
      }
      const snapshot = readComposerSnapshotStable();
      const context = {
        id: randomUUID(),
        threadId: activeThread.id,
        createdAt: new Date().toISOString(),
        ...selection,
      };
      const insertion = insertInlineContextReference(
        snapshot.value,
        snapshot.expandedCursor,
        terminalContextReference(context),
      );
      const nextCollapsedCursor = collapseExpandedComposerCursor(
        insertion.prompt,
        insertion.cursor,
      );
      const inserted = insertComposerDraftTerminalContext(
        composerDraftTarget,
        insertion.prompt,
        context,
        composerTerminalContexts.length,
      );
      if (!inserted) return;
      promptRef.current = insertion.prompt;
      setComposerCursor(nextCollapsedCursor);
      setComposerTrigger(detectComposerTrigger(insertion.prompt, insertion.cursor));
      window.requestAnimationFrame(() => {
        composerEditorRef.current?.focusAt(nextCollapsedCursor);
      });
    },
    getSendContext: () => ({
      dismissShownVoiceError: speechInput.dismissShownError,
      answeringPendingUserInput: activePendingProgress !== null,
      shownPendingApprovalIds: pendingApprovals
        .map((approval) => approval.requestId)
        .filter((requestId) => !heldRequestIds.has(requestId)),
      prompt: promptRef.current,
      images: composerImagesRef.current,
      files: composerFilesRef.current,
      terminalContexts: composerTerminalContextsRef.current,
      previewAnnotations: composerPreviewAnnotations,
      reviewComments: composerReviewComments,
      referenceContexts: composerReferenceContexts,
      replyTo,
      selectedPromptEffort,
      selectedModelSelection,
      multipleModelSelections:
        routeKind === "draft" && multipleModelSelections !== null
          ? multipleModelSelections.map(({ instanceId, model, options }) =>
              createModelSelection(
                instanceId,
                model,
                instanceId === selectedInstanceId
                  ? composerModelOptions?.[selectedInstanceId]
                  : options,
              ),
            )
          : null,
      providerAvailable:
        multipleModelSelections !== null ||
        (canQueueSelectedProvider && providerSendBlockReason === null),
      selectedProvider,
      selectedModel,
      selectedProviderModels,
    }),
    setMultipleModelSelections,
    validateProviderInput: (providerInput: string) => {
      const validationMessage = getComposerSubmissionValidationMessage(
        {
          prompt: promptRef.current,
          providerInput,
          submissionTarget: "provider-turn",
        },
        m,
      );
      providerInputRejectedRef.current = validationMessage !== null;
      setProviderInputSubmissionError(validationMessage);
      return validationMessage === null;
    },
  }));

  const composerAttachmentMediaRow =
    !isComposerCollapsedMobile &&
    (videoExits.items.length > 0 ||
      imageExits.items.length > 0 ||
      preparingComposerImages.length > 0) ? (
      <ComposerAttachmentMediaRow
        images={composerImages}
        imageExits={imageExits}
        preparingImages={preparingComposerImages}
        videoExits={videoExits}
        nonPersistedImageIds={nonPersistedComposerImageIds}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onSaveImageEdit={saveComposerImageEditStable}
        onExpandImage={onExpandImage}
        onFileOpen={onFileOpen}
        onRemoveImage={removeComposerImage}
        onRemoveFile={removeComposerFileFromDraft}
      />
    ) : null;
  const reserveStashCue =
    !turnRunning && !isComposerResting && !isComposerFooterCompact && !isSoftwareKeyboardOpen;
  const composerAttachButton = showComposerAttachAction ? (
    <ComposerAttachButton
      onOpenPicker={() => composerAttachInputRef.current?.click()}
      onPickFolder={canPickLocalFolder ? pickComposerFolderStable : undefined}
      onAddSecret={canStorePastedSecrets && !requiresSelections ? () => openAddSecret() : undefined}
    />
  ) : null;
  const composerAttachmentFileList =
    !isComposerCollapsedMobile && otherFileExits.items.length > 0 ? (
      <ComposerAttachmentFileList
        fileExits={otherFileExits}
        resolvedTheme={resolvedTheme}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        fileStagingLimit={fileStagingLimit}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onPreviewFile={setPreviewFileId}
        onRemoveFile={removeComposerFileFromDraft}
      />
    ) : null;

  const composerForm = (
    <form
      ref={composerFormRef}
      onSubmit={submitComposerStable}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          composerSendHeld &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          cancelHeldSend();
        }
      }}
      onPointerDownCapture={(event) => {
        const target = event.target;
        if (isInsideRestingComposerControlScope(target)) return;
        if (isInsideCollapsedComposerControls(target)) return;
        if (!(target instanceof Element)) return;
        const isInteractive = Boolean(
          target.closest('button, a, input, select, [role="button"], [role="menuitem"]'),
        );
        if (isInteractive) return;

        setIsComposerScrollCollapsed(false);
        if (isComposerResting && !target.closest('[data-testid="composer-editor"]')) {
          event.preventDefault();
          setIsComposerFocused(true);
          scheduleComposerFocus();
        }
      }}
      onFocusCapture={(event) => {
        const activeElement = event.target;
        if (
          activeElement instanceof Element &&
          activeElement.closest('[data-testid="composer-editor"]')
        ) {
          onTypingGuardFocus();
        }
        if (composerControlsCollapsed && isInsideRestingComposerControlScope(activeElement)) {
          return;
        }
        if (isInsideCollapsedComposerControls(activeElement)) {
          return;
        }
        if (!windowRefocusInFlightRef.current) {
          setIsComposerScrollCollapsed(false);
        }
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        setIsComposerFocused(true);
      }}
      onBlurCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-testid="composer-editor"]')
        ) {
          pendingPromptHistoryRef.current = null;
        }
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        )) {
          onTypingGuardBlur();
        }
        scheduleComposerCollapseCheck();
      }}
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
      {...threadContextDropTargetProps(attachmentTargetKey, activeThread?.title)}
    >
      {isComposerCollapsedMobile && restingControlsHost
        ? createPortal(
            <div
              ref={attachRestingComposerControls}
              data-chat-composer-resting-controls="true"
              aria-hidden={restingControlsVisible ? undefined : true}
              inert={restingControlsVisible ? undefined : true}
              className={cn(
                "relative flex w-max min-w-0 max-w-full items-center gap-1 font-normal text-muted-foreground/70 [&_button]:text-xs!",
                !restingControlsVisible && "invisible",
              )}
            >
              {composerControls}
            </div>,
            restingControlsHost,
          )
        : null}
      {isComposerResting && rewindBanner ? <ComposerBannerStack items={[rewindBanner]} /> : null}
      <ComposerBanner.Dock className={isComposerResting ? "hidden" : undefined}>
        <ComposerBanner.Column>
          <ComposerBannerStack
            key={`stack:${activeThreadId}`}
            items={
              rewindBanner && !isComposerResting
                ? [...bannerStackItems, rewindBanner]
                : bannerStackItems
            }
          />
          <ComposerBanner.Drawer key={`top-drawer:${activeThreadId}`} open={showComposerTopDrawer}>
            <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
              {!isComposerCollapsedMobile && pendingUserInputs.length > 0 ? (
                <FileLinkOpenerContext value={openFileLinkFromChat}>
                  <ComposerPendingUserInputPanel
                    disabled={!canOperateThread}
                    pendingUserInputs={pendingUserInputs}
                    cwd={gitCwd ?? undefined}
                    threadRef={routeThreadRef}
                    respondingRequestIds={
                      activePendingIsResponding && activePendingUserInput
                        ? [...respondingRequestIds, activePendingUserInput.requestId]
                        : respondingRequestIds
                    }
                    answers={activePendingDraftAnswers}
                    questionIndex={activePendingQuestionIndex}
                    onToggleOption={onSelectActivePendingUserInputOption}
                    onAdvance={onAdvanceActivePendingUserInput}
                    onPrevious={onPreviousActivePendingUserInputQuestion}
                    onDismiss={onDismissActivePendingUserInput}
                    supportsQuestionAutoDismiss={props.supportsQuestionAutoDismiss}
                  />
                </FileLinkOpenerContext>
              ) : isComposerCollapsedMobile && pendingUserInputs.length > 0 ? (
                <div data-chat-composer-collapsed-controls="true">
                  <FileLinkOpenerContext value={openFileLinkFromChat}>
                    <ComposerPendingUserInputPanel
                      pendingUserInputs={pendingUserInputs}
                      cwd={gitCwd ?? undefined}
                      threadRef={routeThreadRef}
                      disabled={!canOperateThread}
                      respondingRequestIds={
                        activePendingIsResponding && activePendingUserInput
                          ? [...respondingRequestIds, activePendingUserInput.requestId]
                          : respondingRequestIds
                      }
                      answers={activePendingDraftAnswers}
                      questionIndex={activePendingQuestionIndex}
                      onToggleOption={onSelectActivePendingUserInputOption}
                      onAdvance={onAdvanceActivePendingUserInput}
                      onPrevious={onPreviousActivePendingUserInputQuestion}
                      onDismiss={onDismissActivePendingUserInput}
                      supportsQuestionAutoDismiss={props.supportsQuestionAutoDismiss}
                    />
                  </FileLinkOpenerContext>
                  {!isChoiceOnlyPendingQuestion ||
                  activePendingProgress?.activeQuestion?.multiSelect ? (
                    <ComposerBanner.Body>
                      <div
                        data-chat-composer-mobile-pending-compact="true"
                        className={cn(
                          "flex min-w-0 items-center gap-2 rounded-lg border border-border/55 bg-background/55 p-1.5 pl-3 transition-colors hover:bg-background/80",
                          !activePendingProgress?.activeQuestion?.multiSelect && "p-0",
                        )}
                      >
                        {!isChoiceOnlyPendingQuestion ? (
                          <button
                            type="button"
                            className={cn(
                              "min-w-0 flex-1 truncate bg-transparent py-1.5 text-left text-sm",
                              activePendingProgress?.customAnswer
                                ? "text-foreground"
                                : "text-placeholder",
                              !activePendingProgress?.activeQuestion?.multiSelect && "px-3 py-2",
                            )}
                            onPointerDown={(event) => event.preventDefault()}
                            onClick={expandMobileComposerStable}
                            aria-label={gt`Write custom answer`}
                          >
                            {activePendingProgress?.customAnswer || gt`Write custom answer`}
                          </button>
                        ) : null}
                        {activePendingProgress?.activeQuestion?.multiSelect ? (
                          <ComposerPrimaryActions
                            compact
                            keybindings={keybindings}
                            {...composerPrimaryActionFacts}
                            canInterrupt={false}
                            preserveComposerFocusOnPointerDown
                            onInterrupt={handleInterruptPrimaryActionStable}
                          />
                        ) : null}
                      </div>
                    </ComposerBanner.Body>
                  ) : null}
                </div>
              ) : null}
            </ComposerBanner.Root>
          </ComposerBanner.Drawer>
          {props.attachedContextStrip}
        </ComposerBanner.Column>
        <ComposerStashBadge
          count={stashQueue.length}
          menuOpen={isStashMenuOpen}
          pulseKey={stashPulseKey}
          onToggleMenu={toggleStashMenuStable}
        />
      </ComposerBanner.Dock>
      {showComposerAttachAction ? (
        <ComposerAttachInput
          ref={composerAttachInputRef}
          onPickFiles={addComposerAttachmentsAndFocus}
        />
      ) : null}
      <div className="relative">
        <div
          data-chat-composer-main-surface="true"
          className={composerMainSurfaceClassName(composerProviderState.composerFrameClassName)}
          ref={composerMainSurfaceRef}
          data-inline-resting-controls={restingControlsHost === null ? "true" : undefined}
          data-model-only-strip={
            restingControlsHost?.closest("[data-composer-model-strip]") ? "true" : undefined
          }
        >
          <div
            ref={composerSurfaceRef}
            data-chat-composer-surface="true"
            data-chat-composer-mobile-collapsed={isComposerCollapsedMobile ? "true" : "false"}
            className={cn(
              "rounded-3xl transition-[background-color,box-shadow] duration-200 ease-out motion-reduce:transition-none",
              "in-data-[thread-context-over]:bg-accent/45 in-data-[thread-context-over]:ring-1 in-data-[thread-context-over]:ring-inset in-data-[thread-context-over]:ring-primary/70",
              projectSelectionRequired ? "opacity-75" : null,
              composerProviderState.composerSurfaceClassName,
            )}
          >
            {showCollapsedMobilePromptRow ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  data-chat-composer-transition-prompt="true"
                  className={cn(
                    "min-w-0 flex-1 truncate bg-transparent p-0 text-left text-sm focus:outline-none",
                    prompt.trim() ? "text-foreground" : "text-placeholder",
                  )}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={expandMobileComposerStable}
                  aria-label={gt`Expand composer`}
                >
                  {prompt.trim() ? (
                    <CollapsedComposerPromptPreview
                      prompt={prompt}
                      environmentId={environmentId}
                      cwd={gitCwd ?? undefined}
                      skills={selectedProviderSkills}
                      contextRecords={composerContextRecords}
                      theme={resolvedTheme}
                    />
                  ) : showProviderUnavailable ? (
                    gt`Enable a provider in Settings`
                  ) : promptSuggestion !== null ? (
                    <span dir="auto" className="block truncate text-start">
                      {promptSuggestion.text}
                    </span>
                  ) : (
                    gt`Ask anything...`
                  )}
                </button>
                {collapsedComposerImagePreviews}
                {collapsedComposerPrimaryAction.kind === "stop" ? (
                  <span
                    data-chat-composer-transition-actions="true"
                    data-chat-composer-collapsed-controls="true"
                    className="flex shrink-0"
                  >
                    <ComposerStopButton
                      keybindings={keybindings}
                      canOperateThread={canOperateThread}
                      stopping={collapsedComposerPrimaryAction.stop === "stopping"}
                      insidePendingAction={false}
                      preserveComposerFocusOnPointerDown
                      onStop={collapsedComposerStop.clickStop}
                    />
                  </span>
                ) : (
                  <button
                    type="button"
                    data-chat-composer-transition-actions="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground hover:bg-message-action-hover disabled:opacity-64"
                    disabled={collapsedComposerPrimaryActionDisabled}
                    aria-label={collapsedComposerPrimaryActionLabel}
                    aria-busy={collapsedComposerPrimaryAction.busy || undefined}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (collapsedComposerPrimaryAction.guarded) return;
                      collapsedComposerStop.noteSendClick(event);
                      if (collapsedComposerResumes) onResume();
                      else submitComposer();
                    }}
                  >
                    {collapsedComposerPrimaryAction.busy ? (
                      <Spinner size="sm" aria-hidden="true" />
                    ) : collapsedComposerResumes ? (
                      <PlayIcon weight="fill" className="size-4" aria-hidden="true" />
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M8 3L8 13M8 3L4 7M8 3L12 7"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                )}
              </div>
            ) : null}

            <div
              ref={(node) => {
                setComposerMenuAnchor(node);
                const stopObserving = observeWrappedPrompt(node);
                return () => {
                  setComposerMenuAnchor(null);
                  stopObserving?.();
                };
              }}
              data-chat-composer-body="true"
              className={cn(
                "relative px-3 pb-2 sm:px-4",
                "pt-3.5 sm:pt-4",
                isComposerCollapsedMobile && "hidden",
                isComposerResting && "py-2 sm:py-2",
              )}
            >
              {isStashMenuOpen && !composerMenuOpen && (
                <ComposerCommandMenuLayer anchor={composerMenuAnchor} canOverflowTop>
                  <ComposerStashMenu
                    composerFormRef={composerFormRef}
                    entries={stashQueue}
                    stashShortcutLabel={stashShortcut}
                    sendAllBlockedReason={stashSendAllBlockedReason}
                    onRestore={restoreStashEntryStable}
                    onDelete={deleteStashEntryStable}
                    onSendAll={sendAllStashEntriesStable}
                    onClose={closeStashMenu}
                  />
                </ComposerCommandMenuLayer>
              )}

              <div role="status" aria-atomic="true" className="sr-only">
                {composerSuggestionsVisible && composerMenuItems.length === 0
                  ? isComposerMenuLoading
                    ? composerTriggerKind === "pull-request"
                      ? gt`Finding pull request…`
                      : composerTriggerKind === "skill" ||
                          composerTriggerKind === "slash-command" ||
                          composerTriggerKind === "slash-skill"
                        ? gt`Searching workspace skills…`
                        : gt`Searching workspace files…`
                    : composerMenuEmptyState
                  : ""}
              </div>
              <DeferredComposerCommandMenuLayer
                open={composerSuggestionsVisible}
                anchor={composerMenuAnchor}
              >
                <ComposerCommandMenu
                  listId={composerSuggestionListId}
                  composerFormRef={composerFormRef}
                  items={composerMenuItems}
                  resolvedTheme={resolvedTheme}
                  isLoading={isComposerMenuLoading}
                  triggerKind={composerTriggerKind}
                  emptyStateText={composerMenuEmptyState}
                  highlight={composerMenuHighlight}
                  searchKey={composerMenuSearchKey}
                  defaultToFirst={composerMenuDefaultsToFirst}
                  onSelect={onSelectComposerItemStable}
                  onDismiss={onDismissComposerMenuStable}
                />
              </DeferredComposerCommandMenuLayer>

              <div
                ref={attachmentTrayRef}
                data-composer-attachment-tray=""
                className="flex flex-col"
              >
                {!isComposerCollapsedMobile &&
                  pendingUserInputs.length === 0 &&
                  queuedAttachmentExits.items.length > 0 && (
                    <ComposerQueuedAttachmentRow
                      attachmentExits={queuedAttachmentExits}
                      onRemove={onRemoveEditingQueuedAttachment}
                    />
                  )}

                {composerAttachmentMediaRow}

                {composerAttachmentFileList}
              </div>

              <div
                // Safari types at the text cursor, not at the focus, so the editor cannot wait
                // for the thread's deferred inert when Settings or Usage opens.
                inert={hiddenThread}
                className={cn(
                  "relative transition-opacity duration-150",
                  isComposerResting && "flex min-w-0 items-center gap-1",
                  composerSendHeld && "opacity-65",
                )}
                style={
                  isComposerResting && restingActionsWidth !== null
                    ? { paddingRight: `calc(${restingActionsWidth}px + 1rem)` }
                    : undefined
                }
              >
                {previewFile ? (
                  <ComposerFilePreviewDialog
                    file={previewFile}
                    onRemove={removeComposerFileFromDraft}
                    onPreviewFileIdChange={setPreviewFileId}
                  />
                ) : null}
                <ComposerContextActionsContext value={composerContextActions}>
                  <ComposerMenuPromptEditor
                    highlight={composerMenuHighlight}
                    suggestions={composerSuggestionsVisible ? composerMenuItems : NO_SUGGESTIONS}
                    searchKey={composerMenuSearchKey}
                    defaultToFirst={composerMenuDefaultsToFirst}
                    draftKey={composerDraftTargetKey}
                    answeringQuestion={activePendingProgress !== null}
                    // Switching threads lands focus here, so the label names the thread.
                    ariaLabel={
                      activeThread
                        ? gt`Message ${{ title: activeThread.title }}`
                        : gt({ context: "noun, label of the message input" })`Message`
                    }
                    suggestionListId={composerSuggestionListId}
                    editorRef={composerEditorRef}
                    richTextEnabled={settings.composerRichTextEnabled}
                    literalText={isLiteralPendingAnswer}
                    isPathQueryActive={isPathQueryActiveStable}
                    value={composerEditableText}
                    cursor={composerCursor}
                    contextRecords={composerContextRecords}
                    buildContextClipboardFragment={buildContextClipboardFragmentStable}
                    importContextFragment={importContextFragmentStable}
                    skills={selectedProviderSkills}
                    containerClassName={cn(isComposerResting && "min-w-0 flex-1")}
                    className={cn(
                      !isComposerResting && "sm:min-h-14",
                      showMobilePendingAnswerActions && "max-sm:pb-12",
                      isComposerResting &&
                        "my-0 max-h-8 min-h-8 overflow-hidden py-0 whitespace-pre! leading-8",
                    )}
                    placeholderClassName={cn(
                      isComposerResting &&
                        "flex items-center overflow-hidden whitespace-nowrap leading-8",
                    )}
                    onChange={onPromptChangeStable}
                    onVisibleSelectionChange={expandComposerForEditorChangeStable}
                    onCommandKeyDown={onComposerCommandKeyStable}
                    onPageScrollKeyDown={onPageScrollKeyDown}
                    onPageScrollKeyUp={onPageScrollKeyUp}
                    onPageScrollRelease={onPageScrollRelease}
                    onCitationSubmitAndSend={submitCitationAndSendStable}
                    onCitationDraftSave={saveCitationDraftToPromptStable}
                    citationVoiceDraft={citationVoiceDraft}
                    onPaste={onComposerPasteStable}
                    offerId={offer?.runId ?? null}
                    placeholderAction={
                      offer
                        ? {
                            label: gt`Use suggested prompt`,
                            shortcut: "Tab",
                            onSelect: acceptPromptSuggestionStable,
                          }
                        : undefined
                    }
                    placeholder={
                      offer
                        ? offer.text
                        : isComposerApprovalState
                          ? activePendingApproval?.supportsFeedback
                            ? gt`Send feedback to decline this request`
                            : gt`Send a message to decline and redirect the agent`
                          : activePendingProgress
                            ? isChoiceOnlyPendingQuestion
                              ? gt`Choose an option above`
                              : activePendingProgress.activeQuestion?.options.length === 0
                                ? gt`Type your answer`
                                : gt`Type your own answer, or leave this blank to use the selected option`
                            : projectSelectionRequired
                              ? gt`Choose a project above to start a thread`
                              : showProviderUnavailable
                                ? gt`Enable a provider in Settings to send a message`
                                : composerDraft.triagePrompt
                                  ? gt`Please describe your problem with Supaterm here. The agent will help you file a GitHub issue.`
                                  : m(COMPOSER_PLACEHOLDER)
                    }
                    disabled={
                      projectSelectionRequired ||
                      isChoiceOnlyPendingQuestion ||
                      activePendingIsResponding ||
                      speechInput.freezesEditor
                    }
                    workspaceUnavailable={isChoiceOnlyPendingQuestion}
                  />
                </ComposerContextActionsContext>
                {isComposerResting ? collapsedComposerImagePreviews : null}
                {showMobilePendingAnswerActions ? (
                  <div
                    data-chat-composer-mobile-pending-actions="true"
                    className="absolute bottom-0 right-0 flex items-center justify-end gap-1"
                  >
                    <ComposerPrimaryActions
                      compact
                      keybindings={keybindings}
                      {...composerPrimaryActionFacts}
                      canInterrupt={false}
                      preserveComposerFocusOnPointerDown
                      onInterrupt={handleInterruptPrimaryActionStable}
                    />
                  </div>
                ) : null}
              </div>
            </div>

            {keys.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">
                <PastedSecretChips
                  items={keys}
                  savedNames={savedNames}
                  busy={savingKeys}
                  onRemove={removeKey}
                  onPlain={pastePlainKey}
                  onRename={renameKey}
                  onReplace={replaceKey}
                />
                <Button
                  type="button"
                  size="xs"
                  disabled={duplicateNames || !canStorePastedSecrets || savingKeys}
                  onClick={() => secureKeysStable()}
                >
                  {keys.length === 1 ? gt`Secure key` : gt`Secure all (${{ count: keys.length }})`}
                </Button>
              </div>
            ) : null}
            <ComposerPromptLengthValidation
              message={providerInputSubmissionError ?? composerSubmissionError}
            />

            {isComposerCollapsedMobile ? null : (
              <div
                data-chat-composer-footer="true"
                data-chat-composer-footer-compact={isComposerFooterCompact ? "true" : "false"}
                className={cn(
                  "flex min-w-0 flex-nowrap items-center justify-between gap-2 overflow-visible px-3 pb-3 sm:px-4 sm:pb-4",
                  pendingUserInputs.length > 0 && "pt-2",
                  isComposerFooterCompact ? "gap-1.5" : "gap-2 sm:gap-0",
                  showMobilePendingAnswerActions && keys.length === 0 && "hidden sm:flex",
                  isComposerResting &&
                    "absolute right-px z-10 h-12 w-auto gap-0 py-0 sm:gap-0 sm:py-0",
                  isComposerResting &&
                    (showInlineRestingControls ? "bottom-[calc(2rem+1px)]" : "bottom-px"),
                )}
              >
                <div
                  ref={attachExpandedComposerControls}
                  data-chat-composer-controls="left"
                  data-chat-composer-footer-controls="true"
                  className={cn(
                    "relative -m-1 -ms-3.5 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1 ps-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                    isComposerResting && "hidden",
                  )}
                >
                  {composerControlsCollapsed ? null : composerControls}
                </div>

                <div
                  ref={setRestingActionsElement}
                  data-chat-composer-actions="right"
                  data-chat-composer-transition-actions="true"
                  data-chat-composer-primary-actions-compact={
                    isComposerPrimaryActionsCompact ? "true" : "false"
                  }
                  className="flex shrink-0 flex-nowrap items-center justify-end gap-2"
                >
                  {voiceInputActive ? (
                    <ComposerVoiceSession
                      state={speechInput.state}
                      activity={speechInput.activity}
                      recordingStartedAt={speechInput.recordingStartedAt}
                      microphone={speechInput.microphone}
                      shortcutLabel={dictationShortcutLabel}
                      sendsVoiceMessage={canSendVoiceMessage}
                      onStop={() => void speechInput.stop()}
                      onCancel={speechInput.cancel}
                      onSend={handleSubmitMessageStable}
                      onSkipPostProcessing={speechInput.skipPostProcessing}
                    />
                  ) : (
                    <>
                      {reserveStashCue && stashShortcut && stashDraft ? (
                        <ComposerShortcutCue
                          label={gt({ context: "noun, saved prompts set aside for later" })`Stash`}
                          shortcut={stashShortcut}
                          visible={hasMessageToSend}
                          onClick={() => void stashDraft()}
                        />
                      ) : null}
                      {composerAttachButton}
                      {showComposerAttachAction &&
                      (speechInput.available || speechInput.unavailable) ? (
                        <ComposerSpeechButton
                          state={speechInput.state}
                          destinationLabel={speechInput.transcriptionEnvironmentLabel}
                          unavailable={speechInput.unavailable}
                          shortcutLabel={dictationShortcutLabel}
                          disabled={micDisabled}
                          onPrewarm={speechInput.prewarm}
                          onStart={() => void speechInput.start()}
                        />
                      ) : null}
                    </>
                  )}
                  <VoiceInputSetup
                    environmentId={speechInput.transcriptionEnvironmentId}
                    open={speechInput.setup.open}
                    step={speechInput.setup.step}
                    status={speechInput.status}
                    model={speechInput.setup.model}
                    language={speechInput.setup.language}
                    downloading={speechInput.setup.downloading}
                    error={speechInput.setup.error}
                    onOpenChange={speechInput.setup.setOpen}
                    onRetryCatalog={speechInput.setup.retryCatalog}
                    onDownload={downloadSpeechModel}
                    onCancelDownload={cancelSpeechModelDownload}
                    onStartRecording={startSetupRecording}
                  />

                  {voiceInputActive ? null : (
                    <ComposerPrimaryActions
                      // Stop state belongs to one thread; the composer stays mounted across threads.
                      key={`${environmentId}:${activeThreadId ?? "new"}`}
                      compact={isComposerResting || isComposerFooterCompact}
                      keybindings={keybindings}
                      {...composerPrimaryActionFacts}
                      runId={activeThread?.runtime?.activeRunId ?? null}
                      sendShortcut={settings.sendShortcut}
                      isDraftThread={_isLocalDraftThread}
                      hasMultilinePrompt={prompt.includes("\n")}
                      preserveComposerFocusOnPointerDown={isMobileViewport || isComposerResting}
                      onSubmitMessage={handleSubmitMessageStable}
                      onResume={onResume}
                      onInterrupt={handleInterruptPrimaryActionStable}
                      stopRef={footerStopRef}
                    />
                  )}
                </div>
              </div>
            )}
            {showInlineRestingControls ? (
              <div className="h-8">
                <div
                  ref={setInlineRestingControlsHost}
                  className="absolute bottom-2 inset-x-4 min-w-0"
                >
                  <div
                    ref={restingComposerControlsRef}
                    data-chat-composer-resting-controls="true"
                    aria-hidden={restingControlsVisible ? undefined : true}
                    inert={restingControlsVisible ? undefined : true}
                    className={cn(
                      "relative flex w-max min-w-0 max-w-full items-center gap-1 text-muted-foreground/70 [&_button]:text-xs!",
                      !restingControlsVisible && "invisible",
                    )}
                  >
                    {composerControls}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
  return (
    <>
      {composerForm}
      {addingSecret ? (
        <AddSecretDialog
          environmentId={environmentId}
          takenNames={addingSecret.takenNames}
          onAdd={addSecret}
          close={() => setAddingSecret(null)}
        />
      ) : null}
      {addProviderRequest ? (
        <Suspense fallback={null}>
          <LazyComposerAddProviderDialog
            environmentId={addProviderRequest.environmentId}
            onClose={() =>
              setAddProviderRequest((current) => (current === addProviderRequest ? null : current))
            }
          />
        </Suspense>
      ) : null}
    </>
  );
});
