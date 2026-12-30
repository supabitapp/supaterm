import { useLinkedEnvironments } from "../../state/peerLinks";
import { formatFilePathPosition } from "@supaterm/shared/fileLinks";
import { addMessageReference } from "../../state/messageReference";
import { inlineQuoteMarkdown } from "@supaterm/client-runtime/message-reference";
import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import { projectPanelPath } from "@supaterm/client-runtime/project-entry-path";
import { hasThreadLinks } from "@supaterm/shared/threadLinks";
import { AuthFilesystemReadScope } from "@supaterm/contracts/auth";
import {
  ThreadId,
  MessageId,
  type EnvironmentId,
  type RunId,
  type ScheduledTaskId,
  type TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import type {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
} from "@supaterm/contracts/chatAttachment";
import type {
  OrchestrationMessageContext,
  ReviewCommentContextRecord,
} from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef, RepositoryIdentity } from "@supaterm/contracts/environment";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import { isThreadMoveMessage } from "@supaterm/contracts/orchestratorMcp";
import { useAtomValue } from "@effect/atom-react";
import {
  linkPastedSecretReferences,
  PASTED_SECRET_PRIVACY_NOTE,
} from "@supaterm/client-runtime/secret-request";
import { perfProbe, type PerfProbe } from "../development/perf-probe-hooks";
import { codexArtifactTemplatePresentationLabel } from "@supaterm/shared/codexArtifactTemplatesCopy";
import { formatWholeSecondsDuration } from "@supaterm/shared/orchestrationTimingCopy";
import * as Atom from "effect/reactivity/Atom";
import { CollapsibleUserMessageBody } from "./CollapsibleUserMessageBody";
import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  resolveWorktreeSetupAnchorIndex,
  type WorktreeSetupCardProps,
} from "./worktree-setup-state";
import { blankCodexQuestionFences } from "@supaterm/shared/codexQuestionBlocks";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ThreadHistoryControls } from "@supaterm/client-runtime/thread-history-prefetch";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import {
  ThreadMarkdownVideo,
  ThreadMediaRetainContext,
  ThreadMediaVisibleContext,
} from "./ThreadMarkdownVideo";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import {
  enrichedContextLinkCustomization,
  enrichedThreadLinkCustomization,
  withChipIcon,
} from "../../native/useEnrichedLinkVariants";
import {
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../lib/enrichedLinkPresentation";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";
import {
  ThreadContextDivider,
  ThreadStatusLine,
  type ThreadStatusLineModel,
} from "./thread-context-divider";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import {
  ThreadHandoffDivider,
  ThreadMovedDivider,
  ThreadHandoffRow,
  ThreadModelSwitchNote,
} from "./thread-handoff-row";
import { GuestBubbleTint, GuestMessageName } from "./guestMessageStyle";
import { LinkRequestCard } from "./LinkRequestCard";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import {
  WorktreePreparingHeader,
  WorktreeSetupCard,
  WorktreeSetupDetails,
  WorktreeSetupFoldChip,
  worktreeSetupHandedOff,
} from "./worktree-setup-card";
import { useExitingWorktreeSetup } from "./use-exiting-worktree-setup";
import * as Haptics from "expo-haptics";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { KeyboardController } from "react-native-keyboard-controller";
import { useViewabilityAmount, type LegendListRef } from "@legendapp/list/react-native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { HandoffEndpoints } from "@supaterm/client-runtime/handoff";
import {
  fileQuotePreview,
  isUndeliveredUserMessage,
  resolveUserMessageDelivery,
  resolveUserMessageFileCards,
  resolveUserMessagePresentation,
  splitUserMessageFileQuotes,
} from "@supaterm/client-runtime/user-message";
import { canForkProjectedAssistantItem } from "@supaterm/client-runtime/state/thread-workflows";
import type { WorkflowOpening } from "@supaterm/client-runtime/state/subagentRuntime";
import type { ToolCallVisibility } from "@supaterm/contracts/settings";
import {
  createMessageJumpRunner,
  type MessageJump,
  type MessageJumpHandlers,
} from "@supaterm/client-runtime/message-jump";
import {
  assistantCitationExcerpt,
  serializeAssistantCitation,
  renderAssistantCitationsAsText,
} from "@supaterm/shared/assistantCitations";
import { encodeComposerContextFragment } from "@supaterm/shared/composerContextClipboard";
import { threadChipOrigins } from "@supaterm/client-runtime/thread-web-links";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";
import { useLinkedThreadLinkNames } from "../../state/peerLinks";
import { PROMPT_LINK_MAX_PROMPT_LENGTH, sanitizeLinkedPrompt } from "@supaterm/shared/promptLinks";
import { parseWorkflowRunHref } from "@supaterm/shared/workflowRunLinks";
import {
  parseComposerContextHref,
  collectComposerContextReferences,
  replaceComposerContextReferences,
  formatComposerContextReference,
} from "@supaterm/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@supaterm/shared/composerMentionTokens";
import { ComposerContextSheet } from "../../components/ComposerContextSheet";
import { writeComposerContextClipboard } from "../../lib/composerContextClipboard";
import { type CodexArtifactTemplate } from "@supaterm/shared/codexArtifactTemplates";
import { resolveAssetUrl } from "@supaterm/client-runtime/state/assets";

import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import {
  executeAtomQuery,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { classifyMarkdownImageSource } from "@supaterm/client-runtime/markdown-images";
import { markdownImageSizeKey, viewedImageMarkdownSource } from "@supaterm/shared/markdownLinks";
import {
  contextCompactionTokenCounts,
  resolveViewedImageAsset,
} from "@supaterm/client-runtime/work-log/presentation";
import {
  renderCodexDirectivesForCopy,
  renderCodexInlineDirectivesAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "@supaterm/shared/codexMarkdownDirectives";
import {
  CHAT_LIST_ANCHOR_OFFSET,
  resolveChatListAnchoredEndSpace,
} from "@supaterm/shared/chatList";
import { imageMimeType } from "@supaterm/shared/image";
import { videoMimeType } from "@supaterm/shared/video";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { textDirection } from "@supaterm/shared/textDirection";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useStableCallback } from "../../lib/useStableCallback";
import { isDuoDevice } from "../../lib/device-type";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type ComponentPropsWithRef,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  Image,
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  Share,
  StyleSheet,
  Text as RNText,
  type ColorValue,
  useWindowDimensions,
  View,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useResolveClassNames } from "uniwind";
import { useFilePreviewGallery, FilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import { assetImageSource } from "../../lib/assetImageSource";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import { composerImageGallery } from "../../lib/composerImageGallery";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import {
  isFileBackedComposerAttachment,
  type FileBackedComposerAttachment,
} from "../../lib/composerImages";
import { useLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  rememberSentImage,
  sentImageHandoff,
  type SentImageHandoff,
} from "../../lib/sentImageHandoff";
import { messageImageGallery } from "./messageImageGallery";
import { MARKDOWN_IMAGE_MAX_WIDTH, resolveMarkdownImageDisplaySize } from "./markdownImageSize";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { inlineFilePreviewKind, isPdfFile } from "../../lib/filePreview";
import { ThreadInlineFilePreview } from "./ThreadInlineFilePreview";
import {
  flattenThemeColor,
  themeColorContrastRatio,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useReducedMotionPreference } from "../../lib/useReducedMotionPreference";
import { isKeyboardMotionSuppressed } from "../../lib/motionInput";
import { MOTION_ENTER_DURATION_MS } from "../../lib/motionTiming";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  notifyClipboardWriteStart,
  subscribeClipboardWriteStart,
} from "../../lib/clipboardWriteObserver";
import { useDeadlinePassed } from "../../lib/clock";
import { copyTextWithHaptic, tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";

import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import { splitMarkdownDetails } from "../../lib/markdownDetails";
import { markdownReferenceDefinitions, withReferenceDefinitions } from "../../lib/markdownDocument";
import { hasWideMarkdownBlock } from "../../lib/wideMarkdownBlocks";

import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type MarkdownImageSourceResolver,
  type MarkdownLinkCustomization,
  type MarkdownSelectionMenuItem,
  type MarkdownTextSelection,
  type NativeMarkdownTextStyle,
  type SelectableMarkdownSkill,
} from "../../native/SelectableMarkdownText";

import { AppText as Text } from "../../components/ui/AppText";
import { Toast } from "../../components/ui/Toast";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import {
  markdownFileEmbedLabel,
  resolveMarkdownMediaPreview,
  retargetMarkdownMediaPreview,
} from "../../lib/markdownMedia";
import {
  attachmentVideoPreviewSource,
  mediaVideoThumbnailKey,
  type MediaVideoPreviewSource,
} from "../../lib/videoPreviewSource";
import { CopyTextButton } from "./CopyTextButton";
import { Menu } from "../../components/ui/Menu";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useBarInset, useContentTopInset } from "../../components/ui/useBarInset";
import { copyPromptLink } from "../prompt-links/prompt-link-actions";
import {
  parseReviewCommentMessageSegments,
  reviewCommentChipLabel,
} from "../review/reviewCommentSelection";

import {
  ReviewCommentCard,
  useReviewCommentColors,
  type ReviewCommentColors,
} from "../review/ReviewCommentCard";
import { cn } from "../../lib/cn";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadWorkLogSizing,
  type LayoutVariant,
} from "../../lib/layout";
import { uuidv4 } from "../../lib/uuid";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import { highlightCode, withTokenStarts } from "../../lib/highlights";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";

import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import {
  createThreadFeedCache,
  createWorkRowCopyCoordinator,
  threadFeedCompactionIdleAges,
  feedEntryHistoryEndOrdinal,
  failedFeedRunIds,
  deriveThreadFeedPresentation,
  feedReplyIsInProgress,
  threadFeedRunIsInProgress,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  isLinkRequestActivityGroup,
  isHandoffRequestActivityGroup,
  isSecretRequestActivityGroup,
  type ThreadFeedDisplay,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
  type WorkRowCopyCoordinator,
  type WorkRowCopyRequest,
  messageFoldRunId,
  threadFeedEntryMatchesSource,
} from "../../lib/threadActivity";
import {
  expandRunFold,
  INITIAL_RUN_FOLDS,
  runFoldsAfterLatestRunChange,
  toggleRunFold,
  type RunFolds,
} from "@supaterm/client-runtime/work-log/run-folds";
import {
  historyGapSeamsByRow,
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadBoundary,
  type ThreadHistoryAutoLoadGap,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
  type ThreadHistoryGapSeam,
} from "@supaterm/client-runtime/state/threads";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import {
  resolveThreadFeedReflowAnchor,
  type ThreadFeedReflowAnchor,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-scroll-position";
import {
  collapsedWorkLogHeight,
  joinedWorkGroupHeight,
  ThreadDisclosureChevron,
  ThreadWorkGroupToggle,
  ThreadThinkingRow,
  ThreadWorkLog,
  type RenderReasoning,
  WORK_GROUP_TOGGLE_HEIGHT,
} from "./thread-work-log";
import type { ViewedImageRenderer } from "./thread-work-log-detail";
import { ThreadSubagentGroup } from "./thread-subagent-group";
import {
  appendPendingThreadMessages,
  createPendingTurnAppender,
  createThreadFeedGrouping,
  isCompactionCommandFeedEntry,
  type GroupedThreadFeedRow,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { deliveryNotice, SLOW_MESSAGE_DELAY_MS } from "@supaterm/client-runtime/thread-outbox";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { PendingMessageNotice } from "./PendingMessageNotice";
import { PendingMessageActions, PendingVoiceMessageBody } from "./PendingVoiceMessage";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import {
  resolveThreadFeedFixedItemSize,
  threadWorkRowNeedsMeasurement,
} from "./thread-feed-item-size";
import { ThreadFeedLoading } from "./thread-feed-loading";
import { useThreadFeedLoading } from "./use-thread-feed-loading";
import { htmlRenderFrameHeight } from "@supaterm/shared/htmlRender";
import { htmlRenderRowHeight, ThreadHtmlRender } from "./HtmlRenderWebView";
import { ThreadMcpApp } from "./McpAppWebView";

import { assetEnvironment, useAssetUrl, useRefreshAssetUrl } from "../../state/assets";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import {
  environmentSession,
  readEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import {
  agentDelegateWorktrees,
  agentGitDirectories,
  agentWorkingDirectories,
  findAgentReplyFile,
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@supaterm/client-runtime/workspace-basename-lookup";
import {
  resolveThreadLink,
  useEnvironmentPreviewTunnelOff,
  useLiveThreadLinkLabels,
  useQuietThreadShellSelector,
} from "../../state/entities";
import { useThreadChipIcons } from "./useThreadChipIcons";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useEnvironmentConnection, useEnvironmentPresentation } from "../../state/presentation";
import {
  AttachmentUploadProgress,
  useAttachmentUploadActivity,
} from "../../components/AttachmentUploadProgress";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { composerDocumentAttachmentRecord } from "../../lib/composerContext";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
} from "../../state/threads";
import { ThreadWorkflowOpening, useWorkflowOpening } from "./thread-workflow-opening";
import { useAtomCommand } from "../../state/use-atom-command";
import { useV2ItemSupport } from "../../state/v2-item-support";
import {
  fileRoutePathSegments,
  isAbsolutePath,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { waitForThreadShellReady, watchShownPage } from "./threadForkNavigation";
import {
  fileChipClipboardPath,
  fileChipMenu,
  resolveFileChipTarget,
  type FileChipTarget,
} from "./fileChipMenu";
import {
  findLatestTurnChangingFile,
  type ThreadCheckpointSummary,
} from "@supaterm/client-runtime/state/thread-checkpoints";
import { getReviewSectionIdForCheckpoint } from "../review/reviewModel";
import { setReviewSelectedSectionIdForThread } from "../review/reviewState";
import { mediaLibraryKind } from "../../lib/saveToMediaLibrary";
import { useFileChipShare } from "./useFileChipShare";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useOpenThreadLink } from "./useOpenThreadLink";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "./ThreadMarkdownImage";
import { INLINE_SVG_DATA_URL } from "../../lib/svgDataUrl";
import { ZoomableImagePressable } from "./ZoomableImagePressable";
import { openSettings } from "../settings/settings-navigation";
import { loopbackUrlForDevice } from "../browser/browserTabs";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
  THREAD_FEED_MAINTAIN_VISIBLE_CONTENT_POSITION,
} from "./threadFeedEndFollow";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";
import { T, useMessages, useGT, msg, part, plural, useLocale } from "gt-react-native";
import { threadErrorText } from "@supaterm/client-runtime/state/threads";
import { type MessageResolver } from "../../i18n/messages";

const deliveryIcons = {
  unread: "clock",
  steer: "arrow.uturn.forward",
  failed: "exclamationmark.circle",
  cancelled: "xmark.circle",
} as const;

// iOS interactive dismissal starts only once the finger reaches the keyboard, below the floating
// composer, so a drag toward older messages dismisses it explicitly.
const KEYBOARD_DISMISS_DRAG_DISTANCE = 16;

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  // Native iOS blockquotes and adjacent selectable text are separate layout
  // chunks. Giving their shrink-to-fit bubble a definite width keeps both
  // chunks measured against the width at which UIKit draws them.
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

const TURN_FOLD_HEIGHT = 42;
// Rows re-measure within a few frames of a width change.
const REFLOW_ANCHOR_TTL_MS = 1_000;
const FEED_PADDING_TOP = 12;
const VIEWED_IMAGE_GAP = 8;
const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
const THREAD_FEED_DISCLOSURE_ENTER_TRANSITION = FadeIn.duration(MOTION_ENTER_DURATION_MS)
  .easing(Easing.bezier(0.32, 0.72, 0, 1))
  .reduceMotion(ReduceMotion.Never);

// Entering animations must only play for rows born just now — LegendList
// remounts rows when they scroll back into view, and replaying an entrance for
// old content would be its own kind of jank.
const FRESH_ENTRY_WINDOW_MS = 3_000;
function nowTimestampMs(): number {
  return performance.now();
}

function isFreshTimestamp(input: string): boolean {
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ENTRY_WINDOW_MS;
}

export type ThreadFeedHistoryControls = ThreadHistoryControls & {
  readonly gaps: ReadonlyArray<ThreadHistoryGapSeam>;
  readonly onLoadGap: (seamItemId: string) => Promise<unknown>;
  /** A visible turn item holds a deferred turn fold, which can hide a jump target. */
  readonly hasDeferredTurnWork: boolean;
};

export interface ThreadFeedPins {
  readonly itemIds: ReadonlySet<TurnItemId>;
  readonly onToggle:
    | ((projectedItem: OrchestrationV2ProjectedTurnItem, pinned: boolean) => void)
    | null;
}

export interface ThreadFeedProps {
  readonly detailRef: ScopedThreadRef | null;
  readonly childThreadInputs?: ThreadFeedDisplay["childThreadInputs"];
  readonly onOpenAgents?: (() => void) | undefined;
  /** The cached messages can be out of date while the thread checks in; they dim until it is current. */
  readonly syncing?: boolean;
  readonly toolCallVisibility?: ToolCallVisibility;
  readonly foldBackgroundUpdates?: boolean;
  readonly windowsHost?: boolean;
  readonly cutOffRun?: ThreadFeedDisplay["cutOffRun"];
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly preparingWorktree?: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  /** The feed's first message is a prompt this client is still creating the thread with. */
  readonly creatingThread: boolean;
  readonly dispatchingMessageId: MessageId | null;
  readonly onEditPendingMessage: ((message: QueuedThreadMessage) => void) | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly workspaceRoot?: string | null;
  readonly repositoryIdentity?: RepositoryIdentity | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingHandoff?: HandoffEndpoints | null;
  /** Thread states that close the feed: background work, then snooze or done. */
  readonly statusLines?: ReadonlyArray<ThreadStatusLineModel>;
  readonly footer?: ReactNode;
  readonly contentPresentation: ThreadContentPresentation;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: MessageId | null;
  /** Open at the last user message instead of the end, unless the feed resumes a position. */
  readonly openAtLastUserMessage?: boolean;
  /** Opens the feed at this row instead of its end, when the first render holds the row. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly sendingWithKeyboard?: boolean;
  readonly fitShortFeedToViewport?: boolean;
  readonly contentBottomInset?: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly pins?: ThreadFeedPins;
  readonly messageJump?: MessageJump | null;
  readonly onMessageJumpFailed?: MessageJumpHandlers["fail"];
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly onAnnotateAssistantText?:
    | ((messageId: MessageId, selection: MarkdownTextSelection) => void)
    | undefined;
  /** The draft a quote from an HTML render lands in; set exactly when annotating is offered. */
  readonly annotationDraftKey?: string | undefined;
  readonly onAttachPreviewFile?: AttachPreviewFile | undefined;
}

async function waitForThreadShell(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): Promise<boolean> {
  const atom = environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, threadId));
  return waitForThreadShellReady({
    read: () => appAtomRegistry.get(atom) !== null,
  });
}

const COPY_PROMPT_LINK_MENU_ACTION = {
  id: "copy-prompt-link",
  title: msg("Copy prompt link"),
  image: "link",
};
const PIN_MESSAGE_MENU_ACTION = { id: "toggle-pin", title: msg("Pin message"), image: "pin" };
const UNPIN_MESSAGE_MENU_ACTION = {
  id: "toggle-pin",
  title: msg("Unpin message"),
  image: "pin.slash",
};

interface MessagePinToggle {
  readonly pinned: boolean;
  readonly toggle: () => void;
}

function pinToggleOf(
  pins: ThreadFeedPins | undefined,
  projectedItem: OrchestrationV2ProjectedTurnItem | undefined,
): MessagePinToggle | null {
  const onToggle = pins?.onToggle;
  if (!pins || !onToggle || !projectedItem) return null;
  const pinned = pins.itemIds.has(projectedItem.sourceItemId);
  return { pinned, toggle: () => onToggle(projectedItem, pinned) };
}

const MESSAGE_ACTION_HIT_SLOP = { top: 10, bottom: 10, left: 1, right: 1 };

function MessagePinButton(props: {
  readonly pinned: boolean;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.pinned ? gt`Unpin message` : gt`Pin message`}
      accessibilityState={{ selected: props.pinned }}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      hitSlop={MESSAGE_ACTION_HIT_SLOP}
      className="h-7 w-7 items-center justify-center"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      <SymbolView
        name={props.pinned ? "pin.fill" : "pin"}
        size={props.iconSize}
        tintColor={props.iconColor}
        type="monochrome"
      />
    </Pressable>
  );
}

function UserMessageCopyButton(props: {
  readonly text: string;
  readonly onBeforeCopy: () => void;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
  readonly pin?: MessagePinToggle | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const button = (
    <CopyTextButton
      accessibilityLabel={gt`Copy message`}
      text={props.text}
      onBeforeCopy={props.onBeforeCopy}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = replaceComposerContextReferences(props.text, (reference) => reference.label);
  const pin = props.pin;
  const actions = [
    ...(linkText.length > PROMPT_LINK_MAX_PROMPT_LENGTH ||
    sanitizeLinkedPrompt(linkText).text.length === 0
      ? []
      : [COPY_PROMPT_LINK_MENU_ACTION]),
    ...(pin ? [pin.pinned ? UNPIN_MESSAGE_MENU_ACTION : PIN_MESSAGE_MENU_ACTION] : []),
  ].map((action) => ({ ...action, title: m(action.title) }));
  if (actions.length === 0) return button;
  return (
    <Menu
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") {
          props.onBeforeCopy();
          void copyPromptLink(linkText);
        }
        if (nativeEvent.event === "toggle-pin") pin?.toggle();
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

function AssistantForkButton(props: {
  readonly environmentId: EnvironmentId;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
}) {
  const gt = useGT();
  const support = useV2ItemSupport({
    environmentId: props.environmentId,
    sourceThreadId: props.projectedItem.sourceThreadId,
    sourceItemId: props.projectedItem.sourceItemId,
  });
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const canFork = canForkProjectedAssistantItem({
    projectedItem: props.projectedItem,
    capabilities: support.providerSession?.capabilities,
  });
  const runId = props.projectedItem.item.runId;

  if (!canFork || runId === null) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Fork from this response`}
      disabled={busy}
      onPress={() => {
        const targetThreadId = ThreadId.make(uuidv4());
        const stillOnSourcePage = watchShownPage();
        setBusy(true);
        void Haptics.selectionAsync();
        void forkFromRun({
          environmentId: props.environmentId,
          input: {
            sourceThreadId: props.projectedItem.sourceThreadId,
            targetThreadId,
            runId,
            title: gt`${{ title: props.sourceTitle }} fork`,
            creationSource: "mobile",
          },
        })
          .then(async (result) => {
            if (isAtomCommandInterrupted(result)) return;
            if (result._tag !== "Success") {
              Dialog.alert(
                gt`Could not confirm fork`,
                gt`Reconnect and check the thread list before trying again.`,
              );
              return;
            }
            const targetThreadReady = await waitForThreadShell(props.environmentId, targetThreadId);
            if (!targetThreadReady) {
              Dialog.alert(
                gt`Fork created`,
                gt`Its thread data did not reach this client. Reconnect and try opening it from the thread list.`,
              );
              return;
            }
            if (!stillOnSourcePage()) return;
            selectDetail({
              name: "Thread",
              params: { environmentId: props.environmentId, threadId: targetThreadId },
            });
          })
          .finally(() => setBusy(false));
      }}
      hitSlop={MESSAGE_ACTION_HIT_SLOP}
      className="h-7 w-7 items-center justify-center disabled:opacity-40"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      {busy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name="arrow.triangle.branch"
          size={props.iconSize}
          tintColor={props.iconColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

function AssistantShareButton(props: {
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  if (props.text.trim().length === 0) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Share response`}
      onPress={() => {
        void Haptics.selectionAsync();
        Share.share({ message: props.text }).catch((cause: unknown) =>
          console.error("Failed to share response.", cause),
        );
      }}
      hitSlop={MESSAGE_ACTION_HIT_SLOP}
      className="h-7 w-7 items-center justify-center"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      <SymbolView
        name="square.and.arrow.up"
        size={props.iconSize}
        tintColor={props.iconColor}
        type="monochrome"
      />
    </Pressable>
  );
}

function MessageImage(props: {
  readonly source: ComponentPropsWithRef<typeof ExpoImage>["source"];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly accessibilityLabel: string;
  readonly handoff?: SentImageHandoff;
  readonly onPress: () => void;
  readonly onLoad?: (size: { readonly width: number; readonly height: number }) => void;
  readonly onError?: () => void;
}) {
  const imageStyle = useResolveClassNames(props.className);
  const [loadedSize, setSize] = useState<{ width: number; height: number } | null>(null);
  // Until it loads, assume a handed-off image is a photo larger than the bubble's caps.
  const size =
    loadedSize ??
    (props.handoff ? { width: props.handoff.aspectRatio * 4096, height: 4096 } : null);
  const contentFit = props.maxWidth === undefined ? "cover" : "contain";
  const displaySize =
    props.maxWidth !== undefined && size !== null
      ? resolveMarkdownImageDisplaySize({
          sourceWidth: size.width,
          sourceHeight: size.height,
          availableWidth: props.maxWidth,
        })
      : null;
  return (
    <ZoomableImagePressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      style={[
        imageStyle,
        { overflow: "hidden" },
        props.maxWidth !== undefined
          ? (displaySize ?? {
              width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH),
              aspectRatio: 1.3,
            })
          : props.height !== undefined
            ? { height: props.height }
            : undefined,
      ]}
    >
      <ExpoImage
        source={props.source}
        cachePolicy="memory-disk"
        style={{ width: "100%", height: "100%" }}
        contentFit={contentFit}
        placeholder={props.handoff ? { uri: props.handoff.uri } : undefined}
        placeholderContentFit={contentFit}
        onLoad={(event) => {
          if (props.maxWidth !== undefined) setSize(event.source);
          props.onLoad?.(event.source);
        }}
        onError={props.onError}
      />
    </ZoomableImagePressable>
  );
}

function MessageAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const previewSource = remoteAttachmentImageSource(props.environmentId, props.attachmentId, props);
  const { resource } = previewSource;
  const sourceIdentifier = filePreviewSourceIdentifier(previewSource);
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedImage = useRef(false);
  const { handoff } = props;
  const source =
    uri !== null
      ? assetImageSource(props.environmentId, resource, uri)
      : handoff !== undefined
        ? { uri: handoff.uri }
        : null;

  if (source === null) {
    return (
      <View
        className={`${props.className} items-center justify-center`}
        style={
          props.maxWidth !== undefined
            ? { width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH), aspectRatio: 1.3 }
            : props.height !== undefined
              ? { height: props.height }
              : undefined
        }
      >
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        key={props.attachmentId}
        source={source}
        className={props.className}
        maxWidth={props.maxWidth}
        height={props.height}
        accessibilityLabel={gt`Open ${{ name: props.name }}`}
        {...handoffProps(handoff)}
        onPress={() => props.onPressPreview(withGallery({ ...previewSource, sourceIdentifier }))}
        onLoad={(size) => {
          retriedImage.current = false;
          if (handoff)
            props.onImageLoad?.({ uri: handoff.uri, aspectRatio: size.width / size.height });
        }}
        onError={() => {
          if (retriedImage.current) return;
          retriedImage.current = true;
          void refreshAssetUrl();
        }}
      />
    </PresentationSource>
  );
}

function isImageAttachment(attachment: ChatAttachment): attachment is ChatImageAttachment {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function isFileAttachment(attachment: ChatAttachment): attachment is ChatFileAttachment {
  return attachment.type === "file";
}

function isMediaAttachment(attachment: ChatAttachment): boolean {
  return (
    isImageAttachment(attachment) ||
    (isFileAttachment(attachment) && videoMimeType(attachment) !== null)
  );
}

function MessageAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly standaloneFile?: boolean;
  readonly available?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const sourceIdentifier = useId();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const preparedConnection = usePreparedConnection(props.environmentId);
  const { attachment } = props;
  const videoType = videoMimeType(attachment);
  const isPdf = isPdfFile(attachment);
  const fileTypeLabel = isPdf
    ? "PDF"
    : (attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
      gt({ context: "generic file type label" })`File`);
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes, messages, locale);
  const httpBaseUrl = Option.isSome(preparedConnection)
    ? preparedConnection.value.httpBaseUrl
    : null;
  const openingRef = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const openTarget = `${props.environmentId}:${attachment.id}:${httpBaseUrl}`;
  const [openingTarget, setOpeningTarget] = useState(openTarget);
  if (openingTarget !== openTarget) {
    setOpeningTarget(openTarget);
    setOpening(false);
  }
  const abortedOpenTargetRef = useRef(openTarget);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- aborts the in-flight attachment open request when the attachment, environment or server URL changes
  useEffect(() => {
    if (abortedOpenTargetRef.current === openTarget) return;
    abortedOpenTargetRef.current = openTarget;
    openingRef.current?.abort();
    openingRef.current = null;
  }, [openTarget]);

  useFocusEffect(() => {
    setOpening(false);
    return () => {
      openingRef.current?.abort();
      openingRef.current = null;
    };
  });

  const shareFile = (sourceIdentifier?: string) => {
    if (props.available === false || httpBaseUrl === null || openingRef.current) return;
    const controller = new AbortController();
    openingRef.current = controller;
    setOpening(true);
    const finish = (message: string | null) => {
      if (message !== null && !controller.signal.aborted) {
        Dialog.alert(gt`Could not open attachment`, message);
      }
      if (openingRef.current === controller) {
        openingRef.current = null;
        setOpening(false);
      }
    };
    void (async () => {
      const result = await createAssetUrl({
        environmentId: props.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
          },
        },
      });
      if (controller.signal.aborted) return finish(null);
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        return finish(errorDisplayMessage(error, messages) ?? gt`The attachment is unavailable.`);
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) return finish(gt`The attachment could not be opened.`);
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment,
          signal: controller.signal,
          sourceIdentifier,
        }),
      );
      if (shared._tag === "Failure") {
        const error = squashAtomCommandFailure(shared);
        return finish(errorDisplayMessage(error, messages) ?? gt`The attachment is unavailable.`);
      }
      finish(null);
    })();
  };

  const openAttachment = () =>
    isPdf
      ? props.onPressPreview({
          kind: "pdf",
          name: attachment.name,
          environmentId: props.environmentId,
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: "application/pdf",
          },
          sourceIdentifier,
        })
      : navigation.navigate("ThreadAttachment", {
          environmentId: String(props.environmentId),
          ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
          attachmentId: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: String(attachment.sizeBytes),
        });
  const inlineKind = inlineFilePreviewKind(attachment);
  if (inlineKind) {
    return (
      <PresentationSource identifier={sourceIdentifier}>
        <ThreadInlineFilePreview
          key={attachment.id}
          source={{
            kind: "document",
            name: attachment.name,
            mimeType: attachment.mimeType,
            environmentId: props.environmentId,
            resource: {
              _tag: "attachment",
              attachmentId: attachment.id,
              fileName: attachment.name,
              mimeType: attachment.mimeType,
              disposition: "inline",
            },
          }}
          sizeBytes={attachment.sizeBytes}
          onOpen={openAttachment}
          onPlaybackStart={props.onPlaybackStart}
          onLongPress={() => shareFile(sourceIdentifier)}
        />
      </PresentationSource>
    );
  }

  if (videoType !== null) {
    return (
      <View className="my-1" style={{ width: 224, maxWidth: "100%" }}>
        <ThreadMarkdownVideo
          source={attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier)}
          onPlaybackStart={props.onPlaybackStart}
        />
      </View>
    );
  }

  const disabled = props.available === false || opening || httpBaseUrl === null;
  return (
    <PresentationSource
      identifier={sourceIdentifier}
      className="my-1"
      style={{ width: 280, maxWidth: "100%" }}
    >
      <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
          accessibilityValue={{ text: `${fileTypeLabel}, ${sizeLabel}` }}
          accessibilityState={{ disabled, busy: opening }}
          disabled={disabled}
          className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
          onLongPress={() => shareFile(sourceIdentifier)}
          onPress={openAttachment}
        >
          <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
            {opening ? (
              <AppActivityIndicator size="small" />
            ) : (
              <PierreEntryIcon path={attachment.name} kind="file" size={26} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-supaterm-medium text-sm text-foreground" numberOfLines={2}>
              {attachment.name}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {fileTypeLabel} · {sizeLabel}
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {props.standaloneFile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Download ${{ name: attachment.name }}`}
            accessibilityState={{ disabled, busy: opening }}
            disabled={disabled}
            className="mr-1 min-h-11 w-11 items-center justify-center rounded-lg active:bg-subtle disabled:opacity-40"
            onPress={() => shareFile(sourceIdentifier)}
          >
            <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
      </View>
    </PresentationSource>
  );
}

const handoffProps = (handoff: SentImageHandoff | undefined) => (handoff ? { handoff } : {});

function UserMessageMedia(props: {
  readonly showUploadProgress: boolean;
  readonly messageId: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly pendingAttachments: QueuedThreadMessage["attachments"];
  readonly environmentId: EnvironmentId;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const attachments = [...props.pendingAttachments, ...props.attachments];
  const collage = attachments.length > 1 && attachments.every(isImageAttachment);
  const loneVideo = attachments.length === 1 && !isImageAttachment(attachments[0]!);
  const loneVideoProps = loneVideo ? { loneMaxWidth: Math.min(320, props.maxWidth) } : {};
  const imageProps = (index: number) => ({
    className: "w-full bg-user-bubble-foreground/15",
    maxWidth: collage ? undefined : props.maxWidth,
    height: !collage
      ? undefined
      : attachments.length === 2 || (attachments.length === 3 && index === 0)
        ? 192
        : attachments.length === 3
          ? (192 - StyleSheet.hairlineWidth) / 2
          : 96,
  });
  const media = [
    ...props.pendingAttachments.map((attachment, index) => {
      const image = isImageAttachment(attachment);
      return {
        image,
        content:
          image && attachment.uploadedAttachmentId ? (
            <MessageAttachmentImage
              environmentId={props.environmentId}
              attachmentId={attachment.uploadedAttachmentId}
              name={attachment.name}
              mimeType={attachment.mimeType}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(loaded) => rememberSentImage(props.messageId, index, loaded)}
              onPressPreview={props.onPressPreview}
            />
          ) : !image ? (
            <UserMessageVideo
              environmentId={props.environmentId}
              messageId={props.messageId}
              index={index}
              local={isFileBackedComposerAttachment(attachment) ? attachment : null}
              uploaded={
                attachment.uploadedAttachmentId === undefined
                  ? null
                  : { ...attachment, type: "file", id: attachment.uploadedAttachmentId }
              }
              onPlaybackStart={props.onPlaybackStart}
              {...loneVideoProps}
            />
          ) : (
            <PendingMessageImage
              attachment={attachment}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(image) => rememberSentImage(props.messageId, index, image)}
              onPressPreview={props.onPressPreview}
            />
          ),
      };
    }),
    ...props.attachments.map((attachment, index) => ({
      image: isImageAttachment(attachment),
      content: isImageAttachment(attachment) ? (
        <MessageAttachmentImage
          environmentId={props.environmentId}
          attachmentId={attachment.id}
          name={attachment.name}
          mimeType={attachment.mimeType}
          {...imageProps(props.pendingAttachments.length + index)}
          {...handoffProps(sentImageHandoff(props.messageId, index))}
          onPressPreview={props.onPressPreview}
        />
      ) : isFileAttachment(attachment) ? (
        <UserMessageVideo
          environmentId={props.environmentId}
          messageId={props.messageId}
          index={index}
          local={null}
          uploaded={attachment}
          onPlaybackStart={props.onPlaybackStart}
          {...loneVideoProps}
        />
      ) : null,
    })),
  ];
  const renderMedia = (index: number) => {
    const attachment = props.showUploadProgress ? props.pendingAttachments[index] : undefined;
    return (
      <>
        {media[index]?.content}
        {attachment ? (
          <PendingMediaUpload environmentId={props.environmentId} attachment={attachment} />
        ) : null}
      </>
    );
  };
  return collage ? (
    <View
      className="overflow-hidden rounded-[20px] bg-border"
      style={{ width: 320, maxWidth: "100%", alignSelf: "flex-end", gap: StyleSheet.hairlineWidth }}
    >
      {media.length === 3 ? (
        <View className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
          <View className="min-w-0" style={{ flex: 3 }}>
            {renderMedia(0)}
          </View>
          <View className="min-w-0" style={{ flex: 2, gap: StyleSheet.hairlineWidth }}>
            <View>{renderMedia(1)}</View>
            <View>{renderMedia(2)}</View>
          </View>
        </View>
      ) : (
        media.flatMap((_, index) =>
          index % 2 === 0
            ? [
                // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; position is the stable identity
                <View key={index} className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
                  <View className="min-w-0 flex-1">{renderMedia(index)}</View>
                  {media[index + 1] ? (
                    <View className="min-w-0 flex-1">{renderMedia(index + 1)}</View>
                  ) : null}
                </View>,
              ]
            : [],
        )
      )}
      <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
    </View>
  ) : (
    <View className="items-end gap-2">
      {media.map((item, index) => (
        <View
          // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; a new key would remount the media
          key={index}
          className={loneVideo ? undefined : "overflow-hidden rounded-[20px]"}
          style={{ width: item.image ? undefined : 320, maxWidth: "100%" }}
        >
          {renderMedia(index)}
          {/* A lone video draws its own edge; its frame can be narrower than its actions. */}
          {loneVideo ? null : (
            <View
              pointerEvents="none"
              className="absolute inset-0 rounded-[20px] border border-border"
            />
          )}
        </View>
      ))}
    </View>
  );
}

function PendingMediaUpload(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: DraftComposerAttachment;
}) {
  const { connection } = useEnvironmentConnection(props.environmentId);
  const activity = useAttachmentUploadActivity({
    environmentId: props.environmentId,
    attachments: [props.attachment],
    connected: connection?.phase === "connected",
  });
  return activity !== null ? (
    <AttachmentUploadProgress
      activity={activity}
      name={props.attachment.name}
      video={!isImageAttachment(props.attachment)}
    />
  ) : null;
}

function PendingMessageImage(props: {
  readonly attachment: QueuedThreadMessage["attachments"][number];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const { attachment, handoff } = props;
  const fileBacked = isFileBackedComposerAttachment(attachment);
  const preview = useLocalAttachmentPreview(fileBacked ? attachment : null);
  // The composer already showed this image; reuse its pixels and shape instead of a blank box.
  const uri =
    handoff?.uri ?? (fileBacked ? preview.uri : (attachment.dataUrl ?? attachment.previewUri));
  return (
    <MessageImage
      key={attachment.id}
      source={uri == null ? undefined : { uri }}
      className={props.className}
      maxWidth={props.maxWidth}
      height={props.height}
      accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
      {...handoffProps(handoff)}
      onLoad={(size) => {
        if (uri) props.onImageLoad?.({ uri, aspectRatio: size.width / size.height });
      }}
      onPress={() => {
        const source = composerImageGallery([attachment])[0];
        if (source) props.onPressPreview(withGallery(source));
      }}
    />
  );
}

/**
 * A sent video from queueing through delivery. Every stage renders this one player under a
 * thumbnail key of message and position, so swapping the local file for the server copy keeps
 * the poster on screen instead of remounting to black and extracting a frame again.
 */
function UserMessageVideo(props: {
  readonly environmentId: EnvironmentId;
  readonly messageId: string;
  readonly index: number;
  readonly local: FileBackedComposerAttachment | null;
  readonly uploaded: ChatFileAttachment | null;
  readonly onPlaybackStart: () => void;
  readonly loneMaxWidth?: number;
}) {
  const sourceIdentifier = useId();
  const preview = useLocalAttachmentPreview(props.local);
  const localMimeType =
    props.local !== null ? (videoMimeType(props.local) ?? props.local.mimeType) : null;
  const current: MediaVideoPreviewSource | null =
    props.local !== null && localMimeType !== null && preview.uri !== null
      ? {
          type: "media",
          name: props.local.name,
          mimeType: localMimeType,
          uri: preview.uri,
          actionsSource: {
            name: props.local.name,
            mimeType: localMimeType,
            attachment: props.local,
          },
        }
      : props.uploaded !== null
        ? attachmentVideoPreviewSource(props.environmentId, props.uploaded, sourceIdentifier)
        : null;
  // Each copy of a message reopens its local file; keep the last source while the next one loads.
  const [shown, setShown] = useState(current);
  if (
    current !== null &&
    (shown === null || mediaVideoThumbnailKey(current) !== mediaVideoThumbnailKey(shown))
  ) {
    setShown(current);
  }
  const source = current ?? shown;
  if (source === null) {
    return (
      <View className="aspect-video items-center justify-center rounded-[20px] bg-black">
        {preview.error ? (
          <Text className="p-3 text-center text-xs text-white/70">{preview.error.message}</Text>
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }
  return (
    <ThreadMarkdownVideo
      source={source}
      thumbnailKey={JSON.stringify(["user-message-video", props.messageId, props.index])}
      onPlaybackStart={props.onPlaybackStart}
      borderRadius={20}
      loneMaxWidth={props.loneMaxWidth}
    />
  );
}

/** A message's files as its bubble shows them. */
function MessageAttachmentList(props: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  return props.attachments.map((attachment) =>
    isImageAttachment(attachment) ? (
      <MessageAttachmentImage
        key={attachment.id}
        environmentId={props.environmentId}
        attachmentId={attachment.id}
        name={attachment.name}
        mimeType={attachment.mimeType}
        className="mt-1.5 aspect-[1.3] w-full rounded-[18px] bg-subtle-strong"
        onPressPreview={props.onPressPreview}
      />
    ) : isFileAttachment(attachment) ? (
      <MessageAttachmentFile
        key={attachment.id}
        environmentId={props.environmentId}
        attachment={attachment}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
    ) : (
      <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
    ),
  );
}

function MessageAttachmentUnknown(props: { readonly name: string }) {
  return (
    <View className="flex-row items-center gap-2 py-1">
      <PierreEntryIcon path={props.name} kind="file" size={16} />
      <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
        {props.name}
      </Text>
    </View>
  );
}

// LegendList only computes hook visibility when the list has a viewability config.
const THREAD_MEDIA_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

// UIKit does not find a feed that mounts after the screen appears, as on a draft's first send.
// Unregistered, the header loses its scroll-edge blur and the title draws over the feed.
// Header minimization observes this scroll view.
function ThreadFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} className={cn(props.className, "bg-screen")} />
    </NativeScrollViewMarker>
  );
}

function ThreadMediaVisibility(props: {
  readonly rowId: string;
  readonly setRetainedRowId: Dispatch<SetStateAction<string | null>>;
  readonly children: ReactNode;
}) {
  const { rowId, setRetainedRowId } = props;
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ThreadFeedEntry>((token) => setVisible(token.sizeVisible > 0));
  const retain = useCallback(
    (retained: boolean) =>
      setRetainedRowId((current) => (retained ? rowId : current === rowId ? null : current)),
    [rowId, setRetainedRowId],
  );
  return (
    <ThreadMediaRetainContext value={retain}>
      <ThreadMediaVisibleContext value={visible}>{props.children}</ThreadMediaVisibleContext>
    </ThreadMediaRetainContext>
  );
}

/** The reply a link sits in; a file it cites may be where the agent worked before writing it. */
type MarkdownLinkReply = Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">;

type WithGallery = ReturnType<typeof useFilePreviewGallery>;

interface MarkdownLinkHandlers {
  readonly environmentId?: EnvironmentId;
  readonly onLinkPress: (
    href: string,
    reply?: MarkdownLinkReply,
    withGallery?: WithGallery,
  ) => void;
  /**
   * `checkpoints` are the latest of the thread that owns `reply` (the feed's own without one), for
   * a menu that has to follow them (Open diff).
   */
  readonly fileContextMenu: (
    href: string,
    checkpoints?: ReadonlyArray<ThreadCheckpointSummary>,
    reply?: MarkdownLinkReply,
  ) => MarkdownFileContextMenu | undefined;
  /** The checkpoint summaries of the thread that owns `reply`, which file links subscribe to. */
  readonly checkpointSummariesAtom?: (
    reply?: MarkdownLinkReply,
  ) => Atom.Atom<ReadonlyArray<ThreadCheckpointSummary>>;
  readonly onFileContextMenuAction: (
    href: string,
    actionId: string,
    reply?: MarkdownLinkReply,
    withGallery?: WithGallery,
  ) => void;
  /** `withGallery` pages the image through its message's images; the feed's viewer sits outside that scope. */
  readonly onImagePress?: (href: string, withGallery?: WithGallery) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
  readonly repositoryIdentity?: RepositoryIdentity | null;
  readonly windowsDrivePaths?: boolean;
}

interface MarkdownStyleSets {
  readonly user: MarkdownStyleSet;
  readonly assistant: MarkdownStyleSet;
}

interface MarkdownStyleSet {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "chart.bar.xaxis",
  spreadsheet: "chart.bar.xaxis",
  site: "safari",
  "google-docs": "doc.text",
  "google-slides": "chart.bar.xaxis",
  "google-sheets": "chart.bar.xaxis",
  image: "camera",
  email: "text.bubble",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const direction = textDirection(props.template.displayName);
  return (
    <View
      className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3"
      style={direction ? { direction } : undefined}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[props.template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-supaterm-bold text-sm text-foreground" numberOfLines={1}>
          {props.template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(props.template.artifactKind, messages)}
        </Text>
      </View>
      {props.onUse ? (
        <Button
          label={gt`Use template`}
          tone="secondary"
          accessibilityLabel={gt`Use ${{ name: props.template.displayName }} template`}
          onPress={() => props.onUse?.(props.template)}
        />
      ) : null}
    </View>
  );
}

const NO_CHECKPOINT_SUMMARIES_ATOM = Atom.make<ReadonlyArray<ThreadCheckpointSummary>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:thread-feed:checkpoint-summaries:null"),
);

/**
 * A turn's checkpoint lands after the message that names its file; iOS builds link menus on
 * render, so Open diff follows it here. Only text that can hold a file link (inline, reference
 * or code) subscribes; other text gets undefined and the menu reads the checkpoints itself.
 */
function useMessageLinkHandlers(
  markdown: string,
  handlers: MarkdownLinkHandlers,
  reply: MarkdownLinkReply | undefined,
) {
  const atom =
    /\]\(|\]:|`/.test(markdown) && handlers.checkpointSummariesAtom
      ? handlers.checkpointSummariesAtom(reply)
      : null;
  const summaries = useAtomValue(atom ?? NO_CHECKPOINT_SUMMARIES_ATOM);
  const checkpoints = atom === null ? undefined : summaries;
  const withGallery = useFilePreviewGallery();
  const { onImagePress } = handlers;
  return {
    ...handlers,
    fileContextMenu: (href: string) => handlers.fileContextMenu(href, checkpoints, reply),
    ...(onImagePress ? { onImagePress: (href: string) => onImagePress(href, withGallery) } : {}),
    onLinkPress: (href: string) => handlers.onLinkPress(href, reply, withGallery),
    onFileContextMenuAction: (href: string, actionId: string) =>
      handlers.onFileContextMenuAction(href, actionId, reply, withGallery),
  };
}

const AssistantMarkdownContent = memo(function AssistantMarkdownContent(props: {
  readonly isStreaming?: boolean;
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly onCopyThought?: (() => void) | undefined;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly reply?: MarkdownLinkReply | undefined;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly messageId?: MessageId;
  readonly onAnnotate?:
    | ((messageId: MessageId, selection: MarkdownTextSelection) => void)
    | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
}) {
  const gt = useGT();
  const liveMarkdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  useLinkedThreadLinkNames(props.markdown, props.environmentId);
  const threadIcons = useThreadChipIcons(props.environmentId, liveMarkdown);
  const linkHandlers: MarkdownLinkHandlers = {
    ...useMessageLinkHandlers(props.markdown, props.linkHandlers, props.reply),
    linkCustomization: (href) =>
      withChipIcon(props.linkHandlers.linkCustomization?.(href), threadIcons.get(href)),
  };
  const { messageId, onAnnotate, onCopyThought } = props;
  const selectionMenuItems = useMemo(() => {
    const items: MarkdownSelectionMenuItem[] = [
      ...(onCopyThought
        ? [{ title: gt`Copy thought`, icon: "doc.on.doc", onPress: onCopyThought }]
        : []),
      ...(messageId && onAnnotate
        ? [
            {
              title: gt({ context: "verb, quotes selected code into the prompt" })`Quote`,
              icon: "quote.bubble",
              onPress: (selection: MarkdownTextSelection) => onAnnotate(messageId, selection),
            },
          ]
        : []),
    ];
    return items.length > 0 ? items : undefined;
  }, [gt, messageId, onAnnotate, onCopyThought]);

  return (
    <AssistantMarkdownBlocks
      markdown={liveMarkdown}
      isStreaming={props.isStreaming}
      markdownStyles={props.markdownStyles}
      linkHandlers={linkHandlers}
      onUseArtifactTemplate={props.onUseArtifactTemplate}
      selectionMenuItems={selectionMenuItems}
      renderImage={props.renderImage}
      skills={props.skills}
    />
  );
});

// Folds split first, so an artifact card inside a fold stays inside it.
function AssistantMarkdownBlocks(props: {
  readonly isStreaming?: boolean;
  readonly markdown: string;
  /** The reply's reference definitions, passed down by the enclosing fold. */
  readonly definitions?: ReadonlyArray<string> | undefined;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly selectionMenuItems?: ReadonlyArray<MarkdownSelectionMenuItem> | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
}) {
  const m = useMessages();
  const blocks = splitMarkdownDetails(props.markdown, m).map((block) =>
    block.kind === "details"
      ? block
      : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
  );
  const [first] = blocks;
  // A reply rendered as one document resolves its own references; skip the extra parse.
  const whole = blocks.length === 1 && first?.kind === "markdown" && first.segments.length === 1;
  const definitions =
    props.definitions ?? (whole ? [] : markdownReferenceDefinitions(props.markdown));
  return blocks.map((block) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          initiallyOpen={block.open}
        >
          <AssistantMarkdownBlocks {...props} markdown={block.body} definitions={definitions} />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      return (
        <SelectableMarkdownText
          key={`markdown:${offset}`}
          markdown={renderCodexInlineDirectivesAsMarkdown(
            withReferenceDefinitions(segment.markdown, definitions),
          )}
          isStreaming={props.isStreaming}
          skills={props.skills}
          textStyle={props.markdownStyles.nativeTextStyle}
          {...props.linkHandlers}
          selectionMenuItems={props.selectionMenuItems}
          renderImage={props.renderImage}
        />
      );
    });
  });
}

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen);
  const iconSubtleColor = useUniwindTheme()["--color-icon-subtle"];
  return (
    <View className="my-2 border-y border-border">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-10 flex-row items-center gap-2 py-2"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={iconSubtleColor}
        />
        <Text className="min-w-0 shrink font-supaterm-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? <View className="pb-3 pl-5">{props.children}</View> : null}
    </View>
  );
}

function useMarkdownStyles(): MarkdownStyleSets {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const markdownBodyColor = theme["--color-md-body"];
  const markdownStrongColor = theme["--color-md-strong"];
  const markdownLinkColor = theme["--color-md-link"];
  const markdownBlockquoteBorder = theme["--color-md-blockquote-border"];
  const markdownCodeBg = theme["--color-md-code-bg"];
  const markdownCodeText = theme["--color-md-code-text"];
  const markdownInlineCodeText = theme["--color-foreground-secondary"];
  const markdownHrColor = theme["--color-md-hr"];
  // Native chip drawing parses opaque hex only, and this role is translucent.
  const contextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-user-bubble"],
  );
  const markdownUserBodyColor = theme["--color-user-bubble-foreground"];
  const markdownUserCodeBg = theme["--color-md-user-code-bg"];
  const markdownUserCodeText = theme["--color-md-user-code-text"];
  const markdownUserInlineCodeText = theme["--color-user-bubble-foreground-muted"];
  const markdownUserFenceBg = theme["--color-md-user-fence-bg"];
  // Rules and markers take the bubble's own ink, thinned, so they hold on any themed bubble.
  const userBubbleInk = (alpha: number) =>
    flattenThemeColor(
      themeColorWithAlpha(markdownUserBodyColor, alpha),
      theme["--color-user-bubble"],
    );
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;

  return {
    user: {
      nativeTextStyle: {
        color: markdownUserBodyColor,
        strongColor: markdownUserBodyColor,
        mutedColor: themeColorWithContrast(
          flattenThemeColor(markdownUserInlineCodeText, theme["--color-user-bubble"]),
          theme["--color-user-bubble"],
        ),
        linkColor: themeColorWithContrast(markdownLinkColor, theme["--color-user-bubble"]),
        inlineCodeColor: markdownUserInlineCodeText,
        codeColor: markdownUserCodeText,
        codeBackgroundColor: markdownUserCodeBg,
        codeBlockBackgroundColor: markdownUserFenceBg,
        fileTextColor: markdownUserBodyColor,
        quoteMarkerColor: userBubbleInk(0.35),
        dividerColor: userBubbleInk(0.18),
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
    assistant: {
      nativeTextStyle: {
        color: markdownBodyColor,
        strongColor: markdownStrongColor,
        mutedColor: theme["--color-foreground-secondary"],
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownCodeText,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
  };
}

const selectShellTitle = (shell: { readonly title: string } | null) =>
  shell === null ? null : shell.title.trim();

/** Messages from other agents fold to one line so the user's own messages stay easy to find. */
function AgentMessageFoldHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId?: ThreadId;
  /** A linked environment's sender title, for when this client cannot reach it. */
  readonly senderTitle?: string;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly iconSubtleColor: ColorValue;
}) {
  const gt = useGT();
  const senderShellTitle = useQuietThreadShellSelector(
    props.senderThreadId ? scopeThreadRef(props.environmentId, props.senderThreadId) : null,
    selectShellTitle,
  );
  const label = senderShellTitle || props.senderTitle?.trim() || gt`Agent`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label }}: ${{ summary: props.summary }}`}
      accessibilityHint={
        props.expanded ? gt`Double tap to hide the message.` : gt`Double tap to show the message.`
      }
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={4}
      className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className="max-w-[50%] shrink-0 font-supaterm-medium text-sm text-user-bubble-foreground-muted"
      >
        {label}
      </Text>
      <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
        {props.summary}
      </Text>
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

function OpenSenderThreadButton(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId: ThreadId;
  /** In a linked environment, shown only when this client is connected to it. */
  readonly linked?: boolean;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const linkedEnvironment = useEnvironmentPresentation(props.linked ? props.environmentId : null);
  if (props.linked && linkedEnvironment.presentation === null) return null;
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(props.senderThreadId),
        })
      }
    >
      <Text className="font-supaterm-medium text-xs text-foreground-secondary">
        <T>Open thread</T>
      </Text>
    </Pressable>
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function ThreadAutomationMessageRow(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
  readonly timestampLabel: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly bubbleColor: ColorValue;
  readonly bubbleMaxWidth: number | "85%";
  readonly contentMaxWidth: number;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
  readonly note: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const tasks = useEnvironmentQuery(
    props.scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const taskTitle = tasks.data?.tasks.find((task) => task.id === props.scheduledTaskId)?.title;
  const summary = taskTitle ?? props.text.trim().split(/\r?\n/, 1)[0] ?? "";

  return (
    <View className="mb-2 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: props.bubbleColor,
          maxWidth: props.bubbleMaxWidth,
          ...(props.expanded ? { width: props.bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Automation: ${{ summary }}`}
          accessibilityHint={
            props.expanded ? gt`Double tap to hide the prompt.` : gt`Double tap to show the prompt.`
          }
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={4}
          className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={14}
            weight="medium"
            tintColorClassName="accent-user-bubble-foreground-muted"
            type="monochrome"
          />
          <Text className="font-supaterm-medium text-sm text-user-bubble-foreground-muted">
            <T>Automation</T>
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
        {props.expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext value={props.contentMaxWidth}>
              <UserMessageContent
                text={props.text}
                environmentId={props.environmentId}
                context={props.context}
                markdownStyles={props.markdownStyles}
                reviewCommentColors={props.reviewCommentColors}
                skills={props.skills}
                linkHandlers={props.linkHandlers}
                renderImage={props.renderImage}
                onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {props.note}
      {props.expanded ? (
        <View className="mt-1 flex-row items-center justify-end gap-2 pr-0.5">
          {props.scheduledTaskId ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => openSettings(navigation, "SettingsScheduledTasks")}
            >
              <Text className="font-supaterm-medium text-xs text-foreground-secondary">
                <T>Open automation</T>
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-supaterm-medium text-xs tabular-nums text-foreground-secondary">
            {props.timestampLabel}
          </Text>
          <UserMessageCopyButton
            text={props.text}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            onCopy={undefined}
            tintColor={props.iconSubtleColor}
          />
        </View>
      ) : null}
    </View>
  );
}

function RunFoldButton({
  entry,
  environmentId,
  threadId,
  onToggle,
  rowSizing,
  iconColor,
}: {
  entry: Extract<ThreadFeedEntry, { type: "run-fold" }>;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onToggle: (runId: RunId) => void;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  iconColor: ColorValue;
}) {
  const gt = useGT();
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = entry.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (entry.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [entry.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey && failed ? gt`Couldn't load work. Tap to retry.` : null;
  const loading = entry.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error && entry.expanded) load();
    else onToggle(entry.runId);
  };

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded, busy: loading }}
        onPress={toggle}
        hitSlop={4}
        className="min-w-0 flex-1 flex-row items-center gap-2"
        style={{
          minHeight: Math.max(
            entry.agents ? 44 : TURN_FOLD_HEIGHT - 3.5,
            rowSizing.estimatedRowHeight,
          ),
        }}
      >
        {entry.workingSince ? (
          <RunFoldWorking
            environmentId={environmentId}
            startedAt={entry.workingSince}
            rowSizing={rowSizing}
          />
        ) : (
          <Text
            key={rowSizing.textSizeKey}
            numberOfLines={1}
            className="shrink font-supaterm-medium text-sm tabular-nums text-foreground-muted"
          >
            {entry.label}
            {error ? ` · ${error}` : ""}
          </Text>
        )}
        <ThreadDisclosureChevron
          expanded={entry.expanded}
          collapsedDirection="right"
          size={15}
          tintColor={iconColor}
        />
      </Pressable>
      {loading ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="gap-2 px-1 pb-2"
        >
          {(["40%", "60%", "33%"] as const).map((width) => (
            <View key={width} className="flex-row items-center gap-2">
              <View className="size-3 rounded bg-subtle-strong" />
              <View className="h-2.5 rounded-full bg-subtle-strong" style={{ width }} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function compactionLabel(
  label: string,
  item: OrchestrationV2TurnItem,
  idleAge: string | undefined,
  resolve: MessageResolver,
  locale: string,
) {
  const tokens =
    item.type === "compaction" && item.status === "completed"
      ? contextCompactionTokenCounts(item, locale)
      : null;
  const text =
    idleAge === undefined || item.type !== "compaction" || item.status !== "completed"
      ? label
      : tokens
        ? resolve(
            msg`Context compacted after ${{ age: idleAge }} idle ${{ before: tokens.before }} → ${{ after: tokens.after }} tokens`,
          )
        : resolve(msg`Context compacted after ${{ age: idleAge }} idle`);
  // Non-breaking spaces keep "549K → 16.8K tokens" on one line when the label wraps.
  return text.replace(/ (→|tokens)/g, "\u00A0$1").replace(/→ /g, "→\u00A0");
}

function RunFoldWorking(props: {
  environmentId: EnvironmentId;
  startedAt: string;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(true));
  return (
    <Text
      key={props.rowSizing.textSizeKey}
      numberOfLines={1}
      className="shrink font-supaterm-medium text-sm tabular-nums text-foreground-muted"
    >
      {gt`Working for ${{
        duration: formatWholeSecondsDuration(nowMs - Date.parse(props.startedAt), messages),
      }}`}
    </Text>
  );
}

const EMPTY_ASSISTANT_MESSAGE_TEXT_ATOM = Atom.make<string | null>(null).pipe(
  Atom.withLabel("mobile-assistant-message-text:empty"),
);

const AssistantMessageRow = memo(function AssistantMessageRow({
  message,
  row: props,
  showAssistantMeta,
  failedRun,
}: {
  readonly message: Extract<ThreadFeedRow, { type: "message" }>["message"];
  readonly row: Parameters<typeof renderFeedEntry>[1];
  readonly showAssistantMeta: boolean;
  readonly failedRun: boolean;
}) {
  const { detailRef, iconSubtleColor } = props;
  const itemId = message.projectedItem?.item.id;
  const liveText = useAtomValue(
    message.streaming && detailRef !== null && itemId !== undefined
      ? environmentThreadDetails.assistantMessageTextAtom(detailRef, itemId)
      : EMPTY_ASSISTANT_MESSAGE_TEXT_ATOM,
  );
  const renderedText = renderAssistantCitationsAsText(liveText ?? message.text);
  const attachments = message.attachments ?? [];
  const styles = props.markdownStyles.assistant;
  const messagePin = pinToggleOf(props.pins, message.projectedItem);
  const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
  // Only an agent's reply holds a Codex question block; plans and reasoning stay as written.
  const shownMarkdown = blankCodexQuestionFences(renderedText);
  if (renderedText.trim().length === 0 && attachments.length === 0) {
    return null;
  }

  const enterAnimated = props.motionEnabled && isFreshTimestamp(message.createdAt);
  return (
    <Animated.View
      className={cn(
        showAssistantMeta && !failedRun ? "mb-5 px-1" : "mb-1 px-1",
        hasWideBlock && "w-full",
      )}
      {...(enterAnimated ? { entering: FadeIn.duration(220) } : {})}
    >
      {renderedText.trim().length > 0 ? (
        <MarkdownImageAvailableWidthContext value={props.markdownContentWidth}>
          <AssistantMarkdownContent
            markdown={shownMarkdown}
            isStreaming={message.streaming}
            environmentId={props.environmentId}
            markdownStyles={styles}
            linkHandlers={props.markdownLinkHandlers}
            reply={message.projectedItem}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            messageId={message.id}
            onAnnotate={props.onAnnotateAssistantText}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
          />
        </MarkdownImageAvailableWidthContext>
      ) : null}
      <MessageAttachmentList
        attachments={attachments}
        environmentId={props.environmentId}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
      {showAssistantMeta ? (
        <View className="mt-1 flex-row items-center gap-1">
          <CopyTextButton
            accessibilityLabel={props.resolve(msg("Copy message"))}
            text={renderCodexDirectivesForCopy(renderedText)}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            tintColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
          />
          <AssistantShareButton
            text={renderCodexDirectivesForCopy(renderedText)}
            iconColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
          />
          {message.projectedItem ? (
            <AssistantForkButton
              environmentId={props.environmentId}
              iconColor={iconSubtleColor}
              buttonSize={props.replyActionSize.button}
              iconSize={props.replyActionSize.icon}
              projectedItem={message.projectedItem}
              sourceTitle={props.threadTitle}
            />
          ) : null}
          {messagePin && !message.streaming ? (
            <MessagePinButton
              pinned={messagePin.pinned}
              iconColor={iconSubtleColor}
              buttonSize={props.replyActionSize.button}
              iconSize={props.replyActionSize.icon}
              onPress={messagePin.toggle}
            />
          ) : null}
          <Text className="font-supaterm-medium text-xs tabular-nums text-foreground-secondary">
            {props.formatMessageTime(message.updatedAt)}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
});

function renderFeedEntry(
  info: { item: GroupedThreadFeedRow; index: number },
  props: Pick<
    ThreadFeedProps,
    | "detailRef"
    | "environmentId"
    | "listRef"
    | "onOpenAgents"
    | "onUseArtifactTemplate"
    | "onAnnotateAssistantText"
    | "annotationDraftKey"
    | "skills"
    | "dispatchingMessageId"
    | "onEditPendingMessage"
    | "threadId"
    | "worktreeSetup"
  > & {
    /** The fold row of the turn the worktree setup handed off to. */
    readonly setupFoldRowId: string | null;
    readonly onOpenSetupDetails: () => void;
    readonly pendingActivityMessageId: string | undefined;
    readonly slowMessageId: MessageId | null;
    readonly formatMessageTime: (input: string) => string;
    readonly copiedRowId: string | null;
    readonly motionEnabled: boolean;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
    readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
    readonly expandedWorkRowHeights: Map<string, number>;
    readonly onWorkGroupResize: (key: string, height: number) => void;
    readonly inProgressTurnId: RunId | null;
    readonly runlessWorkActive: boolean;
    readonly compactionIdleAgesByEntryId: ReadonlyMap<string, string>;
    readonly resolve: MessageResolver;
    readonly locale: string;
    readonly onCancelPendingWorkRowCopy: () => void;
    readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
    readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
    readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
    readonly onToggleTurnFold: (runId: RunId) => void;
    readonly onPressPreview: (source: FilePreviewSource) => void;
    readonly onPlaybackStart: () => void;
    readonly markdownLinkHandlers: MarkdownLinkHandlers;
    readonly renderMarkdownImage: MarkdownImageRenderer;
    readonly renderViewedImage: ViewedImageRenderer;
    readonly renderReasoning: RenderReasoning;
    readonly iconSubtleColor: string | import("react-native").ColorValue;
    readonly replyActionSize: { readonly button: number; readonly icon: number };
    readonly screenColor: string;
    readonly userBubbleColor: string | import("react-native").ColorValue;
    readonly markdownStyles: MarkdownStyleSets;
    readonly reviewCommentColors: ReviewCommentColors;
    readonly reviewCommentBubbleWidth: number;
    readonly themeAppearance: "light" | "dark";
    readonly duoColumns: boolean;
    readonly userBubbleMaxWidth: number;
    readonly markdownContentWidth: number;
    readonly contentWidth: number;
    readonly threadTitle: string;
    readonly workflowOpening: WorkflowOpening | null;
    readonly pins: ThreadFeedPins | undefined;
  },
) {
  const entry = info.item;
  const { markdownStyles, iconSubtleColor, userBubbleColor } = props;

  if (entry.type === "pending-fold") {
    return (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        <View
          className="min-h-11 min-w-0 flex-1 flex-row items-center"
          style={{
            minHeight: Math.max(TURN_FOLD_HEIGHT - 3.5, props.workRowSizing.estimatedRowHeight),
          }}
        >
          <Text
            key={props.workRowSizing.textSizeKey}
            numberOfLines={1}
            className="shrink font-supaterm-medium text-sm text-foreground-muted"
          >
            {props.resolve(msg({ context: "message not yet sent" })`Pending`)}
          </Text>
        </View>
      </View>
    );
  }

  if (entry.type === "run-fold") {
    const active = !entry.expanded && entry.agents?.active;
    const count = !entry.expanded && (active || entry.agents?.total);
    const agentsLabel = entry.agentsOnly
      ? entry.label
      : !count
        ? null
        : active
          ? props.resolve(
              msg`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`,
            )
          : props.resolve(
              msg`${plural({ count }, { one: part`${{ count }} agent`, other: part`${{ count }} agents` })}`,
            );
    return (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        {entry.agentsOnly ? null : entry.workingSince && !entry.agents ? (
          <View className="min-h-11 min-w-0 flex-1 flex-row items-center">
            <RunFoldWorking
              environmentId={props.environmentId}
              startedAt={entry.workingSince}
              rowSizing={props.workRowSizing}
            />
          </View>
        ) : (
          <RunFoldButton
            key={entry.id}
            entry={entry}
            environmentId={props.environmentId}
            threadId={props.threadId}
            onToggle={props.onToggleTurnFold}
            rowSizing={props.workRowSizing}
            iconColor={iconSubtleColor}
          />
        )}
        {agentsLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.resolve(msg`Open agents, ${{ agents: agentsLabel }}`)}
            accessibilityHint={props.resolve(msg("Opens this turn's subagents"))}
            onPress={props.onOpenAgents}
            className={cn(
              "min-h-[44px] max-w-[52%] flex-row items-center gap-1 active:opacity-70",
              !entry.agentsOnly && "pl-2",
            )}
          >
            <Text
              numberOfLines={1}
              className="shrink font-supaterm-medium text-sm text-foreground-muted"
            >
              {agentsLabel}
            </Text>
            <SymbolView name="chevron.right" size={12} tintColor={iconSubtleColor} />
          </Pressable>
        ) : null}
        {props.worktreeSetup && entry.id === props.setupFoldRowId ? (
          <WorktreeSetupFoldChip
            {...props.worktreeSetup}
            onOpenDetails={props.onOpenSetupDetails}
          />
        ) : null}
      </View>
    );
  }
  if (entry.type === "thinking") {
    return (
      <ThreadThinkingRow
        detailRef={props.detailRef}
        rowSizing={props.workRowSizing}
        iconSubtleColor={iconSubtleColor}
        label={entry.label}
        waitingOnSubagents={entry.waitingOnSubagents}
        providerStartingLabel={entry.providerStartingLabel}
        providerStartingDriver={entry.providerStartingDriver}
        streamingSource={entry.streamingSource}
      />
    );
  }

  if (entry.type === "html-render") {
    return (
      <ThreadHtmlRender
        environmentId={props.environmentId}
        threadId={props.threadId}
        render={entry.render}
        itemId={entry.itemId}
        annotationDraftKey={props.annotationDraftKey}
        frameWidth={props.contentWidth}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "sent-message") {
    return (
      <View className="mb-1 px-1">
        <MarkdownImageAvailableWidthContext value={props.markdownContentWidth}>
          <AssistantMarkdownContent
            markdown={entry.text}
            environmentId={props.environmentId}
            markdownStyles={markdownStyles.assistant}
            linkHandlers={props.markdownLinkHandlers}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            messageId={MessageId.make(entry.itemId)}
            onAnnotate={props.onAnnotateAssistantText}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
          />
        </MarkdownImageAvailableWidthContext>
        {entry.text.trim().length > 0 ? (
          <View className="mt-1 flex-row items-center gap-1">
            <CopyTextButton
              accessibilityLabel={props.resolve(msg("Copy message"))}
              text={entry.text}
              onBeforeCopy={props.onCancelPendingWorkRowCopy}
              tintColor={iconSubtleColor}
              buttonSize={props.replyActionSize.button}
              iconSize={props.replyActionSize.icon}
            />
          </View>
        ) : null}
      </View>
    );
  }

  if (entry.type === "viewed-images") {
    const thumbnailWidth = Math.floor((props.contentWidth - VIEWED_IMAGE_GAP) / 2);
    return (
      <View className="flex-row flex-wrap pb-2" style={{ gap: VIEWED_IMAGE_GAP }}>
        {entry.images.map(({ path, pending, dimensions }) => (
          <View key={path} style={{ width: thumbnailWidth }}>
            {pending ? (
              // The running Read may not have written the file yet, so hold its frame unrequested.
              <ThreadMarkdownImageView
                uri={null}
                sourceKey={path}
                unavailable={false}
                alt={null}
                onPressPreview={props.onPressPreview}
              />
            ) : (
              props.renderViewedImage(path, dimensions, thumbnailWidth)
            )}
          </View>
        ))}
      </View>
    );
  }

  if (entry.type === "mcp-app") {
    return (
      <ThreadMcpApp
        key={entry.app.attachmentId}
        environmentId={props.environmentId}
        threadId={entry.sourceThreadId}
        conversationThreadId={props.threadId}
        itemId={entry.itemId}
        revision={entry.revision}
        app={entry.app}
        width={props.contentWidth}
      />
    );
  }

  if (entry.type === "work-toggle") {
    return (
      <ThreadWorkGroupToggle
        detailRef={props.detailRef}
        environmentId={props.environmentId}
        rowSizing={props.workRowSizing}
        expanded={entry.expanded}
        hiddenCount={entry.hiddenCount}
        iconSubtleColor={iconSubtleColor}
        summary={entry.summary}
        summaryKind={entry.summaryKind}
        themeAppearance={props.themeAppearance}
        toolSurface={entry.toolSurface}
        toolIcon={entry.toolIcon}
        toolSourceKey={entry.toolSourceKey}
        summaryToolIcon={entry.summaryToolIcon}
        hasFailure={entry.hasFailure}
        shimmer={entry.shimmer}
        stepId={entry.stepId}
        thought={entry.thought}
        streamingThoughtItemId={entry.streamingThoughtItemId}
        onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
      />
    );
  }

  if (entry.type === "activity-group" && isContextHandoffActivityGroup(entry)) {
    return (
      <ThreadHandoffRow
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        surfaceColor={props.screenColor}
      />
    );
  }

  if (entry.type === "activity-group" && isSecretRequestActivityGroup(entry)) {
    return (
      <SecretRequestCard
        holdPosition={() => {
          const list = props.listRef.current;
          if (!list) return;
          list.cancelScroll();
          list.anchorVisibleContent({ key: entry.id });
          return () => list.cancelScroll();
        }}
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        continuesWorkLog={entry.continuesWorkLog}
      />
    );
  }

  if (entry.type === "activity-group" && isHandoffRequestActivityGroup(entry)) {
    return (
      <HandoffRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        continuesWorkLog={entry.continuesWorkLog}
      />
    );
  }

  if (entry.type === "activity-group" && isLinkRequestActivityGroup(entry)) {
    return (
      <LinkRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        continuesWorkLog={entry.continuesWorkLog}
      />
    );
  }

  if (entry.type === "activity-group" && isContextCompactionActivityGroup(entry)) {
    const label = entry.activities[0]!.summary;
    const item = entry.activities[0]!.projectedItem.item;
    const active =
      props.inProgressTurnId !== null &&
      entry.runId === props.inProgressTurnId &&
      item.status === "running";
    const failure =
      item.type === "compaction" && item.status === "failed" ? item.summary?.trim() : undefined;
    return (
      <ThreadContextDivider
        label={
          failure
            ? `${label} · ${failure}`
            : compactionLabel(
                label,
                item,
                props.compactionIdleAgesByEntryId.get(entry.id),
                props.resolve,
                props.locale,
              )
        }
        icon={
          item.status === "failed" ? "exclamationmark.circle" : "arrow.down.right.and.arrow.up.left"
        }
        iconColor={iconSubtleColor}
        active={active}
        failed={item.status === "failed"}
      />
    );
  }

  if (entry.type === "message") {
    const { message } = entry;
    const isUser = message.role === "user";
    const presentation = resolveUserMessagePresentation(message);
    const renderedText = isUser
      ? presentation.text
      : renderAssistantCitationsAsText(presentation.text);
    const styles = isUser ? markdownStyles.user : markdownStyles.assistant;
    const messagePin = pinToggleOf(props.pins, message.projectedItem);
    const hasCopyText = presentation.text.trim().length > 0;
    const attachments = message.attachments ?? [];
    const hasReviewCommentContext = presentation.text.includes("<review_comment");
    // Android positions a content-sized bubble's children during the unclamped pass and never moves
    // them once `maxWidth` clamps, so a wider block overlaps its paragraphs. Pinning the width
    // removes that pass.
    const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
    const showAssistantMeta =
      entry.terminalAssistant &&
      !feedReplyIsInProgress(message, {
        unsettledRunId: props.inProgressTurnId,
        runlessWorkActive: props.runlessWorkActive,
      });
    const modelSwitch =
      message.projectedItem?.item.type === "user_message"
        ? message.projectedItem.item.modelSwitch
        : undefined;
    const modelSwitchNote = modelSwitch ? (
      <ThreadModelSwitchNote environmentId={props.environmentId} modelSwitch={modelSwitch} />
    ) : null;

    if (isUser && props.workflowOpening?.messageId === message.id) {
      return (
        <>
          <ThreadWorkflowOpening
            environmentId={props.environmentId}
            threadId={props.threadId}
            opening={props.workflowOpening}
          />
          {modelSwitchNote ? <View className="items-end">{modelSwitchNote}</View> : null}
        </>
      );
    }
    if (isUser && isThreadMoveMessage(message)) {
      return (
        <>
          <ThreadMovedDivider
            fromEnvironmentId={message.linkedSender?.environmentId}
            toEnvironmentId={props.environmentId}
            iconColor={iconSubtleColor}
          />
          {modelSwitchNote ? <View className="items-end">{modelSwitchNote}</View> : null}
        </>
      );
    }
    if (isCompactionCommandFeedEntry(entry)) {
      // Stands in for the compaction item until the provider reports it.
      const active = props.inProgressTurnId !== null && message.runId === props.inProgressTurnId;
      return (
        <ThreadContextDivider
          label={
            active
              ? props.resolve(msg("Compacting context"))
              : props.resolve(msg("Context compaction"))
          }
          icon="arrow.down.right.and.arrow.up.left"
          iconColor={iconSubtleColor}
          active={active}
        />
      );
    }
    const intentBadge = resolveUserMessageDelivery(
      message.inputIntent,
      message.projectedItem?.item.status,
      entry.userMessageGrouping.steerCount,
      props.resolve,
    );
    const problem = intentBadge?.state === "failed" || intentBadge?.state === "cancelled";
    const deliveryBadge = intentBadge ? (
      <View
        accessible
        accessibilityLabel={intentBadge.label}
        accessibilityHint={intentBadge.detail}
        className="shrink flex-row items-center gap-1"
      >
        <SymbolView name={deliveryIcons[intentBadge.state]} size={12} tintColor={iconSubtleColor} />
        <Text
          className={cn(
            "shrink text-right font-supaterm-medium text-xs text-foreground-secondary",
            problem && "text-danger-foreground",
          )}
        >
          {intentBadge.label}
        </Text>
      </View>
    ) : null;
    const collapsedProblem = problem ? (
      <View className="mt-1 flex-row justify-end pr-0.5">{deliveryBadge}</View>
    ) : null;
    if (isUser && presentation.attribution === "automation") {
      const rowId = `automation:${message.id}`;
      return (
        <ThreadAutomationMessageRow
          environmentId={props.environmentId}
          text={presentation.text}
          context={message.context}
          scheduledTaskId={presentation.scheduledTaskId}
          timestampLabel={props.formatMessageTime(message.createdAt)}
          expanded={props.expandedWorkRows[rowId] ?? false}
          onToggle={() => props.onToggleWorkRow(rowId, entry.id)}
          bubbleColor={userBubbleColor}
          bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
          contentMaxWidth={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
          iconSubtleColor={iconSubtleColor}
          markdownStyles={markdownStyles.user}
          reviewCommentColors={props.reviewCommentColors}
          skills={props.skills}
          linkHandlers={props.markdownLinkHandlers}
          renderImage={props.renderMarkdownImage}
          onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
          note={
            <>
              {collapsedProblem}
              {modelSwitchNote}
            </>
          }
        />
      );
    }
    if (isUser) {
      const enterAnimated = props.motionEnabled && isFreshTimestamp(message.createdAt);
      const bubbleContentMaxWidth = props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2;
      const foldRowId = presentation.attribution === "agent" ? `agent:${message.id}` : null;
      const senderRef =
        message.linkedSender ??
        (message.senderThreadId
          ? scopeThreadRef(props.environmentId, message.senderThreadId)
          : null);
      const foldExpanded = foldRowId !== null && (props.expandedWorkRows[foldRowId] ?? false);
      const bubbleBodyVisible = foldRowId === null || foldExpanded;
      const referenceIds = new Set(
        collectComposerContextReferences(message.text).map((reference) => reference.contextId),
      );
      const inlineAttachmentIds = new Set(
        message.context?.records.flatMap((record) =>
          "attachmentId" in record && referenceIds.has(record.contextId)
            ? [record.attachmentId]
            : [],
        ),
      );
      const standaloneMedia = foldRowId === null && presentation.attribution !== "guest";
      const mediaAttachments = standaloneMedia ? attachments.filter(isMediaAttachment) : [];
      const visibleAttachments = attachments.filter(
        (attachment) =>
          !(standaloneMedia && isMediaAttachment(attachment)) &&
          (isImageAttachment(attachment) || !inlineAttachmentIds.has(attachment.id)),
      );
      const pending = entry.acknowledged ? undefined : entry.pendingMessage;
      const dispatching = pending?.messageId === props.dispatchingMessageId;
      const waiting = dispatching ? undefined : pending;
      const dashed =
        pending !== undefined || isUndeliveredUserMessage(message.projectedItem?.item.status);
      const bubbleColor =
        dashed && themeColorContrastRatio(styles.nativeTextStyle.color, props.screenColor) >= 4.5
          ? props.screenColor
          : userBubbleColor;
      const pendingAttachments = entry.pendingMessage?.attachments ?? [];
      const pendingMedia = standaloneMedia ? pendingAttachments.filter(isMediaAttachment) : [];
      const pendingBubbleAttachments = standaloneMedia
        ? pendingAttachments.filter(
            (attachment) =>
              !isMediaAttachment(attachment) && !inlineAttachmentIds.has(attachment.id),
          )
        : pendingAttachments;
      const fileCards = standaloneMedia
        ? resolveUserMessageFileCards({
            text: presentation.text,
            attachments: attachments.length > 0 ? attachments : pendingAttachments,
            context: message.context,
          })
        : null;
      const hasBubble =
        fileCards === null &&
        (foldRowId !== null ||
          entry.pendingMessage?.voice !== undefined ||
          presentation.text.trim().length > 0 ||
          visibleAttachments.length + pendingBubbleAttachments.length > 0);
      return (
        <Animated.View
          // A prompt sits close to its own response; the answer's margin separates turns.
          className={cn("items-end", entry.userMessageGrouping.groupedWithNext ? "mb-1" : "mb-2")}
          {...(enterAnimated ? { entering: FadeInDown.duration(220) } : {})}
        >
          {presentation.attribution === "supaterm" ? (
            <Text className="mb-1 pr-1 font-supaterm-medium text-2xs text-foreground-muted opacity-60">
              {props.resolve(msg("Sent by Supaterm"))}
            </Text>
          ) : null}
          {presentation.attribution === "guest" ? <GuestMessageName /> : null}
          {mediaAttachments.length + pendingMedia.length > 0 ? (
            <View
              className={
                hasBubble
                  ? "mb-2"
                  : dashed
                    ? "rounded-[20px] border border-dashed border-foreground-muted/40 p-1"
                    : undefined
              }
              style={{ width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
            >
              <UserMessageMedia
                showUploadProgress={pending !== undefined && pending.failure === undefined}
                messageId={message.id}
                attachments={mediaAttachments}
                pendingAttachments={pendingMedia}
                environmentId={props.environmentId}
                maxWidth={props.userBubbleMaxWidth}
                onPressPreview={props.onPressPreview}
                onPlaybackStart={props.onPlaybackStart}
              />
            </View>
          ) : null}
          {fileCards ? (
            <View
              className={cn(
                "items-end",
                dashed && "rounded-[20px] border border-dashed border-foreground-muted/40 p-1",
              )}
              style={{ maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
            >
              {fileCards.map((file) => {
                const pendingFile = pendingAttachments.find(
                  (attachment) => attachment.id === file.id,
                );
                return (
                  <MessageAttachmentFile
                    key={file.id}
                    environmentId={props.environmentId}
                    attachment={
                      pendingFile?.uploadedAttachmentId
                        ? { ...file, id: pendingFile.uploadedAttachmentId }
                        : file
                    }
                    available={
                      pendingFile === undefined || pendingFile.uploadedAttachmentId !== undefined
                    }
                    onPressPreview={props.onPressPreview}
                    onPlaybackStart={props.onPlaybackStart}
                    standaloneFile
                  />
                );
              })}
            </View>
          ) : null}
          {hasBubble ? (
            <View
              className="min-w-0 rounded-[20px]"
              style={{
                backgroundColor: bubbleColor,
                maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth,
                ...(!bubbleBodyVisible
                  ? null
                  : hasReviewCommentContext
                    ? { width: props.reviewCommentBubbleWidth }
                    : hasWideBlock || foldExpanded
                      ? { width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }
                      : null),
              }}
            >
              {dashed ? (
                <View
                  pointerEvents="none"
                  className="absolute inset-0 rounded-[20px] border border-dashed opacity-35"
                  style={{ borderColor: styles.nativeTextStyle.color }}
                />
              ) : null}
              {presentation.attribution === "guest" ? <GuestBubbleTint /> : null}
              {foldRowId !== null ? (
                <AgentMessageFoldHeader
                  environmentId={senderRef?.environmentId ?? props.environmentId}
                  senderThreadId={senderRef?.threadId}
                  {...(message.linkedSender ? { senderTitle: message.linkedSender.title } : {})}
                  summary={composerFileLinksToPlainText(
                    replaceComposerContextReferences(presentation.text, (ref) => ref.label)
                      .split(/\r?\n/)
                      .find((line) => line.trim().length > 0)
                      ?.trim() ?? "",
                  ).trim()}
                  expanded={foldExpanded}
                  onToggle={() => props.onToggleWorkRow(foldRowId, entry.id)}
                  iconSubtleColor={iconSubtleColor}
                />
              ) : null}
              {bubbleBodyVisible ? (
                <View className={cn("gap-2 px-3.5 pb-2.5", foldRowId === null && "pt-2.5")}>
                  {entry.pendingMessage?.voice ? (
                    <PendingVoiceMessageBody
                      messageId={entry.pendingMessage.messageId}
                      voice={entry.pendingMessage.voice}
                    />
                  ) : null}
                  {pendingBubbleAttachments.map((attachment) =>
                    attachment.type === "image" ? (
                      <View key={attachment.id} className="w-[180px]">
                        {attachment.uploadedAttachmentId ? (
                          <MessageAttachmentImage
                            environmentId={props.environmentId}
                            attachmentId={attachment.uploadedAttachmentId}
                            name={attachment.name}
                            mimeType={attachment.mimeType}
                            className="h-[140px] w-[180px] rounded-[14px]"
                            onPressPreview={props.onPressPreview}
                          />
                        ) : (
                          <Pressable
                            accessibilityRole="imagebutton"
                            accessibilityLabel={props.resolve(
                              msg`Open ${{ name: attachment.name }}`,
                            )}
                            onPress={() => {
                              const source = composerImageGallery([attachment])[0];
                              if (source)
                                props.onPressPreview({
                                  ...source,
                                  gallery: composerImageGallery(
                                    entry.pendingMessage?.attachments ?? [],
                                    props.environmentId,
                                  ),
                                });
                            }}
                          >
                            <Image
                              source={{ uri: attachment.previewUri }}
                              style={{ width: 180, height: 140, borderRadius: 14 }}
                            />
                          </Pressable>
                        )}
                        {pending && pending.failure === undefined ? (
                          <PendingMediaUpload
                            environmentId={props.environmentId}
                            attachment={attachment}
                          />
                        ) : null}
                      </View>
                    ) : (
                      <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                    ),
                  )}
                  {/* An empty container still takes a gap, which pads every attachment-free bubble. */}
                  {visibleAttachments.length > 0 ? (
                    <View
                      className={inlineAttachmentIds.size ? "flex-row flex-wrap gap-2" : "gap-2"}
                    >
                      {visibleAttachments.map((attachment) => {
                        return isImageAttachment(attachment) ? (
                          <MessageAttachmentImage
                            key={attachment.id}
                            environmentId={props.environmentId}
                            attachmentId={attachment.id}
                            name={attachment.name}
                            mimeType={attachment.mimeType}
                            className={
                              inlineAttachmentIds.size
                                ? "h-24 w-24 rounded-[14px] bg-user-bubble-foreground/15"
                                : "aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                            }
                            onPressPreview={props.onPressPreview}
                          />
                        ) : isFileAttachment(attachment) ? (
                          <MessageAttachmentFile
                            key={attachment.id}
                            environmentId={props.environmentId}
                            attachment={attachment}
                            onPressPreview={props.onPressPreview}
                            onPlaybackStart={props.onPlaybackStart}
                          />
                        ) : (
                          <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                        );
                      })}
                    </View>
                  ) : null}
                  {presentation.text.trim().length > 0 ? (
                    <MarkdownImageAvailableWidthContext value={bubbleContentMaxWidth}>
                      <CollapsibleUserMessageBody
                        foldKey={
                          // Linked titles can change the line count without updating the message.
                          hasThreadLinks(renderedText)
                            ? null
                            : `${props.environmentId}\0${message.id}\0${message.updatedAt}\0${renderedText.length}\0${message.context?.records.length ?? 0}`
                        }
                        availableWidth={bubbleContentMaxWidth}
                        typographyKey={`${props.workRowSizing.textSizeKey}:${styles.nativeTextStyle.fontFamily ?? ""}:${styles.nativeTextStyle.monoFontFamily}`}
                        collapsible={foldRowId === null}
                        expanded={props.expandedWorkRows[`message:${message.id}`] ?? false}
                        onToggle={() =>
                          props.onToggleUserMessage(`message:${message.id}`, entry.id)
                        }
                        bubbleColor={bubbleColor}
                      >
                        <UserMessageContent
                          text={renderedText}
                          environmentId={props.environmentId}
                          context={message.context}
                          attachments={entry.draftAttachments ?? entry.pendingMessage?.attachments}
                          markdownStyles={styles}
                          reviewCommentColors={props.reviewCommentColors}
                          skills={props.skills}
                          linkHandlers={props.markdownLinkHandlers}
                          renderImage={props.renderMarkdownImage}
                          onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
                          reply={message.projectedItem}
                        />
                      </CollapsibleUserMessageBody>
                    </MarkdownImageAvailableWidthContext>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
          {bubbleBodyVisible ? null : collapsedProblem}
          {modelSwitchNote}
          {bubbleBodyVisible && !(dispatching && pending?.voice) ? (
            <View className="mt-1 flex-row items-center justify-end gap-1 pr-0.5">
              {foldRowId !== null && senderRef ? (
                <OpenSenderThreadButton
                  environmentId={senderRef.environmentId}
                  senderThreadId={senderRef.threadId}
                  linked={message.linkedSender !== undefined}
                />
              ) : null}
              {deliveryBadge}
              {intentBadge ? (
                <Text
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  className="font-supaterm-medium text-xs text-foreground-secondary"
                >
                  ·
                </Text>
              ) : null}
              {pending && pending.failure === undefined ? (
                <PendingMessageNotice
                  message={pending}
                  attachments={pending.attachments.filter((attachment) =>
                    standaloneMedia ? !isMediaAttachment(attachment) : attachment.type !== "image",
                  )}
                  dispatchLabel={
                    !dispatching
                      ? undefined
                      : entry.id === props.pendingActivityMessageId
                        ? props.formatMessageTime(message.createdAt)
                        : props.resolve(
                            entry.id === props.slowMessageId
                              ? deliveryNotice.slow.label
                              : msg("Sending…"),
                          )
                  }
                />
              ) : (
                <Text
                  className={cn(
                    "shrink text-right font-supaterm-medium text-xs tabular-nums text-foreground-secondary",
                    pending?.failure !== undefined && "text-danger-foreground",
                  )}
                >
                  {pending?.failure !== undefined
                    ? props.resolve(
                        pending.unconfirmed ? deliveryNotice.unconfirmed.label : msg("Not sent"),
                      )
                    : props.formatMessageTime(message.createdAt)}
                </Text>
              )}
              {waiting ? (
                <PendingMessageActions message={waiting} iconColor={iconSubtleColor} />
              ) : null}
              {props.onEditPendingMessage && waiting && !waiting.voice && !waiting.unconfirmed ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={props.resolve(msg("Edit pending message"))}
                  className="z-10 -mx-1 -my-[8px] size-[44px] items-center justify-center android:-my-[10px] android:size-[48px] active:opacity-70"
                  onPress={() => props.onEditPendingMessage?.(waiting)}
                >
                  <SymbolView name="pencil" size={14} tintColor={iconSubtleColor} />
                </Pressable>
              ) : null}
              {messagePin?.pinned && hasCopyText ? (
                <SymbolView
                  name="pin.fill"
                  size={11}
                  tintColor={iconSubtleColor}
                  type="monochrome"
                />
              ) : null}
              {messagePin && !hasCopyText ? (
                <MessagePinButton
                  pinned={messagePin.pinned}
                  iconColor={iconSubtleColor}
                  buttonSize={28}
                  iconSize={13}
                  onPress={messagePin.toggle}
                />
              ) : null}
              {hasCopyText ? (
                <UserMessageCopyButton
                  pin={messagePin}
                  text={presentation.text}
                  onBeforeCopy={props.onCancelPendingWorkRowCopy}
                  onCopy={
                    message.context && presentation.attribution !== "guest"
                      ? () =>
                          writeComposerContextClipboard(presentation.text, {
                            version: 1,
                            source: { environmentId: props.environmentId, messageId: message.id },
                            records: message.context!.records,
                          })
                      : undefined
                  }
                  tintColor={iconSubtleColor}
                />
              ) : null}
            </View>
          ) : null}
          {bubbleBodyVisible && pending?.failure !== undefined ? (
            <Text className="max-w-[85%] pr-0.5 text-right text-xs text-danger-foreground">
              {props.resolve(pending.failure)}
            </Text>
          ) : null}
        </Animated.View>
      );
    }

    return (
      <AssistantMessageRow
        message={message}
        row={props}
        showAssistantMeta={showAssistantMeta}
        failedRun={entry.failedRun}
      />
    );
  }

  if (entry.activities[0]?.projectedItem.item.type === "subagent") {
    return (
      <ThreadSubagentGroup
        draftKey={props.annotationDraftKey}
        entry={entry}
        environmentId={props.environmentId}
        onToggle={props.onToggleWorkGroup}
        iconSubtleColor={iconSubtleColor}
      />
    );
  }
  return (
    <ThreadWorkLog
      onGroupResize={props.onWorkGroupResize}
      activities={entry.activities}
      continuesWorkLog={entry.continuesWorkLog}
      detailRef={props.detailRef}
      environmentId={props.environmentId}
      anchorKey={entry.id}
      copiedRowId={props.copiedRowId}
      expandedRows={props.expandedWorkRows}
      rowSizing={props.workRowSizing}
      scrollPositions={props.workGroupScrollPositions}
      expandedRowHeights={props.expandedWorkRowHeights}
      iconSubtleColor={iconSubtleColor}
      edgeFadeColor={props.screenColor}
      themeAppearance={props.themeAppearance}
      onCopyRow={props.onCopyWorkRow}
      onToggleRow={props.onToggleToolRow}
      renderImage={props.renderViewedImage}
      renderReasoning={props.renderReasoning}
      onPressPreview={props.onPressPreview}
    />
  );
}

type UserMessageContentProps = {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly context?: OrchestrationMessageContext;
  readonly attachments?: ReadonlyArray<DraftComposerAttachment>;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
  /** The message's own item: inherited history belongs to the thread it came from. */
  readonly reply?: MarkdownLinkReply | undefined;
};

function FileQuotePreview({ record }: { readonly record: ReviewCommentContextRecord }) {
  const { themeAppearance } = useAppearancePreferences();
  const { lines, code } = fileQuotePreview(record);
  const language = resolveHighlightLanguage({ path: record.filePath });
  const tokens =
    code && language !== "text"
      ? withTokenStarts(highlightCode(code, language, themeAppearance))
      : null;
  return (
    <View className="flex-row gap-3">
      <Text className="text-right font-mono text-xs text-user-bubble-foreground/55">
        {lines.map((line) => line.number).join("\n")}
      </Text>
      <View className="min-w-0 shrink">
        {lines.map((line, index) => (
          <Text
            key={line.number}
            className="font-mono text-xs text-user-bubble-foreground-muted"
            numberOfLines={1}
          >
            {tokens?.[index]?.map(({ token, start }) => (
              <RNText key={start} style={token.color ? { color: token.color } : undefined}>
                {token.content}
              </RNText>
            )) ?? line.text}
          </Text>
        ))}
      </View>
    </View>
  );
}

function UserMessageContent(props: UserMessageContentProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [selected, setSelected] = useState<{ contextId: string; label: string } | null>(null);
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const { selectedThread } = useThreadSelection();
  const liveText = useLiveThreadLinkLabels(props.text, props.environmentId);
  useLinkedThreadLinkNames(props.text, props.environmentId);
  const threadIcons = useThreadChipIcons(props.environmentId, liveText, props.context?.records);
  const handlers = useMessageLinkHandlers(props.text, props.linkHandlers, props.reply);
  const displayLabel = (label: string, contextId: string) => {
    const record = props.context?.records.find((item) => item.contextId === contextId);
    return record?.kind === "review-comment" && "rangeLabel" in record
      ? reviewCommentChipLabel(label, record.rangeLabel, messages)
      : label;
  };
  const body = splitUserMessageFileQuotes(liveText, props.context?.records);
  const { text: content, secrets } = linkPastedSecretReferences(
    replaceComposerContextReferences(body.text, (ref) => {
      const available = props.context?.records.some((record) => record.contextId === ref.contextId);
      const label = available
        ? displayLabel(ref.label, ref.contextId)
        : gt`${{ label: ref.label }} (unavailable)`;
      return `[${label}](supaterm-context://v1/${ref.kind}/${ref.contextId})`;
    }),
  );
  const { text, citations } = inlineQuoteMarkdown(content);
  const onLinkPress = (href: string) => {
    const reference = parseComposerContextHref(href);
    if (reference?.kind === "citation") {
      const citation = citations[Number(reference.contextId)]?.citation;
      if (!citation) return;
      const { environmentId, threadId, messageId } = citation;
      Dialog.alert(
        gt({ context: "verb, quotes selected code into the prompt" })`Quote`,
        citation.text,
        [
          { text: gt`Close`, style: "cancel" },
          {
            text: gt`Go to message`,
            onPress: () => {
              requestThreadMessageJump(scopedThreadKey(environmentId, threadId), messageId);
              if (selectedThread?.id !== threadId || props.environmentId !== environmentId)
                openThreadLink(scopeThreadRef(environmentId, threadId));
            },
          },
        ],
      );
      return;
    }
    if (!reference) return handlers.onLinkPress(href);
    if (reference.kind === "secret") {
      const secret = secrets[Number(reference.contextId)];
      if (secret) Dialog.alert(secret.name, messages(PASTED_SECRET_PRIVACY_NOTE));
      return;
    }
    const record = props.context?.records.find(
      (record) => record.contextId === reference.contextId,
    );
    if (record?.kind === "mention" && "path" in record) {
      handlers.onLinkPress(record.path);
      return;
    }
    if (record?.kind === "thread" && "threadId" in record) {
      openThreadLink(scopeThreadRef(record.environmentId, record.threadId));
      return;
    }
    const document = composerDocumentAttachmentRecord(record);
    if (document) {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
        attachmentId: document.attachmentId,
        name: document.name,
        mimeType: document.mimeType,
        sizeBytes: String(document.sizeBytes),
      });
      return;
    }
    setSelected({
      contextId: reference.contextId,
      label: record ? displayLabel(record.label, record.contextId) : gt`Context unavailable`,
    });
  };
  return (
    <>
      <UserMessageMarkdownContent
        {...props}
        text={text}
        linkHandlers={{
          ...handlers,
          onLinkPress,
          fileContextMenu: (href) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return handlers.fileContextMenu(href);
            // A saved key has nothing to open or copy beyond its name.
            if (reference.kind === "secret") return undefined;
            if (reference.kind === "citation") {
              const citation = citations[Number(reference.contextId)]?.citation;
              if (!citation) return undefined;
              return {
                title: assistantCitationExcerpt(citation),
                actions: [
                  { id: "open-context", title: gt`Open context` },
                  { id: "copy-context", title: gt`Copy context` },
                ],
              };
            }
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            return {
              title: record?.label ?? gt`Context unavailable`,
              actions: [
                { id: "open-context", title: gt`Open context` },
                { id: "copy-context", title: gt`Copy context`, disabled: !record },
              ],
            };
          },
          onFileContextMenuAction: (href, actionId) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return handlers.onFileContextMenuAction(href, actionId);
            if (actionId === "open-context") return onLinkPress(href);
            if (reference.kind === "citation" && actionId === "copy-context") {
              const citation = citations[Number(reference.contextId)]?.citation;
              if (citation) {
                props.onCancelPendingWorkRowCopy();
                copyTextWithHaptic(serializeAssistantCitation(citation));
              }
              return;
            }
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            if (actionId === "copy-context" && record) {
              props.onCancelPendingWorkRowCopy();
              void writeComposerContextClipboard(
                formatComposerContextReference({
                  ...reference,
                  label: record.label,
                }),
                {
                  version: 1,
                  source: { environmentId: props.environmentId },
                  records: [record],
                },
              )
                .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
                .catch(() => {
                  Dialog.alert(gt`Could not copy context`, gt`Try copying this context again.`);
                });
            }
          },
          linkCustomization: (href) =>
            withChipIcon(
              enrichedContextLinkCustomization(
                href,
                props.context?.records ?? [],
                messages,
                locale,
              ) ?? props.linkHandlers.linkCustomization?.(href),
              threadIcons.get(href),
            ),
        }}
      />
      {body.quotes.map(({ record, start }, index) => {
        const label = displayLabel(record.label, record.contextId);
        return (
          <Pressable
            key={start}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => setSelected({ contextId: record.contextId, label })}
            className={cn(
              "min-w-0 rounded-lg bg-user-bubble-foreground/10 px-2.5 py-1.5",
              (text || index > 0) && "mt-2.5",
            )}
          >
            <Text
              className="text-xs font-supaterm-medium text-user-bubble-foreground"
              numberOfLines={1}
            >
              {label}
            </Text>
            <FileQuotePreview record={record} />
          </Pressable>
        );
      })}
      {selected ? (
        <ComposerContextSheet
          label={selected.label}
          environmentId={props.environmentId}
          records={props.context?.records}
          attachments={props.attachments}
          record={props.context?.records.find((record) => record.contextId === selected.contextId)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function UserMessageMarkdownContent(props: UserMessageContentProps) {
  const messages = useMessages();
  const text = props.text;
  const segments = parseReviewCommentMessageSegments(text, messages);
  const hasReviewComment = segments.some((segment) => segment.kind === "review-comment");
  const contextClipboardFragment = props.context
    ? (encodeComposerContextFragment({
        version: 1,
        source: { environmentId: props.environmentId },
        records: props.context.records,
      }) ?? undefined)
    : undefined;
  if (!text) return null;
  if (!hasReviewComment) {
    return (
      <SelectableMarkdownText
        markdown={text}
        userMessage
        contextClipboardFragment={contextClipboardFragment}
        skills={props.skills}
        textStyle={props.markdownStyles.nativeTextStyle}
        preserveSoftBreaks
        {...props.linkHandlers}
        renderImage={props.renderImage}
      />
    );
  }

  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }

        const text = segment.text.trim();
        if (text.length === 0) {
          return null;
        }

        return (
          <SelectableMarkdownText
            key={segment.id}
            markdown={text}
            userMessage
            contextClipboardFragment={contextClipboardFragment}
            skills={props.skills}
            textStyle={props.markdownStyles.nativeTextStyle}
            preserveSoftBreaks
            {...props.linkHandlers}
            renderImage={props.renderImage}
          />
        );
      })}
    </View>
  );
}

function ThreadFeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-supaterm-bold text-lg text-foreground">
          {props.title}
        </Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

// A hook's return value is frozen to the compiler, so ThreadFeed's later
// hooks can't drag this derivation into an uncached scope.
function useThreadFeedPresentation(
  props: ThreadFeedProps,
  expandedTurnIds: ReadonlySet<RunId>,
  expandedWorkGroups: Record<string, boolean>,
  revealedMessageId: MessageId | null,
) {
  const [feedCache] = useState(createThreadFeedCache);
  const messages = useMessages();
  const locale = useLocale();
  const presentation = appendPendingThreadMessages(
    deriveThreadFeedPresentation(
      props.feed,
      props.latestRun,
      expandedTurnIds,
      new Set(
        Object.entries(expandedWorkGroups)
          .filter(([, expanded]) => expanded)
          .map(([groupId]) => groupId),
      ),
      props.activeWorkStartedAt,
      props.runlessWorkActive ?? false,
      feedCache,
      {
        hasSubagents: props.onOpenAgents !== undefined,
        environmentId: props.environmentId,
        childThreadInputs: props.childThreadInputs,
        toolCallVisibility: props.toolCallVisibility ?? "showAll",
        foldBackgroundUpdates: props.foldBackgroundUpdates ?? false,
        revealedMessageId,
        windowsHost: props.windowsHost ?? false,
        cutOffRun: props.cutOffRun,
      },
      messages,
      locale,
    ),
    props.feed,
    props.queuedMessages,
  );
  const failedRunIds = failedFeedRunIds(props.feed, props.latestRun, feedCache);
  return { presentation, failedRunIds };
}

const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;

// A thread switch remounts the feed. Starting from the last split pane's size lays rows out once,
// instead of at width 0 and again when the new feed's own layout reports the same width.
let lastSplitViewport: { windowWidth: number; width: number; height: number } | null = null;

function PerfContentMark({
  probe,
  thread,
}: {
  readonly probe: PerfProbe;
  readonly thread: string;
}) {
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- mark the visible commit for the external metrics probe
  useLayoutEffect(() => probe.contentShown(thread), [probe, thread]);
  return null;
}

export const ThreadFeed = memo(function ThreadFeed(props: ThreadFeedProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();
  const formatMessageTime = useMessageTimeFormatter();
  const { listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange } = props;
  const workflowOpening = useWorkflowOpening(props.environmentId, props.threadId);
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  const openPullRequest = useOpenPullRequest();
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(props.environmentId);
  // Without the tunnel, loopback links fall through to the system browser like any other link.
  const deviceLoopbackUrl = (href: string) =>
    previewTunnelOff ? null : loopbackUrlForDevice(href);
  // Recycling a row disposes its native audio player, so a started clip's row stays rendered.
  const [retainedMediaRowId, setRetainedMediaRowId] = useState<string | null>(null);
  const focused = useIsFocused();
  if (!focused && retainedMediaRowId !== null) setRetainedMediaRowId(null);
  const { themeAppearance } = useAppearancePreferences();
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workRowCopyRef = useRef<WorkRowCopyCoordinator | null>(null);
  const headerMaterialVisibleRef = useRef(false);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { appearance } = useAppearancePreferences();
  const workRowSizing = deriveThreadWorkLogSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const splitLayout = (props.layoutVariant ?? "compact") !== "compact";
  const [initialSplitViewport] = useState(() =>
    splitLayout && lastSplitViewport?.windowWidth === windowWidth ? lastSplitViewport : null,
  );
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    splitLayout ? (initialSplitViewport?.width ?? 0) : windowWidth,
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(() => initialSplitViewport?.height ?? 0);
  const [disclosureToggleSettling, setDisclosureToggleSettling] = useState(false);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  const disclosureAnchorKeyRef = useRef<string | null>(null);
  const reflowAnchorRef = useRef<
    (ThreadFeedReflowAnchor & { readonly rowTopOffset: number; targetOffset?: number }) | null
  >(null);
  const reflowFrameRef = useRef<number | null>(null);
  const [interactionState, setInteractionState] = useState<{
    readonly copiedRowId: string | null;
    readonly expandedWorkGroups: Record<string, boolean>;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly runFolds: RunFolds;
    readonly revealedMessageId: MessageId | null;
  }>({
    copiedRowId: null,
    expandedWorkGroups: {},
    expandedWorkRows: {},
    runFolds: INITIAL_RUN_FOLDS,
    revealedMessageId: null,
  });
  const { copiedRowId, expandedWorkGroups, expandedWorkRows, runFolds, revealedMessageId } =
    interactionState;
  const expandedTurnIds = runFolds.expandedRunIds;
  const markdownLinkRequest = useRef<AbortController | null>(null);
  const onInlinePlaybackStart = () => {
    markdownLinkRequest.current?.abort();
  };
  const cancelPendingWorkRowCopy = () => {
    notifyClipboardWriteStart();
  };
  useFocusEffect(
    useCallback(
      () => () => {
        markdownLinkRequest.current?.abort();
        workRowCopyRef.current?.cancel();
      },
      [],
    ),
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to app clipboard writes so a slow work-row detail fetch never overwrites a newer copy
  useEffect(() => subscribeClipboardWriteStart(() => workRowCopyRef.current?.cancel()), []);
  // A preview belongs to the thread and presentation it was opened from: a change closes it and
  // aborts a pending lookup.
  const markdownLinkScope = JSON.stringify([
    props.environmentId,
    props.threadId,
    props.contentPresentation.kind,
  ]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- A scope change (thread or presentation) aborts pending link lookups and copy detail fetches opened from the old scope.
  useLayoutEffect(
    () => () => {
      markdownLinkRequest.current?.abort();
      workRowCopyRef.current?.cancel();
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- re-run cleanup whenever scope changes
    [markdownLinkScope],
  );
  const [preview, setPreview] = useState<{
    readonly scope: string;
    readonly file: FilePreviewSource | null;
    readonly video: VideoPreviewSource | null;
  } | null>(null);
  if (preview !== null && preview.scope !== markdownLinkScope) setPreview(null);
  const expandedFile = preview?.scope === markdownLinkScope ? preview.file : null;
  const expandedVideo = preview?.scope === markdownLinkScope ? preview.video : null;
  const openPreview = (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === scope ? current : null;
      return {
        scope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const closeFilePreview = () =>
    setPreview((current) => (current === null ? null : { ...current, file: null }));
  const closeVideoPreview = () =>
    setPreview((current) => (current === null ? null : { ...current, video: null }));
  const [toast, setToast] = useState<{ message: string; until: number } | null>(null);
  const toastExpired = useDeadlinePassed(toast?.until ?? null);
  const showToast = useStableCallback((message: string) =>
    setToast({ message, until: Date.now() + 2_000 }),
  );
  const copyThought = async (text: string) => {
    if (await tryCopyTextWithHaptic(text)) showToast(gt`Copied`);
    else Dialog.alert(gt`Could not copy`, gt`Try again.`);
  };
  const fileShareSourceIdentifier = useId();
  const shareFileChip = useFileChipShare(
    props.environmentId,
    props.threadId,
    fileShareSourceIdentifier,
    () => showToast(gt`Saved to Photos`),
  );
  const horizontalPadding = splitLayout ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const userBubbleMaxWidth = contentWidth * 0.85;
  const markdownContentWidth = Math.max(0, contentWidth - ASSISTANT_ROW_HORIZONTAL_PADDING * 2);
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.85), contentWidth);
  const barInset = useBarInset();
  const columnTopInset = useContentTopInset();
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  // Without the native contentInset, a list-header spacer clears the bar the column lays content under.
  const topContentInset = usesNativeAutomaticInsets ? 0 : columnTopInset;
  const anchorTopInset = usesNativeAutomaticInsets ? barInset : topContentInset;

  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } =
    useAndroidControlSizing();
  const replyActionSize =
    Platform.OS === "android"
      ? { button: androidButtonSize, icon: androidIconSize }
      : { button: 28, icon: 13 };
  const screenColor = theme["--color-screen"];
  const userBubbleColor = theme["--color-user-bubble"];
  const openSkillInstructions = (path: string) => {
    void Haptics.selectionAsync();
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(path),
    });
  };
  const parseMessageThreadLink = (href: string) => {
    const connection = appAtomRegistry.get(
      environmentSession.preparedConnectionValueAtom(props.environmentId),
    );
    return parseThreadLinkHref(
      href,
      threadChipOrigins(
        href,
        Option.isSome(connection) ? [connection.value.httpBaseUrl] : [],
        (id) =>
          Option.isSome(appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(id))),
      ),
    );
  };
  const resolveLinkedThread = (href: string) => {
    const link = parseMessageThreadLink(href);
    if (!link) return null;
    const resolved = resolveThreadLink(
      (atom) => appAtomRegistry.get(atom),
      link,
      props.environmentId,
    );
    if (resolved !== null || link.environmentId !== null) return resolved;
    // A v1 link names no environment, so it falls back to this message's.
    return scopeThreadRef(props.environmentId, link.threadId);
  };
  const readHomeDirectory = () =>
    appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory;
  // A message's diff is its own thread's: inherited history (a side chat's parent) has its source.
  const ownerThreadRef = (detailRef: ScopedThreadRef, reply: MarkdownLinkReply | undefined) =>
    reply ? scopeThreadRef(props.environmentId, reply.sourceThreadId) : detailRef;
  const diffThreadRef = (reply: MarkdownLinkReply | undefined) =>
    props.detailRef && ownerThreadRef(props.detailRef, reply);
  // The review screen reads the thread's own folder, so a link outside it offers no diff.
  const latestTurnChangingFile = (
    target: FileChipTarget,
    ref: ScopedThreadRef | null,
    checkpoints?: ReadonlyArray<ThreadCheckpointSummary>,
  ) =>
    ref && target.relativePath
      ? findLatestTurnChangingFile(
          checkpoints ?? appAtomRegistry.get(environmentThreadDetails.checkpointSummariesAtom(ref)),
          target.relativePath,
        )
      : null;
  // Prefer the thread workspace before looking across projects or in agent directories.
  const findFileLinkTarget = async (
    linkPath: string,
    path: string,
    signal: AbortSignal,
    reply: MarkdownLinkReply | undefined,
  ): Promise<string> => {
    const relativePath = resolveWorkspaceRelativeFilePath(props.workspaceRoot, path);
    // A `./` path names its file exactly: never searched for, but an agent's folder can have it.
    const exactPath = linkPath.replace(/^(?:\.[\\/]+)+/, "");
    if (
      !props.workspaceRoot ||
      !relativePath ||
      /[\\/]$/.test(linkPath) ||
      workspaceLinkLookupQuery(exactPath, props.workspaceRoot) === null ||
      !readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
    ) {
      return relativePath ?? path;
    }
    const workspaceRoot = props.workspaceRoot;
    const basenameLookup = needsWorkspaceBasenameLookup(relativePath);
    const originalPath = resolveWorkspaceFilePath(workspaceRoot, relativePath);
    const queryOptions = { signal, reportFailure: false, reportDefect: false };
    const searchFiles = (root: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.searchEntries({
          environmentId: props.environmentId,
          input: {
            cwd: root,
            query: workspaceLinkLookupQuery(relativePath, root) ?? relativePath,
            kind: "file",
            limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          },
        }),
        queryOptions,
      ).then((result) => ({
        root,
        entries: result._tag === "Success" ? result.value.entries : [],
      }));
    const searchRoot =
      exactPath === linkPath ? searchFiles : async (root: string) => ({ root, entries: [] });
    const metadataOf = (target: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.fileMetadata({
          environmentId: props.environmentId,
          input: { path: target },
        }),
        queryOptions,
      );
    const lookup = async () => {
      const own = await searchRoot(workspaceRoot);
      let match = pickWorkspaceLinkMatch(relativePath, workspaceRoot, own.entries);
      const otherProject = match === null;
      let projectSearches: ReadonlyArray<typeof own> = [];
      if (otherProject) {
        const threadProjectId = appAtomRegistry.get(
          environmentThreadShells.threadShellAtom(
            scopeThreadRef(props.environmentId, props.threadId),
          ),
        )?.projectId;
        const otherRoots = appAtomRegistry
          .get(environmentProjects.projectsAtom)
          .flatMap((project) =>
            project.environmentId === props.environmentId &&
            project.id !== threadProjectId &&
            project.workspaceRoot !== workspaceRoot
              ? [project.workspaceRoot]
              : [],
          );
        if (otherRoots.length > 0) {
          projectSearches = await Promise.all(otherRoots.map(searchRoot));
          match = pickProjectLinkMatch(relativePath, [own, ...projectSearches]);
        }
      }
      const caseInsensitiveMatch = () =>
        pickCaseInsensitiveLinkMatch(relativePath, own, projectSearches);
      if (match === null && reply !== undefined && !signal.aborted) {
        // An unresolved project lookup falls back to the agent's working directories.
        const original = await metadataOf(originalPath);
        if (original._tag !== "Success" || original.value !== null) return relativePath;
        const items =
          appAtomRegistry.get(
            environmentThreadDetails.quietThreadAtom(
              scopeThreadRef(props.environmentId, props.threadId),
            ),
          )?.projection.visibleTurnItems ?? [];
        const visited = agentWorkingDirectories(items, reply, workspaceRoot).filter(
          (root) => root !== workspaceRoot,
        );
        const delegates = async () =>
          agentDelegateWorktrees(
            items,
            reply,
            [workspaceRoot, ...visited],
            await threadFamilies.readWithFamily(
              appAtomRegistry,
              props.environmentId,
              reply.sourceThreadId,
              () =>
                appAtomRegistry.get(
                  environmentThreadShells.environmentThreadsAtom(props.environmentId),
                ),
              5_000,
              signal,
            ),
          );
        const literalFile = async (roots: ReadonlyArray<string>) => {
          const paths = roots.map((root) => resolveWorkspaceFilePath(root, relativePath));
          const found = await Promise.all(paths.map(metadataOf));
          if (signal.aborted) return null;
          const index = found.findIndex(
            (result) => result._tag === "Success" && result.value?.kind === "file",
          );
          return paths[index] ?? null;
        };
        return (
          (await findAgentReplyFile(
            relativePath,
            [() => visited, delegates],
            literalFile,
            searchRoot,
          )) ??
          caseInsensitiveMatch() ??
          // A folder Git only ran in never replaces a file the workspace has under another case.
          (await findAgentReplyFile(
            relativePath,
            [() => agentGitDirectories(items, reply, workspaceRoot, [workspaceRoot, ...visited])],
            literalFile,
            searchRoot,
          )) ??
          relativePath
        );
      }
      if (match === null) match = caseInsensitiveMatch();
      if (!match || match === relativePath || signal.aborted) return relativePath;
      const metadata = await metadataOf(originalPath);
      // Another project's file never replaces a thread-local file the search missed.
      return metadata._tag === "Success" &&
        (basenameLookup && !otherProject
          ? metadata.value?.kind !== "directory"
          : metadata.value === null)
        ? match
        : relativePath;
    };
    return lookup().catch(() => relativePath);
  };
  const openMarkdownLink = (
    href: string,
    imageEmbed = false,
    reply?: MarkdownLinkReply,
    withGallery?: WithGallery,
  ) => {
    markdownLinkRequest.current?.abort();
    const request = new AbortController();
    markdownLinkRequest.current = request;
    const skill = enrichedSkillReference(href, props.skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (instructionsPath) openSkillInstructions(instructionsPath);
      return;
    }
    // Safari would open the phone's own localhost, so these open on the device by default.
    const deviceUrl = deviceLoopbackUrl(href);
    if (deviceUrl) {
      openLocalPreview(
        { environmentId: String(props.environmentId), threadId: String(props.threadId) },
        deviceUrl,
      );
      return;
    }
    if (parseMessageThreadLink(href)) {
      const target = resolveLinkedThread(href);
      if (target) openThreadLink(target);
      return;
    }
    const workflowRun = parseWorkflowRunHref(href);
    if (workflowRun) {
      navigation.navigate("WorkflowRun", workflowRun);
      return;
    }
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed,
    });
    if (media && media.kind !== "file") {
      void Haptics.selectionAsync();
      const scope = markdownLinkScope;
      const openMediaPreview = (preview = media) => {
        if (request.signal.aborted) return;
        if (preview.kind === "video") return openPreview(scope, { video: preview.source });
        const original = preview !== media && media.kind === "image" ? media.source : undefined;
        const file =
          withGallery && preview.kind === "image"
            ? withGallery(preview.source, original)
            : preview.source;
        openPreview(scope, { file });
      };
      const resource = "resource" in media.source ? media.source.resource : null;
      const mediaPath = resource && "path" in resource ? resource.path : null;
      if (
        typeof mediaPath === "string" &&
        readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
      ) {
        void executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.fileMetadata({
            environmentId: props.environmentId,
            input: { path: mediaPath },
          }),
          { signal: request.signal, reportFailure: false, reportDefect: false },
        )
          .then(async (result) => {
            if (request.signal.aborted) return;
            if (result._tag === "Success" && result.value?.kind === "directory") {
              navigation.navigate("ThreadFile", {
                environmentId: String(props.environmentId),
                threadId: String(props.threadId),
                path: fileRoutePathSegments(mediaPath),
              });
              return;
            }
            if (result._tag === "Success" && result.value === null) {
              const presentation = resolveMarkdownLinkPresentation(href);
              if (presentation.kind === "file") {
                const target = await findFileLinkTarget(
                  presentation.path,
                  mediaPath,
                  request.signal,
                  reply,
                );
                if (request.signal.aborted) return;
                const fullPath =
                  props.workspaceRoot && !isAbsolutePath(target)
                    ? resolveWorkspaceFilePath(props.workspaceRoot, target)
                    : target;
                if (fullPath !== mediaPath) {
                  openMediaPreview(
                    retargetMarkdownMediaPreview(media, fullPath, props.workspaceRoot),
                  );
                  return;
                }
              }
            }
            openMediaPreview();
          })
          .catch(() => openMediaPreview());
      } else openMediaPreview();
      return;
    }

    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(props.workspaceRoot, presentation.path, readHomeDirectory());
      if (path === null) return;
      void findFileLinkTarget(presentation.path, path, request.signal, reply).then((target) => {
        if (request.signal.aborted) return;
        void Haptics.selectionAsync();
        navigation.navigate("ThreadFile", {
          environmentId: String(props.environmentId),
          threadId: String(props.threadId),
          path: fileRoutePathSegments(projectPanelPath(target)),
          ...(presentation.line ? { line: String(presentation.line) } : {}),
        });
      });
      return;
    }

    if (presentation.href) {
      if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
        openPreview(markdownLinkScope, {
          file: { kind: "pdf", uri: presentation.href, name: "Document.pdf", webLink: true },
        });
        return;
      }
      void openPullRequest(presentation.href);
    }
  };
  const onMarkdownLinkPress = useStableCallback(openMarkdownLink);
  const windowsDrivePaths = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.environment.capabilities.windowsDrivePaths,
  );
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: props.workspaceRoot ?? null,
  });
  const { detailRef } = props;
  const linkedEnvironments = useLinkedEnvironments(
    props.annotationDraftKey ? props.environmentId : null,
  );
  const addReferenceActions = props.annotationDraftKey
    ? [{ id: "add-to-message", title: gt`Add to message` }]
    : [];
  const markdownLinkHandlers: MarkdownLinkHandlers = {
    environmentId: props.environmentId,
    fileEmbedLabel: (href, standalone) =>
      markdownFileEmbedLabel(
        href,
        {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
        },
        standalone,
      ),
    onLinkPress: (href, reply, withGallery) => onMarkdownLinkPress(href, false, reply, withGallery),
    linkCustomization: enrichedThreadLinkCustomization,
    repositoryIdentity: props.repositoryIdentity ?? null,
    onImagePress: (href, withGallery) => onMarkdownLinkPress(href, true, undefined, withGallery),
    resolveImageSource,
    windowsDrivePaths,
    ...(detailRef
      ? {
          checkpointSummariesAtom: (reply) =>
            environmentThreadDetails.checkpointSummariesAtom(ownerThreadRef(detailRef, reply)),
        }
      : {}),
    fileContextMenu: (href, checkpoints, reply) => {
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        return {
          title: formatProviderSkillDisplayName(skill),
          actions: [
            {
              id: "open-skill",
              title: gt`View instructions`,
              disabled: !enrichedSkillInstructionsPath(skill),
            },
            { id: "copy-skill", title: gt`Copy skill` },
          ],
        };
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        return {
          title:
            appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ??
            gt`Thread`,
          actions: [
            { id: "open-thread", title: gt`Open thread` },
            ...(thread.environmentId === props.environmentId ||
            linkedEnvironments.has(thread.environmentId)
              ? addReferenceActions
              : []),
            { id: "copy-thread-link", title: gt`Copy link` },
          ],
        };
      }
      // The environment's localhost, which this device can only reach through the tunnel.
      if (deviceLoopbackUrl(href)) {
        return {
          title: href,
          actions: [
            { id: "open-on-device", title: gt`Open on this device` },
            ...addReferenceActions,
            { id: "copy-link", title: gt`Copy link` },
          ],
        };
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot, readHomeDirectory());
      if (target) {
        const menu = fileChipMenu(
          target,
          messages,
          mediaLibraryKind,
          latestTurnChangingFile(target, diffThreadRef(reply), checkpoints) !== null,
        );
        return { ...menu, actions: [...addReferenceActions, ...menu.actions] };
      }
      if (!props.annotationDraftKey || !/^https?:\/\//iu.test(href)) return undefined;
      return {
        title: href,
        actions: [
          { id: "enriched-open-link", title: gt`Open link` },
          ...addReferenceActions,
          { id: "enriched-copy-link", title: gt`Copy link` },
          { id: "enriched-share-link", title: gt`Share link` },
        ],
      };
    },
    onFileContextMenuAction: (href, actionId, reply, withGallery) => {
      if (actionId === "add-to-message" && props.annotationDraftKey) {
        const thread = resolveLinkedThread(href);
        const presentation = resolveMarkdownLinkPresentation(href);
        addMessageReference(
          props.annotationDraftKey,
          thread
            ? {
                type: "thread",
                ref: thread,
                title:
                  appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ??
                  gt`Thread`,
              }
            : presentation.kind === "file"
              ? { type: "file", path: formatFilePathPosition(presentation) }
              : { type: "link", url: href, title: "" },
        );
        return;
      }
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (actionId === "open-skill" && instructionsPath) openSkillInstructions(instructionsPath);
        else if (actionId === "copy-skill") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(`$${skill.name}`);
        }
        return;
      }
      if (resolveLinkedThread(href)) {
        if (actionId === "open-thread") onMarkdownLinkPress(href);
        else if (actionId === "copy-thread-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(href);
        }
        return;
      }
      const deviceUrl = deviceLoopbackUrl(href);
      if (deviceUrl) {
        if (actionId === "open-on-device") {
          markdownLinkRequest.current?.abort();
          openLocalPreview(
            { environmentId: String(props.environmentId), threadId: String(props.threadId) },
            deviceUrl,
          );
        } else if (actionId === "copy-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(href);
        }
        return;
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot, readHomeDirectory());
      if (!target) return;
      switch (actionId) {
        case "copy-full-path":
        case "copy-relative-path": {
          const presentation = resolveMarkdownLinkPresentation(href);
          const path =
            presentation.kind === "file"
              ? resolveFileLinkPath(props.workspaceRoot, presentation.path, readHomeDirectory())
              : null;
          if (presentation.kind !== "file" || path === null) return;
          cancelPendingWorkRowCopy();
          markdownLinkRequest.current?.abort();
          const request = new AbortController();
          markdownLinkRequest.current = request;
          void findFileLinkTarget(presentation.path, path, request.signal, reply).then((found) => {
            if (request.signal.aborted) return;
            const fullPath =
              props.workspaceRoot && !isAbsolutePath(found)
                ? resolveWorkspaceFilePath(props.workspaceRoot, found)
                : found;
            const clipboardPath = fileChipClipboardPath(
              {
                ...target,
                ...(target.fullPath ? { fullPath } : {}),
                ...(target.relativePath
                  ? {
                      relativePath:
                        resolveWorkspaceRelativeFilePath(props.workspaceRoot, fullPath) ?? fullPath,
                    }
                  : {}),
              },
              actionId,
            );
            if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
          });
          return;
        }
        case "open-in-diff": {
          const ref = diffThreadRef(reply);
          const found = latestTurnChangingFile(target, ref);
          if (!found || !ref) return;
          markdownLinkRequest.current?.abort();
          void Haptics.selectionAsync();
          setReviewSelectedSectionIdForThread(ref, getReviewSectionIdForCheckpoint(found.summary));
          navigation.navigate("ThreadReview", {
            ...ref,
            turnCount: found.summary.checkpointTurnCount,
            path: found.path,
          });
          return;
        }
        case "open-file":
          onMarkdownLinkPress(href, false, reply, withGallery);
          return;
        case "save-to-library":
          shareFileChip(target, "save-to-library");
          return;
        case "save":
          shareFileChip(target);
          return;
      }
    },
  };
  // The image renderer is shared by every row; a size key names one host file, so merge them.
  const storedMediaSizes = useMemo(() => {
    const sizes: Record<string, { readonly width: number; readonly height: number }> = {};
    for (const entry of props.feed) {
      if (entry.type === "message" && entry.message.mediaSizes) {
        Object.assign(sizes, entry.message.mediaSizes);
      }
    }
    return sizes;
  }, [props.feed]);
  const renderMarkdownImage: MarkdownImageRenderer = (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => onMarkdownLinkPress(image.href, true)}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        media?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt`Open file`);
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt`Open ${{ name }}`}
          onPress={() => onMarkdownLinkPress(image.href, true)}
          style={{
            color: markdownStyles.assistant.nativeTextStyle.linkColor,
            fontSize: markdownStyles.assistant.nativeTextStyle.fontSize,
            lineHeight: markdownStyles.assistant.nativeTextStyle.lineHeight,
          }}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, props.workspaceRoot ?? null);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) || INLINE_SVG_DATA_URL.test(imageSource.uri)
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={onPressPreview}
        />
      );
    }
    if (
      media?.kind !== "image" ||
      !("resource" in media.source) ||
      media.source.resource._tag !== "media-file"
    ) {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={media.source.environmentId}
        resource={media.source.resource}
        alt={image.alt}
        storedSize={storedMediaSizes[markdownImageSizeKey(image.href)]}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={onPressPreview}
      />
    );
  };
  const renderViewedImage: ViewedImageRenderer = (
    path,
    storedSize,
    availableWidth = contentWidth,
  ) => {
    const viewedImage = resolveViewedImageAsset(path, {
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
    });
    const media = viewedImage
      ? resolveMarkdownMediaPreview(viewedImageMarkdownSource(path), {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
          imageEmbed: true,
        })
      : null;
    const actionsSource = media?.source.actionsSource;
    return viewedImage ? (
      <MarkdownImageAvailableWidthContext value={availableWidth}>
        <ThreadMarkdownImage
          environmentId={props.environmentId}
          resource={viewedImage.resource}
          alt={viewedImage.alt}
          storedSize={storedSize}
          srcFragment={viewedImage.srcFragment}
          actionsSource={
            actionsSource && "resource" in actionsSource
              ? { ...actionsSource, resource: viewedImage.resource }
              : undefined
          }
          onPressPreview={onPressPreview}
        />
      </MarkdownImageAvailableWidthContext>
    ) : null;
  };
  const markdownStyles = useMarkdownStyles();
  const renderReasoning: RenderReasoning = (text, options) => (
    <AssistantMarkdownContent
      markdown={text}
      environmentId={props.environmentId}
      onCopyThought={options?.copyThought ? () => void copyThought(text) : undefined}
      {...(options?.sourceId
        ? { messageId: options.sourceId, onAnnotate: props.onAnnotateAssistantText }
        : {})}
      markdownStyles={markdownStyles.assistant}
      linkHandlers={markdownLinkHandlers}
      renderImage={renderMarkdownImage}
      skills={props.skills}
    />
  );
  const reviewCommentColors = useReviewCommentColors();
  const inProgressTurnId = threadFeedRunIsInProgress(props.latestRun)
    ? props.latestRun.runId
    : null;
  const runlessWorkActive = props.runlessWorkActive ?? false;
  // One sheet for the setup's chip and summary row, so it stays open as setup moves between them.
  const [setupDetailsThreadId, setSetupDetailsThreadId] = useState<string | null>(null);
  const setupDetailsOpen = setupDetailsThreadId === props.threadId && !!props.worktreeSetup;
  const openSetupDetails = () => setSetupDetailsThreadId(props.threadId);
  const worktreeSetup = useExitingWorktreeSetup(props.worktreeSetup ?? null);
  // LegendList caches rows across renderItem changes. Keep their shared inputs current,
  // including turn completion when the last message arrives before the turn settles.
  const listAppearanceData = {
    // Rows hold translated text, so a language switch has to invalidate them.
    locale,
    syncing: props.syncing,
    formatMessageTime,
    worktreeSetup,
    preparingWorktree: props.preparingWorktree,
    dispatchingMessageId: props.dispatchingMessageId,
    canEditPending: props.onEditPendingMessage !== null,
    inProgressTurnId,
    runlessWorkActive,
    copiedRowId,
    expandedWorkGroups,
    expandedWorkRows,
    workRowSizing,
    screenColor,
    previewTunnelOff,
    windowsDrivePaths,
    resolveImageSource,
    workspaceRoot: props.workspaceRoot,
    threadTitle: props.threadTitle,
    iconSubtleColor,
    markdownStyles,
    reviewCommentColors,
    themeAppearance,
    userBubbleColor,
    viewportWidth,
    contentWidth,
    skills: props.skills,
    workflowOpening,
    pins: props.pins,
    annotationDraftKey: props.annotationDraftKey,
    canAnnotate: props.onAnnotateAssistantText !== undefined,
    repositoryIdentity: props.repositoryIdentity ?? null,
  };
  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) {
      return;
    }
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const keyboardDismissDragOriginRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const handleScrollBeginDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    isDraggingRef.current = true;
    reflowAnchorRef.current = null;
    keyboardDismissDragOriginRef.current =
      Platform.OS === "ios" && KeyboardController.isVisible()
        ? event.nativeEvent.contentOffset.y
        : null;
    // Android's on-drag only blurs RN TextInputs, not the native composer editor.
    if (Platform.OS === "android" && KeyboardController.isVisible()) {
      void KeyboardController.dismiss();
    }
  };

  const feedThreadKey = scopedThreadKey(props.environmentId, props.threadId);
  const [workGroupScrollPositions] = useState(
    () => new Map<string, ThreadWorkGroupScrollPosition>(),
  );
  const [expandedWorkRowHeights] = useState(() => new Map<string, number>());

  const { presentation: presentedFeed, failedRunIds } = useThreadFeedPresentation(
    props,
    expandedTurnIds,
    expandedWorkGroups,
    revealedMessageId,
  );
  const handedOffSetup =
    props.worktreeSetup && worktreeSetupHandedOff(props.worktreeSetup)
      ? props.worktreeSetup.snapshot
      : null;
  const setupAnchorIndex =
    worktreeSetup || props.preparingWorktree
      ? resolveWorktreeSetupAnchorIndex(presentedFeed, worktreeSetup?.card.snapshot ?? null)
      : -1;
  // As on web, setup still running after the agent took the turn rides on the live Working row.
  const setupFoldRowId =
    handedOffSetup?.phase === "running"
      ? (presentedFeed.find(
          (entry, index) =>
            index > setupAnchorIndex &&
            entry.type === "run-fold" &&
            entry.workingSince !== undefined,
        )?.id ?? null)
      : null;
  const worktreeSetupCard = worktreeSetup ? (
    <WorktreeSetupCard
      key={`${props.threadId}:${worktreeSetup.generation}`}
      {...worktreeSetup.card}
      environmentId={props.environmentId}
      exiting={worktreeSetup.exiting}
      chipCarried={setupFoldRowId !== null}
      onOpenDetails={openSetupDetails}
    />
  ) : null;
  const setupAnchorContent =
    worktreeSetupCard ?? (props.preparingWorktree ? <WorktreePreparingHeader /> : null);
  const [appendPendingTurn] = useState(createPendingTurnAppender);
  const slowMessageId = useDelayedStatus(
    props.dispatchingMessageId ?? "",
    props.dispatchingMessageId,
    SLOW_MESSAGE_DELAY_MS,
  );
  // Keep these derivations separate so React Compiler can reuse extraData. A fresh
  // extraData makes LegendList recheck fixed sizes for every row, including offscreen ones.
  const listFeed = useMemo(
    () =>
      appendPendingTurn(
        presentedFeed,
        {
          zen: props.toolCallVisibility === "zen",
          dispatchingMessageId: props.dispatchingMessageId,
          slow: slowMessageId !== null,
        },
        messages,
      ),
    [
      appendPendingTurn,
      slowMessageId,
      presentedFeed,
      props.toolCallVisibility,
      props.dispatchingMessageId,
      messages,
    ],
  );
  const pendingActivityMessageId =
    listFeed.length > presentedFeed.length ? presentedFeed.at(-1)?.id : undefined;
  const gapSeamsByRow = useMemo(
    () =>
      historyGapSeamsByRow(
        props.historyControls?.gaps,
        listFeed,
        (row) => (row.type === "pending-fold" ? undefined : feedEntryHistoryEndOrdinal(row)),
        (row) => (row.type === "run-fold" && !row.expanded ? row.runId : undefined),
      ),
    [props.historyControls?.gaps, listFeed],
  );
  const [groupFeed] = useState(createThreadFeedGrouping);
  const groupedFeed = useMemo(
    () =>
      groupFeed(listFeed, {
        gapSeamsByRow,
        workflowOpeningMessageId: workflowOpening?.messageId,
        setupAnchorIndex,
        unfoldedFeed: props.feed,
        failedRunIds,
      }),
    [
      groupFeed,
      listFeed,
      gapSeamsByRow,
      workflowOpening?.messageId,
      setupAnchorIndex,
      props.feed,
      failedRunIds,
    ],
  );
  // Opening at the last user message is decided once, from the first rows the feed shows.
  const [openAnchorScroll, setOpenAnchorScroll] = useState<
    { readonly index: number; readonly viewOffset: number } | null | undefined
  >();
  if (openAnchorScroll === undefined && groupedFeed.some((row) => row.type !== "thinking")) {
    const index =
      props.openAtLastUserMessage && !props.messageJump
        ? groupedFeed.findLastIndex((row) => row.type === "message" && row.message.role === "user")
        : -1;
    setOpenAnchorScroll(
      index === -1 ? null : { index, viewOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
    );
  }
  const initialScroll = openAnchorScroll ?? undefined;
  // The position was read from the viewport's top, which the content inset covers.
  const contentTopInsetOffset = usesNativeAutomaticInsets ? anchorTopInset : 0;
  // The empty↔filled key below remounts the list and resets its imperative
  // content-inset override. Seed each fresh instance as it attaches with the
  // current overlay height before the scroll integration's next reaction;
  // on Android the declarative contentInset floor covers this same window.
  const listMountKey = `${feedThreadKey}:${presentedFeed.some((entry) => entry.type !== "thinking") ? "filled" : "empty"}`;
  const {
    loading: feedLoading,
    listLoaded,
    onListLoaded,
    onListLanded,
  } = useThreadFeedLoading({
    listMountKey,
    contentKind: props.contentPresentation.kind,
    hasContent: presentedFeed.length > 0,
    hasLocalMessages: props.creatingThread || props.queuedMessages.length > 0,
  });
  const reportMetrics = (ready: boolean) => {
    const state = listRef.current?.getState();
    if (!state) return;
    if (
      feedLoading &&
      ready &&
      (state.distanceFromEnd <= 2 || !state.isFollowingEnd || props.messageJump)
    ) {
      onListLanded();
    }
    // Offset 0 before the first positioning, and the gaps while rows measure in, are not the
    // user leaving the end; only a scroll away stops end following.
    onIsAtEndChange?.(feedLoading || state.isAtEnd || state.isFollowingEnd);
  };
  const handleMetricsChange = () => reportMetrics(listLoaded);
  const feedOpacity = useSharedValue(feedLoading ? 0 : 1);
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadThreadKeyRef = useRef(feedThreadKey);
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const headerSizeRef = useRef(usesNativeAutomaticInsets ? 0 : topContentInset);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the pending history auto-load frame when the feed unmounts
  useEffect(
    () => () => {
      if (autoLoadSettleFrameRef.current !== null)
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
    },
    [],
  );
  const reduceMotion = useReducedMotionPreference();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- animates the feed's Reanimated reveal opacity when loading ends, before paint
  useLayoutEffect(() => {
    const opacity = feedLoading ? 0 : 1;
    feedOpacity.set(
      reduceMotion
        ? opacity
        : withTiming(opacity, {
            duration: feedLoading ? 0 : 180,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
    );
  }, [feedLoading, feedOpacity, reduceMotion]);
  const feedRevealStyle = useAnimatedStyle(() => ({ opacity: feedOpacity.value }));
  const gapRowsKey = gapSeamsByRow.size === 0 ? "" : JSON.stringify([...gapSeamsByRow]);
  const historyLoading = props.historyControls?.loading ?? false;
  const listExtraData = {
    appearance: listAppearanceData,
    pendingActivityMessageId,
    slowMessageId,
    setupAnchorId: presentedFeed[setupAnchorIndex]?.id,
    setupFoldRowId,
    gapRowsKey,
  };
  const onLoadGap = props.historyControls?.onLoadGap;
  const gapControls = (rowId: string | null) =>
    onLoadGap
      ? gapSeamsByRow
          .get(rowId)
          ?.map((seam) => <ThreadFeedGapControl key={seam} onLoad={() => onLoadGap(seam)} />)
      : null;
  const { contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (splitLayout) lastSplitViewport = { windowWidth, width: nextWidth, height: nextHeight };
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(
    presentedFeed,
    props.anchorMessageId,
    (entry) => (entry.type === "message" ? entry.id : null),
    { anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
  );
  const historyAutoLoadSuppressed =
    feedLoading || !listLoaded || props.messageJump != null || anchoredEndSpace !== undefined;
  const dispatchHistoryAutoLoad = (
    type: "scroll" | "intent-up" | "sync" | "layout-settled",
    nativeEvent?: NativeScrollEvent,
  ) => {
    if (props.historyControls === undefined && historyAutoLoadRef.current.phase === "idle") {
      return;
    }
    const listState = listRef.current?.getState();
    if (!listState || listState.dataKey !== feedThreadKey) return;
    const scrollOffset = (nativeEvent?.contentOffset.y ?? listState.scroll) + contentTopInsetOffset;
    const viewportSize = Math.max(
      0,
      (nativeEvent?.layoutMeasurement.height ?? listState.scrollLength) - contentTopInsetOffset,
    );
    const contentSize = listState.contentLength;
    const viewport: ThreadHistoryAutoLoadViewport = {
      scrollOffset,
      viewportSize,
      contentSize,
      timestampMs: nowTimestampMs(),
      suppressed:
        historyAutoLoadSuppressed || props.freeze.value || reflowAnchorRef.current !== null,
    };
    const gaps: ThreadHistoryAutoLoadGap[] = [];
    if (gapSeamsByRow.size > 0 && props.historyControls?.onLoadGap) {
      const headerSize = headerSizeRef.current;
      for (const [rowId, seams] of gapSeamsByRow) {
        const rowPosition = rowId === null ? undefined : listState.positionByKey(rowId);
        const offset =
          rowId === null
            ? contentSize
            : rowPosition !== undefined && Number.isFinite(rowPosition)
              ? headerSize + rowPosition
              : Number.NaN;
        for (const seamItemId of seams) {
          gaps.push({ seamItemId, offset });
        }
      }
    }
    const boundary: ThreadHistoryAutoLoadBoundary = {
      hasMoreHistory: props.historyControls?.hasMoreHistory ?? false,
      loading: props.historyControls?.loading ?? false,
      error: props.historyControls?.error ?? null,
      leadingItemId: props.feed[0]?.id ?? null,
      gaps,
    };
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport,
      boundary,
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && props.historyControls) {
      if (next.effect.target.kind === "top") {
        props.historyControls.onLoadEarlier();
      } else {
        void props.historyControls.onLoadGap(next.effect.target.seamItemId);
      }
    }
  };
  const dispatchHistoryAutoLoadEvent = useEffectEvent((type: "sync" | "layout-settled") =>
    dispatchHistoryAutoLoad(type),
  );
  const scheduleHistoryAutoLoadSettle = useEffectEvent(() => {
    if (historyAutoLoadRef.current.phase !== "settling") return;
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
    }
    autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
      autoLoadSettleFrameRef.current = null;
      if (historyAutoLoadRef.current.phase === "settling") {
        dispatchHistoryAutoLoadEvent("layout-settled");
      }
    });
  });
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { nativeEvent } = event;
    reportHeaderMaterialVisibility(
      nativeEvent.contentOffset.y + (usesNativeAutomaticInsets ? barInset : 0) > 6,
    );
    handleMetricsChange();
    const dragOrigin = keyboardDismissDragOriginRef.current;
    if (
      dragOrigin !== null &&
      dragOrigin - nativeEvent.contentOffset.y > KEYBOARD_DISMISS_DRAG_DISTANCE
    ) {
      keyboardDismissDragOriginRef.current = null;
      void KeyboardController.dismiss();
    }
    const target = reflowAnchorRef.current?.targetOffset;
    if (target !== undefined && Math.abs(nativeEvent.contentOffset.y - target) <= 1) {
      reflowAnchorRef.current = null;
      dispatchHistoryAutoLoad("sync", nativeEvent);
    } else if (props.historyControls !== undefined || historyAutoLoadRef.current.phase !== "idle") {
      const normalizedOffset = nativeEvent.contentOffset.y + contentTopInsetOffset;
      dispatchHistoryAutoLoad(
        isDraggingRef.current && normalizedOffset < -1 ? "intent-up" : "scroll",
        nativeEvent,
      );
    }
  };
  const handleHeaderSizeChange = (size: number) => {
    if (Number.isFinite(size)) {
      headerSizeRef.current = size;
    }
    handleMetricsChange();
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to the list's end state and size updates to report metrics and settle history auto-loads
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
      state.listen("totalSize", () => {
        handleMetricsChange();
        scheduleHistoryAutoLoadSettle();
      }),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleHeaderSizeChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The empty↔filled remount replaces the list state, so its listeners move to the new one.
  }, [listRef, handleHeaderSizeChange, handleMetricsChange, listMountKey]);
  const historyHasMore = props.historyControls?.hasMoreHistory ?? false;
  const historyError = props.historyControls?.error ?? null;
  const historyLeadingItemId = props.feed[0]?.id ?? null;
  const syncHistoryAutoLoad = useEffectEvent(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly error: string | null;
      readonly leadingItemId: string | null;
      readonly gapRowsKey: string;
      readonly suppressed: boolean;
    }) => {
      if (autoLoadThreadKeyRef.current !== snapshot.threadKey) {
        autoLoadThreadKeyRef.current = snapshot.threadKey;
        isDraggingRef.current = false;
        reflowAnchorRef.current = null;
        if (autoLoadSettleFrameRef.current !== null) {
          cancelAnimationFrame(autoLoadSettleFrameRef.current);
          autoLoadSettleFrameRef.current = null;
        }
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase === "settling") {
        scheduleHistoryAutoLoadSettle();
      } else if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
    },
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with thread switches, load completion, and layout settle
  useEffect(() => {
    syncHistoryAutoLoad({
      threadKey: feedThreadKey,
      hasMoreHistory: historyHasMore,
      loading: historyLoading,
      error: historyError,
      leadingItemId: historyLeadingItemId,
      gapRowsKey,
      suppressed: historyAutoLoadSuppressed,
    });
  }, [
    feedThreadKey,
    gapRowsKey,
    historyAutoLoadSuppressed,
    historyError,
    historyHasMore,
    historyLeadingItemId,
    historyLoading,
  ]);
  const compactionIdleAgesByEntryId = threadFeedCompactionIdleAges(props.feed);
  const [previousLatestRun, setPreviousLatestRun] = useState(props.latestRun);
  if (previousLatestRun !== props.latestRun) {
    setPreviousLatestRun(props.latestRun);
    const latest = props.latestRun;
    const previous = previousLatestRun;
    if (latest && previous) {
      setInteractionState((current) => {
        const next = runFoldsAfterLatestRunChange(current.runFolds, previous, latest);
        return next === current.runFolds ? current : { ...current, runFolds: next };
      });
    }
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears copy feedback, pending copy fetches, disclosure animation timers, and disclosure and reflow frames on unmount
  useEffect(
    () => () => {
      workRowCopyRef.current?.cancel();
      if (copyFeedbackTimeoutRef.current) clearTimeout(copyFeedbackTimeoutRef.current);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
      reflowAnchorRef.current = null;
      if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    },
    [],
  );

  const disclosureMotionUntilRef = useRef(0);
  const settleDisclosureAfterLayout = () => {
    if (disclosureSettleFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleFrameRef.current);
    }
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    function waitForMotion() {
      if (performance.now() < disclosureMotionUntilRef.current) {
        disclosureSettleFrameRef.current = requestAnimationFrame(waitForMotion);
        return;
      }
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        disclosureAnchorKeyRef.current = null;
        setDisclosureToggleSettling(false);
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(waitForMotion);
  };

  const working = props.activeWorkStartedAt !== null || props.runlessWorkActive === true;
  const captureDisclosurePosition = (
    anchorKey: string,
    pauseLiveFollow = false,
    motionStartedAt?: number,
  ) => {
    const list = listRef.current;
    if (list && (pauseLiveFollow || !(working && list.getState().isFollowingEnd))) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    }
    if (working) return;
    disclosureAnchorKeyRef.current = anchorKey;
    disclosureMotionUntilRef.current =
      motionStartedAt !== undefined && !reduceMotion && !isKeyboardMotionSuppressed()
        ? motionStartedAt + MOTION_ENTER_DURATION_MS
        : 0;
    setDisclosureToggleSettling(true);
    settleDisclosureAfterLayout();
  };

  // A cached row needs the current feed and motion preference when toggled.
  const preserveDisclosurePosition = useStableCallback(captureDisclosurePosition);

  const handleItemSizeChanged = (info: { readonly itemKey: string; readonly size: number }) => {
    // A stream can resize rows every frame. Let an idle toggle finish if work starts mid-hold.
    if (!working && disclosureAnchorKeyRef.current !== null) {
      settleDisclosureAfterLayout();
    }
    const reflowAnchor = reflowAnchorRef.current;
    if (reflowAnchor?.key !== info.itemKey || reflowAnchor.targetOffset !== undefined) return;
    // Positions update after this callback; correct once the batch has settled.
    if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    reflowFrameRef.current = requestAnimationFrame(() => {
      reflowFrameRef.current = null;
      const list = listRef.current;
      if (reflowAnchorRef.current !== reflowAnchor || !list) return;
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      const size = state.sizes.get(reflowAnchor.key);
      if (position === undefined || size === undefined) {
        reflowAnchorRef.current = null;
        return;
      }
      const offset =
        position + reflowAnchor.rowTopOffset + reflowAnchor.ratio * (size - reflowAnchor.size);
      reflowAnchor.targetOffset = offset;
      dispatchHistoryAutoLoad("sync");
      void list.scrollToOffset({ offset, animated: false });
    });
  };

  const commitCopyWorkRow = (rowId: string, value: string) => {
    copyTextWithHaptic(value, {
      target: "thread-work-row",
      feedback: "selection",
    });
    setInteractionState((current) => ({ ...current, copiedRowId: rowId }));
    if (copyFeedbackTimeoutRef.current) {
      clearTimeout(copyFeedbackTimeoutRef.current);
    }
    copyFeedbackTimeoutRef.current = setTimeout(() => {
      setInteractionState((current) =>
        current.copiedRowId === rowId ? { ...current, copiedRowId: null } : current,
      );
      copyFeedbackTimeoutRef.current = null;
    }, 1200);
  };

  const onCopyWorkRow = (request: WorkRowCopyRequest) => {
    let coordinator = workRowCopyRef.current;
    if (coordinator === null) {
      coordinator = createWorkRowCopyCoordinator({ onCopyStart: notifyClipboardWriteStart });
      workRowCopyRef.current = coordinator;
    }
    void coordinator.copy({
      ...request,
      resolve: messages,
      onCopy: commitCopyWorkRow,
    });
  };

  const onToggleWorkGroup = (groupId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey, true);
    setInteractionState((current) => ({
      ...current,
      expandedWorkGroups: {
        ...current.expandedWorkGroups,
        [groupId]: !(current.expandedWorkGroups[groupId] ?? false),
      },
    }));
  };

  // Lone rows share their group's disclosure state so opened details survive a second call joining.
  const toggleWorkRow = (rowId: string, groupId?: string) => {
    setInteractionState((current) => {
      const expanded = !(current.expandedWorkRows[rowId] ?? false);
      return {
        ...current,
        expandedWorkRows: { ...current.expandedWorkRows, [rowId]: expanded },
        ...(groupId === undefined
          ? {}
          : { expandedWorkGroups: { ...current.expandedWorkGroups, [groupId]: expanded } }),
      };
    });
  };

  const onToggleWorkRow = (rowId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey, false, nowTimestampMs());
    toggleWorkRow(rowId);
  };

  const onToggleToolRow = (rowId: string, anchorKey: string, groupId?: string) => {
    preserveDisclosurePosition(anchorKey, true, nowTimestampMs());
    toggleWorkRow(rowId, groupId);
  };

  const onToggleUserMessage = useStableCallback((rowId: string, anchorKey: string) => {
    const list = listRef.current;
    if (expandedWorkRows[rowId] && list) {
      const anchor = list.anchorVisibleContent({ key: anchorKey, hold: false });
      const nextKey = groupedFeed[groupedFeed.findIndex((item) => item.id === anchorKey) + 1]?.id;
      // Once the message top is scrolled away, collapse toward it like the web: what follows stays put.
      if (anchor && anchor.offset > 0 && nextKey) {
        onToggleWorkRow(rowId, nextKey);
        return;
      }
    }
    onToggleWorkRow(rowId, anchorKey);
  });

  const onToggleTurnFold = (runId: RunId) => {
    preserveDisclosurePosition(`run-fold:${runId}`);
    setInteractionState((current) => ({
      ...current,
      runFolds: toggleRunFold(current.runFolds, runId),
    }));
  };

  const [advanceMessageJump] = useState(createMessageJumpRunner);
  const { messageJump = null, onMessageJumpFailed } = props;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drives the message jump on the native list: scrolls to it, unfolds its turn or loads history until it lands
  useEffect(() => {
    // A thread opened at a message waits for the list's own initial positioning.
    if (!messageJump || feedLoading) return;
    const isTarget = (entry: ThreadFeedEntry) =>
      threadFeedEntryMatchesSource(entry, messageJump.messageId);
    advanceMessageJump(
      messageJump,
      {
        rowIndex: presentedFeed.findIndex(isTarget),
        loaded: props.feed.some(isTarget),
        cursor: props.feed[0]?.id ?? "first",
        history: props.historyControls && {
          ...props.historyControls,
          // A message the feed lacks is above its top, in a gap an earlier jump left, or inside a deferred turn.
          hasMoreHistory:
            props.historyControls.hasMoreHistory ||
            props.historyControls.gaps.length > 0 ||
            props.historyControls.hasDeferredTurnWork,
        },
      },
      {
        start: () => listRef.current?.cancelScroll(),
        scroll: (index) => {
          void listRef.current?.scrollToIndex({
            index,
            animated: !reduceMotion,
            viewPosition: 0,
            viewOffset: anchorTopInset + 8,
          });
        },
        unfold: (messageId) => {
          const runId = messageFoldRunId(props.feed, messageId, presentedFeed, props.latestRun, {
            foldBackgroundUpdates: props.foldBackgroundUpdates ?? false,
            hasSubagents: props.onOpenAgents !== undefined,
            toolCallVisibility: props.toolCallVisibility ?? "showAll",
          });
          setInteractionState((current) => ({
            ...current,
            revealedMessageId: messageId,
            runFolds: runId ? expandRunFold(current.runFolds, runId) : current.runFolds,
          }));
        },
        loadEarlier: (messageId) => props.historyControls?.onLoadEarlier(messageId),
        fail: (jump, failure) => onMessageJumpFailed?.(jump, failure),
      },
    );
  }, [
    advanceMessageJump,
    anchorTopInset,
    feedLoading,
    listRef,
    messageJump,
    onMessageJumpFailed,
    presentedFeed,
    props.foldBackgroundUpdates,
    props.onOpenAgents,
    props.toolCallVisibility,
    props.feed,
    props.historyControls,
    props.latestRun,
    reduceMotion,
  ]);

  const onPressPreview = useStableCallback((source: FilePreviewSource) => {
    markdownLinkRequest.current?.abort();
    openPreview(markdownLinkScope, { file: source });
  });

  // Without this, every row above the viewport is assumed to be
  // estimatedItemSize tall, and scrolling up through unmeasured content
  // corrects each row's height as it mounts — the feed visibly jumps.
  const getFixedItemSize = (entry: ThreadFeedRow, index: number) => {
    if (gapSeamsByRow.has(entry.id)) return undefined;
    if (entry.type === "pending-fold") {
      return workRowSizing.fixedRowHeight === undefined
        ? undefined
        : resolveThreadFeedFixedItemSize("run-fold");
    }
    if (entry.type === "html-render") {
      return htmlRenderRowHeight(htmlRenderFrameHeight(entry.render, contentWidth));
    }
    if (workRowSizing.fixedRowHeight === undefined) {
      return undefined;
    }
    switch (entry.type) {
      case "run-fold":
        if (entry.agents || entry.agentsOnly || entry.deferredWorkItemIds?.length) return undefined;
        return resolveThreadFeedFixedItemSize(entry.type);
      case "work-toggle":
        return entry.thought || entry.streamingThoughtItemId ? undefined : WORK_GROUP_TOGGLE_HEIGHT;
      case "thinking":
        return WORK_GROUP_TOGGLE_HEIGHT;
      case "activity-group":
        if (entry.activities[0]?.projectedItem.item.type === "subagent") {
          return undefined;
        }
        if (isContextCompactionActivityGroup(entry) || isContextHandoffActivityGroup(entry)) {
          return undefined;
        }
        // The nested list can still be showing its expanded height during a collapse, so it is
        // measured. Until then, the list would guess a new group's height from earlier groups.
        if (entry.activities[0]?.groupedToolDetail) {
          return index === setupAnchorIndex
            ? undefined
            : joinedWorkGroupHeight(
                entry.activities,
                expandedWorkRows,
                expandedWorkRowHeights,
                workRowSizing.estimatedRowHeight,
                entry.continuesWorkLog,
              );
        }
        // Once opened, keep details measured through their closing fade.
        // Unopened work rows retain their premeasured fast path.
        return entry.activities.some(
          (activity) =>
            activity.prominent || threadWorkRowNeedsMeasurement(activity.id, expandedWorkRows),
        )
          ? undefined
          : collapsedWorkLogHeight(entry.activities, entry.continuesWorkLog);
      default:
        return undefined;
    }
  };
  // Row geometry inputs mostly arrive as props with no handler here. LegendList
  // reads getFixedItemSize only when it renders, so its size cache is cleared
  // after the commit that hands it rows at the new geometry; clearing earlier
  // re-caches old sizes.
  const { textSizeKey } = workRowSizing;
  const hasHtmlRenders = presentedFeed.some((entry) => entry.type === "html-render");
  const previousRowGeometry = useRef({ textSizeKey, contentWidth, gapRowsKey });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears LegendList size caches after the commit that brings new row geometry
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (
      previous.textSizeKey === textSizeKey &&
      previous.contentWidth === contentWidth &&
      previous.gapRowsKey === gapRowsKey
    )
      return;
    previousRowGeometry.current = { textSizeKey, contentWidth, gapRowsKey };
    const list = listRef.current;
    // Rows re-wrap, so MVCP's hold on the first visible row's top would let a long message above
    // the reading line move the passage being read. Take the row under the line while the list
    // still has the old sizes, and put the same part of it back on the line once it re-measures.
    reflowAnchorRef.current = null;
    let reflowAnchor: ThreadFeedReflowAnchor | undefined;
    if (list && (previous.textSizeKey !== textSizeKey || previous.contentWidth !== contentWidth)) {
      const state = list.getState();
      const first =
        state.isFollowingEnd || state.isAtEnd || state.isAtStart
          ? undefined
          : list.anchorVisibleContent({ hold: false });
      const firstPosition = first && state.positionByKey(first.key);
      if (first && firstPosition !== undefined) {
        const readingLine = anchorTopInset + (state.scrollLength - anchorTopInset) / 2;
        reflowAnchor = resolveThreadFeedReflowAnchor(
          groupedFeed,
          state,
          firstPosition + first.offset + readingLine,
        );
      }
    }
    if (
      previous.textSizeKey !== textSizeKey ||
      previous.gapRowsKey !== gapRowsKey ||
      hasHtmlRenders
    ) {
      list?.clearCaches({ mode: "sizes" });
    }
    if (list && reflowAnchor) {
      list.anchorVisibleContent({ key: reflowAnchor.key });
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      if (position !== undefined) {
        const anchor = { ...reflowAnchor, rowTopOffset: state.scroll - position };
        reflowAnchorRef.current = anchor;
        setTimeout(() => {
          if (reflowAnchorRef.current !== anchor) return;
          reflowAnchorRef.current = null;
          dispatchHistoryAutoLoadEvent("sync");
        }, REFLOW_ANCHOR_TTL_MS);
      }
    }
  }, [
    textSizeKey,
    contentWidth,
    hasHtmlRenders,
    gapRowsKey,
    listRef,
    previousRowGeometry,
    anchorTopInset,
    groupedFeed,
    reflowAnchorRef,
  ]);

  const renderItem = (info: { item: GroupedThreadFeedRow; index: number }) => (
    <Animated.View
      {...(process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1" && {
        testID: `feed-motion:${props.threadId}:${info.item.id}`,
        collapsable: false,
      })}
      key={info.item.type === "work-toggle" ? info.item.groupId : info.item.id}
      style={
        props.syncing === true &&
        info.item.type !== "pending-fold" &&
        info.item.pendingMessage === undefined
          ? SYNC_DIMMED_STYLE
          : undefined
      }
      entering={
        disclosureToggleSettling && !reduceMotion && !isKeyboardMotionSuppressed()
          ? THREAD_FEED_DISCLOSURE_ENTER_TRANSITION
          : undefined
      }
    >
      <MessageImageGalleryScope
        entry={info.item}
        windowsDrivePaths={windowsDrivePaths}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
      >
        <ThreadMediaVisibility rowId={info.item.id} setRetainedRowId={setRetainedMediaRowId}>
          {gapControls(info.item.id)}
          {info.item.type === "message" &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.freshContext ? (
            <ThreadContextDivider
              label={gt`New session`}
              icon="arrow.clockwise"
              iconColor={iconSubtleColor}
            />
          ) : null}
          {renderFeedEntry(info, {
            listRef,
            onWorkGroupResize: (key, height) => {
              if (gapSeamsByRow.has(key) || info.index === setupAnchorIndex) return;
              listRef.current?.setItemSize(key, { width: 0, height });
            },
            detailRef: props.detailRef,
            formatMessageTime,
            environmentId: props.environmentId,
            dispatchingMessageId: props.dispatchingMessageId,
            pendingActivityMessageId,
            slowMessageId,
            setupFoldRowId,
            worktreeSetup: props.worktreeSetup,
            onOpenSetupDetails: openSetupDetails,
            onEditPendingMessage: props.onEditPendingMessage,
            onOpenAgents: props.onOpenAgents,
            onUseArtifactTemplate: props.onUseArtifactTemplate,
            onAnnotateAssistantText: props.onAnnotateAssistantText,
            annotationDraftKey: props.annotationDraftKey,
            threadId: props.threadId,
            copiedRowId,
            motionEnabled: !reduceMotion && !isKeyboardMotionSuppressed(),
            expandedWorkRows,
            workRowSizing,
            workGroupScrollPositions,
            expandedWorkRowHeights,
            inProgressTurnId,
            runlessWorkActive,
            compactionIdleAgesByEntryId,
            resolve: messages,
            locale: formattingLocale,
            onCancelPendingWorkRowCopy: cancelPendingWorkRowCopy,
            onCopyWorkRow,
            onToggleWorkGroup,
            onToggleWorkRow,
            onToggleToolRow,
            onToggleUserMessage,
            onToggleTurnFold,
            onPressPreview,
            onPlaybackStart: onInlinePlaybackStart,
            markdownLinkHandlers,
            renderMarkdownImage,
            renderViewedImage,
            renderReasoning,
            iconSubtleColor,
            replyActionSize,
            screenColor,
            userBubbleColor,
            markdownStyles,
            reviewCommentColors,
            reviewCommentBubbleWidth,
            themeAppearance,
            duoColumns,
            userBubbleMaxWidth,
            markdownContentWidth,
            contentWidth,
            threadTitle: props.threadTitle,
            skills: props.skills,
            workflowOpening,
            pins: props.pins,
          })}
          {info.index === setupAnchorIndex ? setupAnchorContent : null}
        </ThreadMediaVisibility>
      </MessageImageGalleryScope>
    </Animated.View>
  );

  if (props.contentPresentation.kind === "unavailable" && props.queuedMessages.length === 0) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <ThreadFeedPlaceholder
          title={props.contentPresentation.title}
          detail={props.contentPresentation.detail}
          topInset={topContentInset}
          bottomInset={bottomContentInset}
          horizontalPadding={horizontalPadding}
        />
      </View>
    );
  }

  return (
    <PresentationSource identifier={fileShareSourceIdentifier} style={{ flex: 1 }}>
      <View className="flex-1" onLayout={handleViewportLayout}>
        {/* In a split, rows only re-wrap in the render that hands the list its new width. A native
            column resize would re-wrap them first, and the list would place the taller or shorter
            rows at their old offsets until their measurements came back. */}
        <Animated.View
          className="flex-1"
          style={[
            splitLayout && viewportWidth > 0 ? { width: viewportWidth } : undefined,
            reduceMotion ? { opacity: feedLoading ? 0 : 1 } : feedRevealStyle,
          ]}
          pointerEvents={feedLoading ? "none" : "auto"}
          accessibilityElementsHidden={feedLoading}
          importantForAccessibility={feedLoading ? "no-hide-descendants" : "auto"}
        >
          {perfProbe && !feedLoading && presentedFeed.length > 0 ? (
            <PerfContentMark key={feedThreadKey} probe={perfProbe} thread={feedThreadKey} />
          ) : null}
          {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- ThreadFeedScrollView is passed through the iOS-only spread below; the prop rejects undefined. */}
          <KeyboardAwareLegendList
            recycleItems={false}
            ref={attachList}
            // The empty↔filled key remounts the list when messages first arrive, so the loading
            // handoff waits for the filled list's own initial placement.
            key={listMountKey}
            dataKey={feedThreadKey}
            style={{ flex: 1 }}
            // RN 0.81+ drops touches inside the contentInset area
            // (facebook/react-native#54123); the anchored end space after a send
            // is pure inset, so without this the blank region can't be scrolled.
            applyWorkaroundForContentInsetHitTestBug
            // Spread because the keyboard list's types omit ScrollViewComponent, though it
            // forwards the prop to KeyboardChatScrollView at runtime.
            {...(Platform.OS === "ios" ? { ScrollViewComponent: ThreadFeedScrollView } : {})}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
            scrollIndicatorInsets={{ top: anchorTopInset, bottom: 0 }}
            {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
            contentInsetEndAdjustment={props.contentInsetEndAdjustment}
            keyboardOffset={props.keyboardOffset}
            {...(usesNativeAutomaticInsets ? { contentInset: { top: anchorTopInset } } : {})}
            freeze={props.freeze}
            maintainScrollAtEnd={
              props.sendingWithKeyboard ? false : THREAD_FEED_MAINTAIN_SCROLL_AT_END
            }
            maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
            maintainVisibleContentPosition={THREAD_FEED_MAINTAIN_VISIBLE_CONTENT_POSITION}
            data={groupedFeed}
            extraData={listExtraData}
            renderItem={renderItem}
            viewabilityConfig={THREAD_MEDIA_VIEWABILITY_CONFIG}
            keyExtractor={(entry) => entry.id}
            getItemType={(entry) => {
              // Same container as the live fold that replaces it.
              if (entry.type === "pending-fold") return "run-fold";
              if (entry.type !== "message") return entry.type;
              if (isCompactionCommandFeedEntry(entry)) return "message:compaction";
              if (entry.message.role === "assistant" && !entry.terminalAssistant) {
                return "message:assistant-progress";
              }
              if (entry.message.role === "assistant" && !entry.message.streaming) {
                const sizeClass = Math.floor(Math.log2(Math.max(64, entry.message.text.length)));
                return `message:assistant:${sizeClass}`;
              }
              const { attribution } = resolveUserMessagePresentation(entry.message);
              return attribution === "automation" || attribution === "agent"
                ? `message:${attribution}`
                : `message:${entry.message.role}`;
            }}
            getFixedItemSize={getFixedItemSize}
            drawDistance={500}
            {...(retainedMediaRowId ? { alwaysRender: { keys: [retainedMediaRowId] } } : {})}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            // Android scrolls a tapped selectable message into view when it takes focus, which reads
            // as a user scroll and drops end following before the keyboard closes.
            scrollsChildToFocus={false}
            keyboardLiftBehavior={props.sendingWithKeyboard ? "persistent" : "whenAtEnd"}
            // Seed the initial viewport before native onLayout.
            {...(viewportHeight > 0 && viewportWidth > 0
              ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
              : {})}
            scrollToOverflowEnabled
            estimatedItemSize={240}
            alignItemsAtEnd
            {...(initialScroll
              ? {
                  initialScrollIndex: {
                    index: initialScroll.index,
                    viewOffset: initialScroll.viewOffset - contentTopInsetOffset,
                  },
                }
              : { initialScrollAtEnd: true })}
            onReady={() => {
              onListLoaded();
              // A feed that opens at a row has no way to travel to its end, so it has landed.
              if (initialScroll) onListLanded();
              reportMetrics(true);
            }}
            onLayout={handleMetricsChange}
            onItemSizeChanged={handleItemSizeChanged}
            onScroll={handleScroll}
            onMetricsChange={({ headerSize }) => {
              if (Number.isFinite(headerSize)) {
                headerSizeRef.current = headerSize;
              }
            }}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={() => {
              isDraggingRef.current = false;
              keyboardDismissDragOriginRef.current = null;
            }}
            scrollEventThrottle={16}
            ListHeaderComponent={
              <>
                {usesNativeAutomaticInsets ? null : <View style={{ height: topContentInset }} />}
                {setupAnchorIndex < 0 ? setupAnchorContent : null}
                {props.historyControls ? (
                  <ThreadFeedLoadEarlierControl {...props.historyControls} />
                ) : null}
              </>
            }
            ListFooterComponent={
              props.pendingHandoff ||
              props.statusLines?.length ||
              gapSeamsByRow.has(null) ||
              props.footer ? (
                <>
                  {gapControls(null)}
                  {props.pendingHandoff ? (
                    <ThreadHandoffDivider
                      environmentId={props.environmentId}
                      endpoints={props.pendingHandoff}
                      iconColor={iconSubtleColor}
                      surfaceColor={screenColor}
                      label={gt`Context handoff pending`}
                    />
                  ) : null}
                  {props.statusLines?.map((line) => (
                    <ThreadStatusLine key={line.key} line={line} iconColor={iconSubtleColor} />
                  ))}
                  {props.footer}
                </>
              ) : null
            }
            contentContainerStyle={{
              ...(props.fitShortFeedToViewport ? { minHeight: "100%" } : {}),
              paddingTop: FEED_PADDING_TOP,
              paddingLeft: contentHorizontalPadding + contentLeftInset,
              paddingRight: contentHorizontalPadding + contentRightInset,
            }}
          />
        </Animated.View>
        {feedLoading ? (
          <Animated.View
            key={feedThreadKey}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            exiting={
              reduceMotion
                ? undefined
                : FadeOut.duration(180)
                    .easing(Easing.out(Easing.cubic))
                    .reduceMotion(ReduceMotion.Never)
            }
          >
            <ThreadFeedLoading
              topInset={anchorTopInset}
              bottomInset={bottomContentInset}
              horizontalPadding={contentHorizontalPadding}
            />
          </Animated.View>
        ) : null}
        {presentedFeed.length === 0 &&
        !worktreeSetup &&
        props.activeWorkStartedAt === null &&
        props.contentPresentation.kind === "ready" ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { left: contentLeftInset, right: contentRightInset }]}
          >
            <ThreadFeedPlaceholder
              title={gt`No conversation yet`}
              detail={gt`Ask the agent to inspect the repo, run a command, or continue the active thread.`}
              topInset={topContentInset}
              bottomInset={bottomContentInset}
              horizontalPadding={horizontalPadding}
            />
          </View>
        ) : null}
        <VideoPreviewModal
          source={expandedVideo}
          onRequestClose={closeVideoPreview}
          onAttachFile={props.onAttachPreviewFile}
        />
        {setupDetailsOpen && props.worktreeSetup ? (
          <WorktreeSetupDetails
            environmentId={props.environmentId}
            snapshot={props.worktreeSetup.snapshot}
            onClose={() => setSetupDetailsThreadId(null)}
          />
        ) : null}
        <FilePreviewModal
          source={expandedFile}
          onRequestClose={closeFilePreview}
          onAttachFile={props.onAttachPreviewFile}
        />
        {toast && !toastExpired ? (
          <View
            pointerEvents="none"
            className="absolute z-[100]"
            style={{
              top: barInset + 8,
              left: contentLeftInset + 12,
              right: contentRightInset + 12,
            }}
          >
            <Toast message={toast.message} singleLine />
          </View>
        ) : null}
      </View>
    </PresentationSource>
  );
});

function ThreadFeedGapControl(props: { onLoad: () => Promise<unknown> }) {
  const gt = useGT();
  const [loading, setLoading] = useState(false);
  return (
    <View className="mb-3 items-center px-2">
      <Button
        label={loading ? gt`Loading skipped activity…` : gt`Load skipped activity`}
        tone="secondary"
        accessibilityLabel={gt`Load skipped activity`}
        disabled={loading}
        onPress={() => {
          setLoading(true);
          void props.onLoad().finally(() => setLoading(false));
        }}
        icon="ellipsis"
        loading={loading}
      />
    </View>
  );
}

function ThreadFeedLoadEarlierControl(props: ThreadFeedHistoryControls) {
  const gt = useGT();
  const messages = useMessages();
  const theme = useUniwindTheme();
  const mutedColor = theme["--color-icon-subtle"];
  if (!props.hasMoreHistory && !props.loading && props.error === null) return null;
  const retry = props.error !== null;
  const label = retry ? gt`Retry loading earlier activity` : gt`Load earlier`;
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {props.hasMoreHistory || props.loading ? (
        <View className="self-center">
          <Button
            label={props.loading ? gt`Loading earlier activity…` : label}
            tone="secondary"
            accessibilityLabel={props.loading ? gt`Loading earlier activity` : label}
            disabled={props.loading}
            onPress={() => props.onLoadEarlier()}
            icon={retry ? "arrow.clockwise" : "chevron.up"}
            loading={props.loading}
          />
        </View>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: mutedColor }}>
          {threadErrorText(props.error, messages)}
        </Text>
      ) : null}
    </View>
  );
}

function MessageImageGalleryScope(props: {
  entry: ThreadFeedRow;
  windowsDrivePaths: boolean | undefined;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  workspaceRoot: string | null | undefined;
  children: ReactNode;
}) {
  const { entry, environmentId, threadId, workspaceRoot, windowsDrivePaths } = props;
  const images =
    entry.type === "message"
      ? [
          ...messageImageGallery(entry.message, {
            environmentId,
            threadId,
            workspaceRoot,
            windowsDrivePaths,
          }),
          ...composerImageGallery(entry.pendingMessage?.attachments ?? [], environmentId),
        ]
      : [];
  return <FilePreviewGallery value={images}>{props.children}</FilePreviewGallery>;
}
