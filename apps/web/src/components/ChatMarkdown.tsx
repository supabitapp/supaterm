import { messageDestination } from "./chat/referenceDrag";
import { appLinkIcon } from "@supaterm/client-runtime/app-links";
import { projectPanelPath } from "@supaterm/client-runtime/project-entry-path";
import type { ProviderMentionSkill } from "@supaterm/client-runtime/providerSkills";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { codexArtifactTemplatePresentationLabel } from "@supaterm/shared/codexArtifactTemplatesCopy";
import { resolvePathLinkTarget } from "@supaterm/shared/fileLinks";
import { clientHostEnvironmentAtom } from "../state/clientHostEnvironment";
import { buildFileLinkParentSuffixByPath, fileLinkLabel } from "@supaterm/shared/fileLinks";
import {
  isMarkdownFileLinkLabel,
  shouldRenderMarkdownImageAsFileLink,
  extractInlineCodeSpans,
  encodeMarkdownLinkBoundaryWhitespace,
  extractMarkdownLinkHrefs,
  inlineCodeFilePathCandidate,
  parseMarkdownFileLink,
  parseMarkdownSandboxFileLink,
  markdownImageSizeKey,
  safeDecodeURIComponent,
} from "@supaterm/shared/markdownLinks";
import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import { taskListMarkerOffset } from "@supaterm/shared/markdownTaskList";
import { isHostPath, isWindowsDrivePath, resolveWorkspaceFilePath } from "@supaterm/shared/path";
import { usePullRequestLinking } from "~/hooks/usePullRequestLinking";
import { AssetWorkspaceAssetNotFoundError } from "@supaterm/contracts/assets";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { EditorId } from "@supaterm/contracts/editor";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { OrchestrationV2MessageMediaSizes } from "@supaterm/contracts/orchestrationV2";
import type { ServerConfig } from "@supaterm/contracts/server";
import type { ThreadPullRequestKey } from "@supaterm/contracts/threadPullRequest";
import {
  CHANGE_REQUEST_MATH_REMARK_PLUGIN,
  CHAT_MARKDOWN_MATH_REMARK_PLUGIN,
  CHAT_MARKDOWN_REMARK_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS,
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  chatMarkdownImageSource,
  decodeMarkdownLinkEscapes,
  remarkAssistantInsights,
} from "@supaterm/shared/markdownPipeline";
import { useAtomValue } from "@effect/atom-react";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
} from "@supaterm/shared/composerContextClipboard";
import {
  CodeIcon,
  EyeIcon,
  FileTextIcon,
  GlobeIcon,
  type IconComponent,
  ImageIcon,
  InfoIcon,
  LightbulbIcon,
  MailIcon,
  MessageSquareIcon,
  MessageSquareWarningIcon,
  OctagonAlertIcon,
  PresentationIcon,
  TableIcon,
  StarIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import { pullRequestMediaResource } from "@supaterm/client-runtime/pull-request-markdown";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  type CodexArtifactTemplate,
  type CodexArtifactTemplateKind,
} from "@supaterm/shared/codexArtifactTemplates";
import {
  classifyMarkdownImageSource,
  markdownImageSourceFragment,
} from "@supaterm/client-runtime/markdown-images";
import { mediaUrlReference } from "@supaterm/client-runtime/media-reference";
import { mediaKindFromPath, mediaMimeTypeFromExtension } from "@supaterm/shared/mediaPreview";
import { InlineAudioPreview } from "./files/InlineAudioPreview";
import { AttachedImagesContext, HostImageUrlContext } from "./chat/hostImageUrl";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import React, {
  Suspense,
  type ComponentProps,
  type ClipboardEvent as ReactClipboardEvent,
  type MouseEvent as ReactMouseEvent,
  use,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Components,
  ExtraProps as ReactMarkdownExtraProps,
  Options as ReactMarkdownOptions,
} from "react-markdown";
import { createIncrementalMarkdownPlugin } from "../markdown-incremental";
import type { PluggableList } from "unified";
import { parseAssistantCitationHref } from "@supaterm/shared/assistantCitations";
import { parseComposerContextHref } from "@supaterm/shared/composerContextReferences";
import { threadChipOrigins } from "@supaterm/client-runtime/thread-web-links";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";
import { Link } from "@tanstack/react-router";
import { blankCodexQuestionFences } from "@supaterm/shared/codexQuestionBlocks";
import { parseWorkflowRunHref } from "@supaterm/shared/workflowRunLinks";
import { AssistantCitationChip } from "./chat/AssistantCitationChip";
import { MarkdownThreadLink } from "./chat/MarkdownThreadLink";
import { mathKind } from "@supaterm/shared/markdownMath";
import {
  artifactTemplateFromHastProperties,
  renderCodexInlineDirectivesAsMarkdown,
} from "@supaterm/shared/codexMarkdownDirectives";
import { renderSkillInlineMarkdownChildren } from "./chat/SkillInlineText";
import { MarkdownMath } from "./chat/MarkdownMath";
import {
  resolveMarkdownMediaPreview,
  type ExpandedImagePreview,
} from "./chat/ExpandedImagePreview";
import { ExpandedImageDialog } from "./chat/ExpandedImageDialog";
import { markdownImageGallery, resolveMarkdownImageGallery } from "./chat/markdownImageGallery";
import { type MediaActionSource } from "./media/MediaActions";
import { useFileCopy } from "./files/useFileCopy";
import { useFileDownload } from "./files/useFileDownload";
import { resolveProtocolRelativeMediaUrl } from "./media/mediaContent";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "./preview/fileExplorerLabel";
import {
  resolveExternalWebLinkHost,
  showExternalLinkContextMenu,
} from "./chat/externalLinkContextMenu";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Button } from "./ui/button";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { recordVisitForThread } from "../browserHistoryStore";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import {
  PreferredEditorEnvironmentRequiredError,
  useOpenInPreferredEditor,
  usePreferredEditor,
} from "../editorPreferences";
import { openInEditorMenuLabel } from "../editorLabels";
import { useDiffThemeName } from "../lib/diffRendering";
import { MarkdownMermaidCodeBlock } from "./chat/MarkdownMermaidCodeBlock";
import { RenderErrorBoundary } from "./RenderErrorBoundary";
import { useRenderedAppearance } from "../hooks/useTheme";
import { useClientSettings } from "../hooks/useSettings";
import { chatMarkdownClipboardPayload } from "@supaterm/shared/markdownClipboard";
import {
  isLocalEditorFileHref,
  normalizeMarkdownLinkHrefKey,
  resolveInlineCodeFileLinkMeta,
  resolveMarkdownFileLinkMeta,
  type MarkdownFileLinkMeta,
} from "../markdown-links";
import {
  markdownFileCopyPaths,
  markdownFileEditorTarget,
  resolveMarkdownFileHostPath,
} from "../markdownFileHostPath";
import { isElectron } from "../env";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hostEnvironmentIdAtom, primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { cn } from "../lib/utils";
import { resolveRemoteOpenState, useRemoteOpenResolution } from "../remoteOpen";
import { startPanelOpen, useRightPanelStore } from "../rightPanelStore";
import { FileLinkOpenerContext } from "./files/fileLinkOpener";
import { useDiffPanelStore } from "../diffPanelStore";
import { findLatestTurnChangingFile } from "@supaterm/client-runtime/state/thread-checkpoints";
import { useOpenIssueLink } from "../lib/openIssueLink";
import {
  preloadIssueDetailPanel,
  preloadPullRequestDetailPanel,
} from "./chat/rightPanelSurfacePreload";
import { issueTrackerEnvironment } from "../state/issueTrackers";
import { useEnvironmentQuery } from "../state/query";
import {
  readThreadCheckpointSummaries,
  readThreadShell,
  useProjects,
  useThreadRepositoryIdentity,
} from "../state/entities";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";
import { shellEnvironment } from "../state/shell";
import { assetEnvironment } from "../state/assets";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
} from "../state/session";
import { previewEnvironment } from "../state/preview";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { projectEnvironment } from "../state/projects";
import { filesystemEnvironment } from "../state/filesystem";
import {
  findAgentReplyFile,
  type AgentDirectoryGroup,
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@supaterm/client-runtime/workspace-basename-lookup";
import {
  changeRequestReferenceLabel,
  resolvePullRequestPreviewTarget,
} from "@supaterm/client-runtime/change-request-links";
import {
  mayContainStandaloneIssueLink,
  resolveInlineIssue,
} from "@supaterm/client-runtime/issue-links";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import {
  pullRequestLinkPanelTarget,
  startDeferredChangeRequestLinkOpen,
  useOpenChangeRequestLink,
} from "~/lib/openPullRequestLink";
import { textDirection } from "~/textDirection";
import { useOpenLink } from "../browser/useOpenLink";
import { isRelayLoopbackLink, loopbackWebPort } from "../browser/browserTargetResolver";
import { useOpenInSystemBrowser } from "../browser/useOpenInSystemBrowser";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { isPreviewSupportedInRuntime } from "../previewStateStore";
import {
  isBrowserPreviewFile,
  openFileInPreview,
  openUrlInPreview,
  BrowserPreviewUnavailableError,
  isBrowserSettingsReadError,
} from "../browser/openFileInPreview";
import { resolveLinkTarget } from "../browser/browserLinkTarget";
import { PullRequestLinkPreview } from "./pullRequest/PullRequestLinkPreview";
import { IssueLinkPreview, IssueLinkPreviewFallback } from "./issue/IssueLinkPreview";
import { MarkdownCodeBlock, SuspenseShikiCodeBlock } from "./chat/MarkdownCodeBlock";
import {
  createMarkdownRenderer,
  authoredMarkdownLinkSource,
  markdownLinkRevision,
} from "./chat/markdownRenderer";
import {
  splitMarkdownStreamBlocks,
  type MarkdownStreamBlocks,
} from "@supaterm/shared/markdownStreamBlocks";
import { MarkdownTable } from "./chat/MarkdownTable";
import { MarkdownDetails } from "./chat/MarkdownDetails";
import {
  authoredImageSizeStyle,
  ChatMarkdownAssetImage,
  ChatMarkdownImage,
  ChatMarkdownImageFallback,
  ChatMarkdownVideo,
  MarkdownLinkContext,
  markdownDestination,
  markdownImageCopy,
  resolvePanelFilePath,
  threadPanelRoot,
} from "./chat/ChatMarkdownMedia";
import { MarkdownExternalLinkContent, markdownLinkIcon } from "./chat/MarkdownExternalLink";
import { MarkdownFileLink } from "./chat/MarkdownFileLink";
import { canUseMarkdownFileShellActions } from "./chat/MarkdownFileLink.logic";
import { rehypeChipPunctuation } from "./chat/markdownChipPunctuation";
import { handleMarkdownFragmentClick, rehypeHeadingIds } from "./chat/markdownFragments";
import { rehypeTextDirection } from "./chat/markdownTextDirection";
import { markdownUrlTransform } from "./chat/markdownUrlTransform";
import { hastHasText, hastPlainTextDeep, plainHastText } from "./chat/markdownHast.logic";
import {
  extractCodeBlock,
  extractFenceLanguage,
  extractFenceTitle,
  extractPreCodeMeta,
  isClosedCodeFence,
  isPlainTextFence,
  nodeToPlainText,
} from "./chat/MarkdownCodeBlock.logic";
import { reportMarkdownActionFailure } from "./chat/markdownActionFailure";
import { msg, T, useMessages, useGT } from "gt-react";

const isAssetNotFoundError = Schema.is(AssetWorkspaceAssetNotFoundError);

interface ChatMarkdownProps {
  renderInsights?: boolean;
  previewMarkdownFences?: boolean;
  /** Compact markdown transforms remove blocks before rendering inside a label. */
  inline?: boolean;
  text: string;
  cwd: string | undefined;
  /**
   * Groups of folders the agent's files can be in, searched in order, each the latest first: where
   * it worked before writing `text`, then its delegates' worktrees. `git` holds the folders
   * `git -C` named, tried only once the workspace has no file for the link. Read when a link opens.
   */
  agentDirectories?:
    | (() => {
        readonly worked: ReadonlyArray<AgentDirectoryGroup>;
        readonly git?: AgentDirectoryGroup;
      })
    | undefined;
  threadRef?: ScopedThreadRef | undefined;
  pullRequestPanelRef?: ScopedThreadRef | undefined;
  projectId?: ProjectId | undefined;
  environmentId?: EnvironmentId | undefined;
  onTaskListChange?: ((input: { markerOffset: number; checked: boolean }) => void) | undefined;
  isStreaming?: boolean;
  /** Set false to skip the streaming fade for blocks present at mount, such as a
      live thought expanded mid-stream. */
  fadeInitialBlocks?: boolean;
  /** Identifies a reply to keep its blocks on completion and avoid replaying the fade on remount. */
  streamingId?: string | undefined;
  skills?: ReadonlyArray<ProviderMentionSkill>;
  className?: string;
  lineBreaks?: boolean;
  parseRawHtml?: boolean;
  onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  onRunShellCommand?: ((command: string) => void) | undefined;
  imageBaseDir?: string | undefined;
  /** Sizes the server read for this message's local images; placeholders take them before loading. */
  mediaSizes?: OrchestrationV2MessageMediaSizes | undefined;
  workspaceMutationId?: string | null | undefined;
  onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  /** Keep one list per configuration (a module constant): it keys the shared parse cache. */
  extraRemarkPlugins?: NonNullable<ReactMarkdownOptions["remarkPlugins"]>;
  /** Keep one list per configuration (a module constant): it keys the shared parse cache. */
  extraRehypePlugins?: NonNullable<ReactMarkdownOptions["rehypePlugins"]>;
  renderContextReference?: ((reference: ChatMarkdownContextReference) => ReactNode) | undefined;
  /** Issue and PR paths belong to the author. Only the forge's media uses the checkout credentials. */
  sourceControlContent?: boolean | undefined;
  /** The change request's repository, when it can differ from the checkout at `cwd`. */
  sourceControlMediaRepository?: string | undefined;
  sourceControlMediaHost?: string | undefined;
  headingLevelOffset?: number | undefined;
  /** Set false for text a user wrote, which shows TeX as typed even with Render math on. */
  math?: boolean | undefined;
  /** Set false for forge text, which reads `\(…\)` and `\[…\]` as escaped brackets. */
  texDelimiters?: boolean | undefined;
}

export interface ChatMarkdownContextReference {
  kind: string;
  contextId: string;
  label: string;
}

const EMPTY_MARKDOWN_SKILLS: ReadonlyArray<ProviderMentionSkill> = [];
const EMPTY_REMARK_PLUGINS: NonNullable<ReactMarkdownOptions["remarkPlugins"]> = [];
const EMPTY_REHYPE_PLUGINS: NonNullable<ReactMarkdownOptions["rehypePlugins"]> = [];
const shownStreamingIds = new Set<string>();

const ARTIFACT_TEMPLATE_ICON_BY_KIND = {
  document: FileTextIcon,
  presentation: PresentationIcon,
  spreadsheet: TableIcon,
  site: GlobeIcon,
  "google-docs": FileTextIcon,
  "google-slides": PresentationIcon,
  "google-sheets": TableIcon,
  image: ImageIcon,
  email: MailIcon,
  slack: MessageSquareIcon,
} satisfies Record<CodexArtifactTemplateKind, IconComponent>;

function CodexArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const Icon = ARTIFACT_TEMPLATE_ICON_BY_KIND[props.template.artifactKind];
  const presentationLabel = codexArtifactTemplatePresentationLabel(
    props.template.artifactKind,
    messages,
  );

  return (
    <div
      role="group"
      aria-label={gt`${{ name: props.template.displayName }} template`}
      dir={textDirection(props.template.displayName)}
      data-chat-markdown-artifact-template
      className="my-[0.65rem] flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-card/60 px-3 py-2.5 text-foreground shadow-xs"
      data-artifact-kind={props.template.artifactKind}
      data-markdown-copy={`${props.template.displayName} (${presentationLabel})\n\n`}
      data-skill-name={props.template.skillName}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground shadow-xs">
          <Icon aria-hidden className="size-5" />
        </span>

        <div className="min-w-0">
          <div dir="auto" className="truncate text-sm font-medium text-foreground">
            {props.template.displayName}
          </div>
          <div className="text-xs text-muted-foreground">{presentationLabel}</div>
        </div>
      </div>
      {props.onUse ? (
        <Button
          data-thread-find-ignore
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => props.onUse?.(props.template)}
        >
          <T>Use template</T>
        </Button>
      ) : null}
    </div>
  );
}

function orderedListGutterStyle(
  itemValues: ReadonlyArray<unknown>,
  start: unknown,
): { "--list-gutter": string } | undefined {
  const parsedStart = Number.parseInt(String(start ?? 1), 10);
  let number = Number.isNaN(parsedStart) ? 1 : parsedStart;
  let markerWidth = String(number).length;
  for (const value of itemValues) {
    const written = Number.parseInt(String(value ?? ""), 10);
    if (!Number.isNaN(written)) number = written;
    markerWidth = Math.max(markerWidth, String(number).length);
    number += 1;
  }
  if (markerWidth <= 1) return undefined;
  return { "--list-gutter": `${markerWidth + 2}ch` };
}

const GITHUB_ALERT_PRESENTATIONS: Record<
  string,
  { label: string; Icon: typeof InfoIcon; borderClassName: string; titleClassName: string }
> = {
  insight: {
    label: msg("Insight"),
    Icon: StarIcon,
    borderClassName: "border-info",
    titleClassName: "text-info",
  },
  note: {
    label: msg("Note"),
    Icon: InfoIcon,
    borderClassName: "border-blue-500/70",
    titleClassName: "text-blue-600 dark:text-blue-400",
  },
  tip: {
    label: msg("Tip"),
    Icon: LightbulbIcon,
    borderClassName: "border-emerald-500/70",
    titleClassName: "text-emerald-600 dark:text-emerald-400",
  },
  important: {
    label: msg("Important"),
    Icon: MessageSquareWarningIcon,
    borderClassName: "border-purple-500/70",
    titleClassName: "text-purple-600 dark:text-purple-400",
  },
  warning: {
    label: msg("Warning"),
    Icon: TriangleAlertIcon,
    borderClassName: "border-amber-500/70",
    titleClassName: "text-amber-600 dark:text-amber-500",
  },
  caution: {
    label: msg("Caution"),
    Icon: OctagonAlertIcon,
    borderClassName: "border-red-500/70",
    titleClassName: "text-red-600 dark:text-red-400",
  },
};

const CHAT_MARKDOWN_RENDER_REHYPE_PLUGINS = [
  ...CHAT_MARKDOWN_REHYPE_PLUGINS,
  rehypeHeadingIds,
  rehypeTextDirection,
  rehypeChipPunctuation,
] satisfies NonNullable<ReactMarkdownOptions["rehypePlugins"]>;

const CHAT_MARKDOWN_LITERAL_HTML_REHYPE_PLUGINS = [
  rehypeHeadingIds,
  rehypeTextDirection,
  rehypeChipPunctuation,
] satisfies NonNullable<ReactMarkdownOptions["rehypePlugins"]>;

function parseChatThreadLinkHref(href: string, environmentId: EnvironmentId | null) {
  if (!/^https?:/i.test(href)) return parseThreadLinkHref(href);
  const origins = [window.location.origin];
  const server = environmentId && readPreparedConnection(environmentId)?.httpBaseUrl;
  if (server) origins.push(server);
  return parseThreadLinkHref(
    href,
    threadChipOrigins(href, origins, (id) => readPreparedConnection(id) !== null),
  );
}

const NO_MARKDOWN_EDITORS: ReadonlyArray<EditorId> = [];

type MarkdownServerConfigFields = ReturnType<typeof markdownServerConfigFields>;

/** The server config fields markdown reads. */
function markdownServerConfigFields(config: ServerConfig | null, serverBrowser: boolean) {
  return {
    pullRequestsEnabled: config != null,
    issuesEnabled: config?.environment.capabilities.issues === true,
    serverBrowser,
    hostOS: config?.environment.platform.os,
    windowsDrivePaths: config?.environment.capabilities.windowsDrivePaths,
    homeDirectory: config?.homeDirectory,
    availableEditors: config?.availableEditors ?? NO_MARKDOWN_EDITORS,
    revealInFileManager:
      config?.shellRevealInFileManager === true && config.availableEditors.includes("file-manager")
        ? (config.shellRevealInFileManagerKind ?? config.environment.platform.os)
        : undefined,
  };
}

function markdownServerConfigFieldsEqual(
  previous: MarkdownServerConfigFields,
  next: MarkdownServerConfigFields,
): boolean {
  return (
    previous.pullRequestsEnabled === next.pullRequestsEnabled &&
    previous.issuesEnabled === next.issuesEnabled &&
    previous.serverBrowser === next.serverBrowser &&
    previous.hostOS === next.hostOS &&
    previous.windowsDrivePaths === next.windowsDrivePaths &&
    previous.homeDirectory === next.homeDirectory &&
    previous.revealInFileManager === next.revealInFileManager &&
    previous.availableEditors.length === next.availableEditors.length &&
    previous.availableEditors.every((editor, index) => editor === next.availableEditors[index])
  );
}

// The config object changes with every provider status push and snapshot. The
// atom keeps its previous value while the fields markdown reads are equal, so
// those pushes don't re-render every visible reply.
const markdownServerConfigFieldsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    const next = markdownServerConfigFields(
      get(serverEnvironment.configValueAtom(environmentId)),
      environmentId !== null && get(environmentServerConfigsAtom).has(environmentId),
    );
    const previous = Option.getOrNull(get.self<MarkdownServerConfigFields>());
    return previous !== null && markdownServerConfigFieldsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("markdown-server-config-fields")),
);

interface BlockFileLinkSources {
  readonly hrefs: ReadonlyArray<string>;
  readonly spans: ReadonlyArray<string>;
}

interface PrefixFileLinkSources {
  readonly hrefs: ReadonlySet<string>;
  readonly spans: ReadonlySet<string>;
  readonly key: string;
}

interface PrefixTextFlags {
  readonly hasInsight: boolean;
  readonly mayHaveIssueLink: boolean;
}

const EMPTY_STRINGS: ReadonlyArray<string> = [];
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_PREFIX_FILE_LINK_SOURCES: PrefixFileLinkSources = {
  hrefs: EMPTY_STRING_SET,
  spans: EMPTY_STRING_SET,
  key: "[[],[]]",
};
const EMPTY_PREFIX_TEXT_FLAGS: PrefixTextFlags = {
  hasInsight: false,
  mayHaveIssueLink: false,
};

function blockFileLinkSources(
  text: string,
  cwd: string | undefined,
  imageBaseDir: string | undefined,
  homeDirectory: string | undefined,
): BlockFileLinkSources {
  const rawHrefs = extractMarkdownLinkHrefs(
    renderCodexInlineDirectivesAsMarkdown(text, { gfm: true }),
  );
  const hrefs =
    rawHrefs.length === 0
      ? EMPTY_STRINGS
      : rawHrefs
          .filter((href) => !parseComposerContextHref(href))
          .map((href) =>
            encodeMarkdownLinkBoundaryWhitespace(decodeMarkdownLinkEscapes(href), true),
          )
          .map(normalizeMarkdownLinkHrefKey)
          .filter((href) =>
            resolveMarkdownFileLinkMeta(href, cwd, imageBaseDir ?? cwd, homeDirectory),
          );
  const rawSpans = extractInlineCodeSpans(text);
  const spans =
    rawSpans.length === 0
      ? EMPTY_STRINGS
      : rawSpans.filter((span) =>
          resolveInlineCodeFileLinkMeta(span, cwd, imageBaseDir ?? cwd, homeDirectory),
        );
  return { hrefs, spans };
}

// Links and code spans never cross blocks: a streamed reply rescans only its open last block.
const MAX_CACHED_BLOCK_CHARS = 2_000_000;
const finishedBlockFileLinkSourcesByConfig = new Map<string, Map<string, BlockFileLinkSources>>();
let cachedBlockChars = 0;

// Finished prefix arrays keep identity across ticks until a block closes, so prefix aggregates
// are looked up in O(1) and GC'd automatically once a checkpoint is superseded.
const prefixFileLinkSourcesByBlocks = new WeakMap<
  ReadonlyArray<string>,
  Map<string, PrefixFileLinkSources>
>();
const prefixTextFlagsByBlocks = new WeakMap<ReadonlyArray<string>, PrefixTextFlags>();

function getPrefixTextFlags(finishedBlocks: ReadonlyArray<string>): PrefixTextFlags {
  if (finishedBlocks.length === 0) return EMPTY_PREFIX_TEXT_FLAGS;
  const cached = prefixTextFlagsByBlocks.get(finishedBlocks);
  if (cached !== undefined) return cached;
  let hasInsight = false;
  let mayHaveIssueLink = false;
  for (let index = 0; index < finishedBlocks.length; index += 1) {
    const block = finishedBlocks[index]!;
    if (!hasInsight && block.includes("★ Insight")) hasInsight = true;
    if (!mayHaveIssueLink && mayContainStandaloneIssueLink(block)) mayHaveIssueLink = true;
    if (hasInsight && mayHaveIssueLink) break;
  }
  const flags: PrefixTextFlags = { hasInsight, mayHaveIssueLink };
  prefixTextFlagsByBlocks.set(finishedBlocks, flags);
  return flags;
}

function getPrefixFileLinkSources(
  finishedBlocks: ReadonlyArray<string>,
  config: string,
  cwd: string | undefined,
  imageBaseDir: string | undefined,
  homeDirectory: string | undefined,
): PrefixFileLinkSources {
  if (finishedBlocks.length === 0) return EMPTY_PREFIX_FILE_LINK_SOURCES;
  let byConfig = prefixFileLinkSourcesByBlocks.get(finishedBlocks);
  const cached = byConfig?.get(config);
  if (cached !== undefined) return cached;

  let configCache = finishedBlockFileLinkSourcesByConfig.get(config);
  const hrefs = new Set<string>();
  const spans = new Set<string>();
  for (let index = 0; index < finishedBlocks.length; index += 1) {
    const block = finishedBlocks[index]!;
    let sources = configCache?.get(block);
    if (!sources) {
      sources = blockFileLinkSources(block, cwd, imageBaseDir, homeDirectory);
      if (cachedBlockChars + block.length > MAX_CACHED_BLOCK_CHARS) {
        finishedBlockFileLinkSourcesByConfig.clear();
        configCache = undefined;
        cachedBlockChars = 0;
      }
      if (configCache === undefined) {
        configCache = new Map();
        finishedBlockFileLinkSourcesByConfig.set(config, configCache);
      }
      configCache.set(block, sources);
      cachedBlockChars += block.length;
    }
    for (const href of sources.hrefs) hrefs.add(href);
    for (const span of sources.spans) spans.add(span);
  }
  const entry: PrefixFileLinkSources = {
    hrefs,
    spans,
    key: JSON.stringify([[...hrefs], [...spans]]),
  };
  if (byConfig === undefined) {
    byConfig = new Map();
    prefixFileLinkSourcesByBlocks.set(finishedBlocks, byConfig);
  }
  byConfig.set(config, entry);
  return entry;
}

function fileLinkSourcesKey(
  text: string,
  cwd: string | undefined,
  imageBaseDir: string | undefined,
  homeDirectory: string | undefined,
  streamingBlocks: MarkdownStreamBlocks | null,
): string {
  if (!streamingBlocks) {
    const { hrefs, spans } = blockFileLinkSources(text, cwd, imageBaseDir, homeDirectory);
    return JSON.stringify([[...new Set(hrefs)], [...new Set(spans)]]);
  }
  const config = `${cwd ?? ""}\u0000${imageBaseDir ?? ""}\u0000${homeDirectory ?? ""}`;
  const prefix = getPrefixFileLinkSources(
    streamingBlocks.finished,
    config,
    cwd,
    imageBaseDir,
    homeDirectory,
  );
  // The tail block still grows; caching each of its prefixes would only fill the cache.
  const tailSources = blockFileLinkSources(streamingBlocks.tail, cwd, imageBaseDir, homeDirectory);
  let hasNewHref = false;
  for (let index = 0; index < tailSources.hrefs.length; index += 1) {
    if (!prefix.hrefs.has(tailSources.hrefs[index]!)) {
      hasNewHref = true;
      break;
    }
  }
  let hasNewSpan = false;
  for (let index = 0; index < tailSources.spans.length; index += 1) {
    if (!prefix.spans.has(tailSources.spans[index]!)) {
      hasNewSpan = true;
      break;
    }
  }
  if (!hasNewHref && !hasNewSpan) return prefix.key;
  let hrefList: ReadonlyArray<string>;
  if (hasNewHref) {
    const merged = new Set(prefix.hrefs);
    for (const href of tailSources.hrefs) merged.add(href);
    hrefList = [...merged];
  } else {
    hrefList = [...prefix.hrefs];
  }
  let spanList: ReadonlyArray<string>;
  if (hasNewSpan) {
    const merged = new Set(prefix.spans);
    for (const span of tailSources.spans) merged.add(span);
    spanList = [...merged];
  } else {
    spanList = [...prefix.spans];
  }
  return JSON.stringify([hrefList, spanList]);
}

function fileLinkParentSuffixesKey(
  sourcesKey: string,
  cwd: string | undefined,
  imageBaseDir: string | undefined,
  homeDirectory: string | undefined,
  windowsDrivePaths: boolean | undefined,
): string {
  const [hrefs, spans] = JSON.parse(sourcesKey) as [string[], string[]];
  const suffixes = buildFileLinkParentSuffixByPath([
    ...hrefs.flatMap(
      (href) =>
        resolveMarkdownFileLinkMeta(href, cwd, imageBaseDir ?? cwd, homeDirectory)?.filePath ?? [],
    ),
    // Inline `C:\x` that MarkdownCode keeps as code is not a chip, so it takes no part in naming.
    ...spans.flatMap((span) => {
      const meta = resolveInlineCodeFileLinkMeta(span, cwd, imageBaseDir ?? cwd, homeDirectory);
      return !meta || (windowsDrivePaths === false && isWindowsDrivePath(meta.filePath))
        ? []
        : [meta.filePath];
    }),
  ]);
  return JSON.stringify([...suffixes]);
}

function parseFileLinkParentSuffixes(key: string): ReadonlyMap<string, string> {
  return new Map(JSON.parse(key) as Array<[string, string]>);
}

function useChatMarkdownState(
  {
    text,
    inline = false,
    cwd,
    agentDirectories,
    threadRef,
    pullRequestPanelRef,
    projectId,
    environmentId: explicitEnvironmentId,
    onTaskListChange,
    isStreaming = false,
    previewMarkdownFences = false,
    skills = EMPTY_MARKDOWN_SKILLS,
    onUseArtifactTemplate,
    onRunShellCommand,
    imageBaseDir,
    mediaSizes,
    workspaceMutationId,
    onImageExpand,
    renderContextReference,
    headingLevelOffset = 0,
    sourceControlContent = false,
    sourceControlMediaRepository,
    math = true,
  }: ChatMarkdownProps,
  streamingBlocks: MarkdownStreamBlocks | null | undefined,
) {
  const messages = useMessages();
  const gt = useGT();
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const mediaRequestId = useRef(0);
  const mediaScopeKey = JSON.stringify([
    threadRef?.environmentId,
    threadRef?.threadId,
    explicitEnvironmentId,
    cwd,
    imageBaseDir,
  ]);
  // Tagged with the scope it was opened in: a request from the previous scope can
  // resolve before the layout cleanup below invalidates it, and must stay hidden.
  const [localMedia, setLocalMedia] = useState<{
    scope: string;
    preview: ExpandedImagePreview;
  } | null>(null);
  const localMediaPreview = localMedia?.scope === mediaScopeKey ? localMedia.preview : null;
  const closeLocalMediaPreview = () => setLocalMedia(null);
  const showExpandedMedia =
    onImageExpand ??
    ((preview: ExpandedImagePreview) => setLocalMedia({ scope: mediaScopeKey, preview }));
  const [renderedMediaScopeKey, setRenderedMediaScopeKey] = useState(mediaScopeKey);
  if (renderedMediaScopeKey !== mediaScopeKey) {
    setRenderedMediaScopeKey(mediaScopeKey);
    setLocalMedia(null);
  }
  // A layout cleanup runs in the commit that changes scope, so a request resolving
  // before paint cannot reach a parent onImageExpand either.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- layout cleanup invalidates media requests still loading for the old scope before paint
  useLayoutEffect(
    () => () => {
      mediaRequestId.current += 1;
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Leaving the scope invalidates media requests still loading for it.
    [mediaScopeKey],
  );
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const searchProjectEntries = useAtomQueryRunner(projectEnvironment.searchEntries, {
    reportFailure: false,
  });
  const getFilesystemMetadata = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const openFileLink = use(FileLinkOpenerContext);
  const pullRequestLinking = usePullRequestLinking(threadRef?.environmentId);
  const environmentId = threadRef?.environmentId ?? explicitEnvironmentId ?? null;
  const expandMedia = (preview: ExpandedImagePreview) => {
    if (!sourceControlContent) {
      showExpandedMedia(preview);
      return;
    }
    const requestId = ++mediaRequestId.current;
    void resolveMarkdownImageGallery(preview, {
      cwd,
      threadRef,
      environmentId: environmentId ?? undefined,
      sourceControlMedia: sourceControlContent,
      sourceControlMediaRepository,
      sourceControlMediaHost,
      httpBaseUrl:
        environmentId === null ? undefined : readPreparedConnection(environmentId)?.httpBaseUrl,
      createAssetUrl,
    }).then(
      (resolved) => {
        if (mediaRequestId.current === requestId) showExpandedMedia(resolved);
      },
      () => {
        if (mediaRequestId.current === requestId)
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Media unavailable`,
              description: gt`Reconnect to this environment and open the media again.`,
            }),
          );
      },
    );
  };
  const canOperateHost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const isClientHost = useAtomValue(clientHostEnvironmentAtom(environmentId));
  const remoteOpen = useRemoteOpenResolution(environmentId);
  const downloadFile = useFileDownload(environmentId);
  const copyFile = useFileCopy(environmentId);
  const canUseShellActions =
    canOperateHost &&
    canUseMarkdownFileShellActions(environmentId, remoteOpen.state.mode, remoteOpen.isResolved);
  const resolvePreview = async (source: string, resolveFilePath?: () => Promise<string>) =>
    resolveMarkdownMediaPreview({
      source,
      resolvedFilePath: await resolveFilePath?.(),
      cwd,
      threadRef,
      // Read at click time: a reconnect replaces the prepared connection, and
      // subscribing would hand every rendered markdown element a new context.
      httpBaseUrl:
        environmentId === null ? undefined : readPreparedConnection(environmentId)?.httpBaseUrl,
      createAssetUrl,
      onOpenFile: threadRef
        ? (path) =>
            useRightPanelStore
              .getState()
              .openFile(threadRef, resolvePanelFilePath(threadRef, projectPanelPath(path), cwd))
        : undefined,
    });
  const openMarkdownMedia = (
    clickedLink: Element,
    source: string,
    resolveFilePath?: () => Promise<string>,
  ) => {
    const requestId = ++mediaRequestId.current;
    void resolvePreview(source, resolveFilePath).then(
      (selected) => {
        if (selected && mediaRequestId.current === requestId) {
          expandMedia(
            selected.type !== "video"
              ? markdownImageGallery(clickedLink, selected)
              : { images: [selected], index: 0 },
          );
        }
      },
      (error: unknown) => {
        if (mediaRequestId.current !== requestId) return;
        let description =
          thrownErrorMessage(error, messages) ??
          gt`The file could not be loaded. It may have been moved or deleted.`;
        if (
          isAssetNotFoundError(error) &&
          error.resource._tag === "media-file" &&
          environmentId !== null
        ) {
          // The connection may resolve while the media lookup is pending.
          const target = readPreparedConnection(environmentId)?.target ?? null;
          if (
            target !== null &&
            resolveRemoteOpenState({
              target,
              routes: [],
              remoteOpenTargets: undefined,
              isDesktopRenderer: window.desktopBridge !== undefined,
              hostEnvironmentId: appAtomRegistry.get(hostEnvironmentIdAtom),
            }).mode !== "local-exec"
          ) {
            description = gt`The file was not found on ${{ machine: target.label }} at ${{ path: error.checkedPath ?? error.resource.path }}.`;
          }
        }
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Media unavailable`,
            description,
          }),
        );
      },
    );
  };
  const {
    pullRequestsEnabled,
    issuesEnabled,
    availableEditors,
    revealInFileManager,
    hostOS,
    serverBrowser,
    windowsDrivePaths,
    homeDirectory,
  } = useAtomValue(markdownServerConfigFieldsAtom(environmentId));
  const canPreviewFiles =
    threadRef !== undefined &&
    canOperatePreview &&
    (isPreviewSupportedInRuntime() || serverBrowser);
  const revealInFileManagerLabel =
    revealInFileManager === undefined
      ? undefined
      : revealInFileManager === "finder" ||
          revealInFileManager === "file-explorer" ||
          revealInFileManager === "files"
        ? revealInFileExplorerLabelForKind(revealInFileManager, messages)
        : revealInFileExplorerLabelForOs(revealInFileManager, messages);
  const projects = useProjects();
  const repositoryIdentity = useThreadRepositoryIdentity(threadRef ?? null);
  const issueProjects = projects.filter((project) => project.environmentId === environmentId);
  const resolvedStreamingBlocks =
    streamingBlocks !== undefined
      ? streamingBlocks
      : isStreaming
        ? splitMarkdownStreamBlocks(text)
        : null;
  // Only text naming a standalone tracker asks for its bindings, whose read probes the tracker.
  const hasStandaloneIssueLink =
    issuesEnabled &&
    environmentId !== null &&
    (resolvedStreamingBlocks !== null
      ? getPrefixTextFlags(resolvedStreamingBlocks.finished).mayHaveIssueLink ||
        mayContainStandaloneIssueLink(resolvedStreamingBlocks.tail)
      : mayContainStandaloneIssueLink(text));
  const issueTrackers =
    useEnvironmentQuery(
      hasStandaloneIssueLink && environmentId !== null
        ? issueTrackerEnvironment.connections({ environmentId, input: {} })
        : null,
    ).data ?? undefined;
  const [preferredEditor] = usePreferredEditor(availableEditors);
  const preferredEditorMenuLabel = openInEditorMenuLabel(preferredEditor, messages);
  const openInPreferredEditor = useOpenInPreferredEditor(environmentId, availableEditors, cwd);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, {
    reportFailure: false,
  });
  const revealFileInFileManager = (filePath: string) => {
    if (environmentId === null) {
      return Promise.resolve(
        AsyncResult.failure<void, PreferredEditorEnvironmentRequiredError>(
          Cause.fail(new PreferredEditorEnvironmentRequiredError({ targetPath: filePath })),
        ),
      );
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return Promise.resolve(
        AsyncResult.failure<void, Error>(
          Cause.fail(new Error(gt`This connection cannot reveal files on this environment.`)),
        ),
      );
    }
    return openInEditor({
      environmentId,
      input: {
        cwd: filePath,
        editor: "file-manager",
        reveal: true,
        acceptRevealTargetMissing: true,
        acceptNoDesktopSession: true,
      },
    });
  };
  const handleCopy = (event: ReactClipboardEvent<HTMLElement>) => {
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (!selection || selection.isCollapsed || !event.clipboardData) return;
    const payload = chatMarkdownClipboardPayload(selection);
    if (!payload) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", payload.text);
    const fragment = event.clipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME);
    event.clipboardData.setData(
      "text/html",
      fragment
        ? encodeComposerContextClipboardHtml(payload.text, fragment, payload.html)
        : payload.html,
    );
  };
  const openChangeRequestLink = useOpenChangeRequestLink(threadRef, pullRequestPanelRef, projectId);
  const startDeferredLinkOpen = () =>
    startDeferredChangeRequestLinkOpen(pullRequestPanelRef ?? threadRef);
  const openIssueLink = useOpenIssueLink(threadRef, pullRequestPanelRef);
  const openDeferredMarkdownLink = useOpenLink(threadRef);
  const openInSystemBrowser = useOpenInSystemBrowser();
  const openExternalLink = (href: string) =>
    openInSystemBrowser(href, threadRef, environmentId).catch((cause: unknown) => {
      reportMarkdownActionFailure({ operation: "open-link-external", target: href }, cause);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open in browser`,
          description: thrownErrorMessage(cause, messages) ?? gt`An error occurred.`,
        }),
      );
    });
  const linkTargetPreference = useClientSettings((settings) => settings.browserLinkTarget);
  const mathEnabled = useClientSettings((settings) => settings.mathRenderingEnabled) && math;
  // Keyed by the file links found, not the text, so streamed text that adds none keeps the
  // renderer context, and every block reading it, unchanged.
  const fileLinksKey = sourceControlContent
    ? EMPTY_PREFIX_FILE_LINK_SOURCES.key
    : // oxlint-disable-next-line typescript/no-unnecessary-template-expression -- The React Compiler memoizes these maps on a primitive key.
      `${fileLinkSourcesKey(text, cwd, imageBaseDir, homeDirectory, resolvedStreamingBlocks)}`;
  // oxlint-disable-next-line typescript/no-unnecessary-template-expression -- The React Compiler can reuse the map until a shown suffix changes.
  const parentSuffixesKey = `${fileLinkParentSuffixesKey(fileLinksKey, cwd, imageBaseDir, homeDirectory, windowsDrivePaths)}`;
  const fileLinkParentSuffixByPath = parseFileLinkParentSuffixes(parentSuffixesKey);
  const resolveThreadPullRequest = (
    href: string,
  ): (ThreadPullRequestKey & { readonly url: string }) | null => {
    if (
      threadRef === undefined ||
      readThreadShell(threadRef) === null ||
      !pullRequestLinking.canLink(href)
    )
      return null;
    const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
    return parsed === undefined ? null : { ...parsed, url: href };
  };
  const linkedThreadPullRequestFor = (href: string) => {
    if (threadRef === undefined || !pullRequestLinking.isLinked(readThreadShell(threadRef), href))
      return null;
    const parsed = sourceControlClients.parseChangeRequestUrl(href)?.link;
    return parsed === undefined ? null : { ...parsed, url: href };
  };
  const updateThreadPullRequestLink = async (href: string, linked: boolean) => {
    if (threadRef === undefined || (!linked && linkedThreadPullRequestFor(href) === null)) return;
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
    await pullRequestLinking.changeLink(threadRef, href, linked);
  };
  const openExternalLinkInPreview = (url: string) => {
    if (!threadRef || !canOperatePreview) {
      return Promise.resolve(
        AsyncResult.failure<void, BrowserPreviewUnavailableError>(
          Cause.fail(
            new BrowserPreviewUnavailableError({
              message: gt`Preview access is unavailable for this client.`,
            }),
          ),
        ),
      );
    }
    return openUrlInPreview({ threadRef, url, openPreview }).then((result) => {
      if (result._tag === "Success") recordVisitForThread(threadRef, url);
      else if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        if (isBrowserSettingsReadError(error)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Unable to open link in browser`,
              description: error.message,
            }),
          );
        }
      }
      return result;
    });
  };
  const openMarkdownFileInPreview = (path: string) => {
    const preparedConnection = threadRef ? readPreparedConnection(threadRef.environmentId) : null;
    if (!threadRef || !canOperatePreview || preparedConnection === null) {
      return Promise.resolve(
        AsyncResult.failure<void, BrowserPreviewUnavailableError>(
          Cause.fail(
            new BrowserPreviewUnavailableError({
              message: gt`Environment is not connected.`,
            }),
          ),
        ),
      );
    }
    return openFileInPreview({
      threadRef,
      filePath: path,
      workspaceRoot: cwd,
      httpBaseUrl: preparedConnection.httpBaseUrl,
      createAssetUrl,
      openPreview,
    });
  };
  const findWorkspaceFileMatch = async (fileLinkMeta: MarkdownFileLinkMeta) => {
    const workspaceRelativePath = fileLinkMeta.workspaceLookupPath;
    if (
      !workspaceRelativePath ||
      !cwd ||
      environmentId === null ||
      !readEnvironmentScope(environmentId, AuthFilesystemReadScope)
    ) {
      return null;
    }
    // A `./` path names its file exactly: never searched for, but an agent's folder can have it.
    const exactPath = workspaceRelativePath.replace(/^(?:\.[\\/]+)+/, "");
    if (workspaceLinkLookupQuery(exactPath, cwd) === null) return null;
    const basenameLookup = needsWorkspaceBasenameLookup(workspaceRelativePath);
    // Search can be truncated or still scanning, so it cannot rule out the literal
    // path. A path with a folder opens as written whenever it exists.
    if (!basenameLookup) {
      const metadata = await getFilesystemMetadata({
        environmentId,
        input: { paths: [resolveWorkspaceFilePath(exactPath, cwd)] },
      });
      if (metadata._tag !== "Success" || metadata.value.entries[0] !== null) return null;
    }
    const searchRoot = async (root: string) => {
      const rootQuery = workspaceLinkLookupQuery(workspaceRelativePath, root);
      if (rootQuery === null) return { root, entries: [] };
      const result = await searchProjectEntries({
        environmentId,
        input: {
          cwd: root,
          query: rootQuery,
          limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          kind: "file",
        },
      });
      return { root, entries: result._tag === "Success" ? result.value.entries : [] };
    };
    const own = await searchRoot(cwd);
    const ownMatch = pickWorkspaceLinkMatch(workspaceRelativePath, cwd, own.entries);
    if (ownMatch !== null) return ownMatch;
    const threadProjectId = threadRef ? readThreadShell(threadRef)?.projectId : undefined;
    const otherRoots = projects.flatMap((project) =>
      project.environmentId === environmentId &&
      project.id !== threadProjectId &&
      project.workspaceRoot !== cwd
        ? [project.workspaceRoot]
        : [],
    );
    let projectSearches: ReadonlyArray<typeof own> = [];
    const caseInsensitiveMatch = () =>
      pickCaseInsensitiveLinkMatch(workspaceRelativePath, own, projectSearches);
    if (otherRoots.length === 0 && !agentDirectories) return caseInsensitiveMatch();
    // Another project's file never replaces a thread-local file the search missed.
    if (basenameLookup) {
      const metadata = await getFilesystemMetadata({
        environmentId,
        input: { paths: [resolveWorkspaceFilePath(workspaceRelativePath, cwd)] },
      });
      if (metadata._tag !== "Success" || metadata.value.entries[0] !== null) return null;
    }
    if (otherRoots.length > 0) {
      projectSearches = await Promise.all(otherRoots.map(searchRoot));
      const projectMatch = pickProjectLinkMatch(workspaceRelativePath, [own, ...projectSearches]);
      if (projectMatch !== null) return projectMatch;
    }
    if (!agentDirectories) return caseInsensitiveMatch();
    // An unresolved project lookup falls back to the agent's working directories.
    const directories = agentDirectories();
    const beyondWorkspace = (group: AgentDirectoryGroup) => () =>
      Promise.resolve()
        .then(group)
        .then(
          (roots) => roots.filter((root) => root !== cwd),
          () => [],
        );
    const literalFile = async (roots: ReadonlyArray<string>) => {
      const paths = roots.map((root) => resolveWorkspaceFilePath(exactPath, root));
      const metadata = await getFilesystemMetadata({ environmentId, input: { paths } });
      if (metadata._tag !== "Success") return null;
      return paths.find((_, index) => metadata.value.entries[index]?.kind === "file") ?? null;
    };
    const findIn = (groups: ReadonlyArray<AgentDirectoryGroup>) =>
      findAgentReplyFile(
        workspaceRelativePath,
        groups.map(beyondWorkspace),
        literalFile,
        searchRoot,
      );
    return (
      (await findIn(directories.worked)) ??
      caseInsensitiveMatch() ??
      (directories.git ? findIn([directories.git]) : null)
    );
  };
  const openFileInPanel = (
    fileLinkMeta: MarkdownFileLinkMeta,
    panelPath: string,
    isDirectory: boolean,
  ) => {
    if (!threadRef) return;
    if (isDirectory) {
      useRightPanelStore
        .getState()
        .openFile(threadRef, resolvePanelFilePath(threadRef, panelPath, cwd));
      return;
    }
    const openAt = (path: string) =>
      openFileLink(threadRef, resolvePanelFilePath(threadRef, path, cwd), fileLinkMeta.line);
    if (
      fileLinkMeta.workspaceLookupPath === null ||
      !cwd ||
      workspaceLinkLookupQuery(panelPath, cwd) === null
    ) {
      openAt(panelPath);
      return;
    }
    // Anything the user opens in this panel meanwhile, such as a file from the picker, wins.
    const userActionRevision = useRightPanelStore.getState().markUserAction(threadRef);
    const openPanel = startPanelOpen();
    void (async () => {
      const match = await findWorkspaceFileMatch(fileLinkMeta);
      if (useRightPanelStore.getState().getUserActionRevision(threadRef) !== userActionRevision) {
        return;
      }
      openPanel(() => openAt(match === null ? panelPath : projectPanelPath(match)));
    })();
  };
  const resolveOpenInDiff = (fileLinkMeta: MarkdownFileLinkMeta) => {
    const linkPath = fileLinkMeta.workspaceRelativePath;
    if (!threadRef || linkPath === null || !cwd || cwd !== threadPanelRoot(threadRef)) return null;
    const found = findLatestTurnChangingFile(readThreadCheckpointSummaries(threadRef), linkPath);
    if (found === null) return null;
    return () => {
      useDiffPanelStore.getState().selectTurn(threadRef, found.summary.runId, found.path);
      useRightPanelStore.getState().open(threadRef, "diff");
    };
  };
  const fileLinkChip = (
    fileLinkMeta: MarkdownFileLinkMeta,
    copyMarkdown: string,
    mediaSource?: string,
    linkLabel?: ReactNode,
  ) => {
    const resolveHostPath = () =>
      resolveMarkdownFileHostPath({
        meta: fileLinkMeta,
        cwd,
        findWorkspaceMatch: () => findWorkspaceFileMatch(fileLinkMeta),
      });
    const appIcon = appLinkIcon(fileLinkMeta.filePath, hostOS);
    const isAppBundle = hostOS === "darwin" && fileLinkMeta.filePath.endsWith(".app");
    const canOpenApp =
      environmentId !== null &&
      isAppBundle &&
      isClientHost &&
      canOperateHost &&
      availableEditors.includes("file-manager");
    const mediaPath = mediaSource ?? fileLinkMeta.filePath;
    const resolveMediaPath = async () => (await resolveHostPath()).absolutePath;
    const mediaType = mediaMimeTypeFromExtension(
      fileLinkMeta.basename.slice(fileLinkMeta.basename.lastIndexOf(".")),
    );
    const canPreviewMedia = mediaType !== null;
    const panelPath =
      fileLinkMeta.workspaceRelativePath !== null
        ? projectPanelPath(fileLinkMeta.workspaceRelativePath)
        : !canPreviewMedia && isHostPath(fileLinkMeta.filePath)
          ? fileLinkMeta.filePath
          : null;

    return (
      <MarkdownFileLink
        environmentId={environmentId}
        href={fileLinkMeta.targetPath}
        targetPath={fileLinkMeta.targetPath}
        iconPath={
          appIcon && cwd
            ? resolveWorkspaceFilePath(fileLinkMeta.filePath, cwd)
            : fileLinkMeta.filePath
        }
        appIcon={appIcon}
        workspaceRelativePath={fileLinkMeta.workspaceRelativePath}
        panelPath={isAppBundle ? null : panelPath}
        label={fileLinkLabel(
          {
            path: fileLinkMeta.filePath,
            ...(fileLinkMeta.line !== undefined ? { line: fileLinkMeta.line } : {}),
            ...(fileLinkMeta.column !== undefined ? { column: fileLinkMeta.column } : {}),
            ...(fileLinkMeta.endLine !== undefined ? { endLine: fileLinkMeta.endLine } : {}),
          },
          fileLinkParentSuffixByPath,
        )}
        copyMarkdown={copyMarkdown}
        theme={resolvedTheme}
        threadRef={threadRef}
        onOpen={
          canOpenApp
            ? async () =>
                openInEditor({
                  environmentId,
                  input: { cwd: (await resolveHostPath()).absolutePath, editor: "file-manager" },
                })
            : canUseShellActions
              ? async () =>
                  openInPreferredEditor(
                    markdownFileEditorTarget(fileLinkMeta, await resolveHostPath()),
                  )
              : undefined
        }
        resolveDragPath={async () =>
          resolveLiteralFilePath((await resolveHostPath()).absolutePath, cwd ?? "")
        }
        resolveCopyPaths={async () =>
          markdownFileCopyPaths(fileLinkMeta, await resolveHostPath(), cwd)
        }
        onOpenInPanel={(path, isDirectory) => openFileInPanel(fileLinkMeta, path, isDirectory)}
        resolveOpenInDiff={() => resolveOpenInDiff(fileLinkMeta)}
        onOpenMedia={
          threadRef && canPreviewMedia
            ? (link) => openMarkdownMedia(link, mediaPath, resolveMediaPath)
            : undefined
        }
        galleryImage={
          threadRef && mediaType?.startsWith("image/") && fileLinkMeta.line === undefined
            ? {
                name: fileLinkMeta.basename,
                src: null,
                load: () => resolvePreview(mediaPath, resolveMediaPath),
              }
            : undefined
        }
        openInEditorMenuLabel={canOpenApp ? gt`Open app` : preferredEditorMenuLabel}
        onReveal={
          canUseShellActions && revealInFileManagerLabel !== undefined
            ? async () => revealFileInFileManager((await resolveHostPath()).absolutePath)
            : undefined
        }
        revealLabel={revealInFileManagerLabel}
        onDownload={
          downloadFile && cwd && !isAppBundle
            ? () =>
                downloadFile(
                  cwd,
                  resolveHostPath().then(({ absolutePath }) => absolutePath),
                )
            : undefined
        }
        onCopyFile={
          copyFile && cwd && !isAppBundle
            ? () =>
                copyFile(
                  cwd,
                  resolveHostPath().then(({ absolutePath }) => absolutePath),
                )
            : undefined
        }
        onOpenInBrowser={
          canPreviewFiles && isBrowserPreviewFile(fileLinkMeta.filePath)
            ? () => openMarkdownFileInPreview(fileLinkMeta.filePath)
            : undefined
        }
      >
        {linkLabel}
      </MarkdownFileLink>
    );
  };

  const componentState = {
    agentDirectories,
    canOperateHost,
    canOperatePreview,
    cwd,
    diffThemeName,
    environmentId,
    expandMedia,
    fileLinkChip,
    sourceControlContent,
    sourceControlMediaRepository,
    sourceControlMediaHost,
    renderContextReference,
    headingLevelOffset,
    homeDirectory,
    imageBaseDir,
    mediaSizes,
    workspaceMutationId,
    inline,
    mathEnabled,
    isStreaming,
    previewMarkdownFences,
    linkTargetPreference,
    onTaskListChange,
    onUseArtifactTemplate,
    onRunShellCommand,
    openChangeRequestLink,
    startDeferredLinkOpen,
    openIssueLink,
    openDeferredMarkdownLink,
    openExternalLink,
    openExternalLinkInPreview,
    openMarkdownMedia,
    projectId,
    projects,
    issueProjects,
    issueTrackers,
    linkedThreadPullRequestFor,
    repositoryIdentity,
    resolveThreadPullRequest,
    resolvedTheme,
    pullRequestsEnabled,
    issuesEnabled,
    skills,
    threadRef,
    updateThreadPullRequestLink,
    windowsDrivePaths,
  };
  return {
    componentState,
    handleCopy,
    localMediaPreview,
    closeLocalMediaPreview,
  };
}

const ChatMarkdownRendererContext = React.createContext<
  ReturnType<typeof useChatMarkdownState>["componentState"]
>(null!);

// The markdown source changes on every streamed delta. Only the renderers that
// slice it by node offset read it, so it sits apart from the renderer context.
const ChatMarkdownTextContext = React.createContext("");
// Bumps only when a reused pre-parsed tree (e.g. FileMarkdownPreview) updates authored link syntax.
const ChatMarkdownLinkRevisionContext = React.createContext(0);

// Native word selection stops at spaces, dots and hyphens, so a double-click takes the whole snippet.
function selectInlineCode(event: ReactMouseEvent<HTMLElement>) {
  const code = (event.target as Element).closest("code[data-inline-code]");
  if (code) event.currentTarget.ownerDocument.getSelection()?.selectAllChildren(code);
}

function markdownHeadingRenderer(level: 1 | 2 | 3 | 4 | 5 | 6) {
  const Tag = `h${level}` as const;
  return function MarkdownHeading({
    node: _node,
    ...props
  }: ComponentProps<typeof Tag> & ReactMarkdownExtraProps) {
    const { headingLevelOffset } = use(ChatMarkdownRendererContext);
    return (
      <Tag
        {...props}
        aria-level={headingLevelOffset > 0 ? Math.min(level + headingLevelOffset, 6) : undefined}
      />
    );
  };
}

function MarkdownCode({
  node,
  children,
  className,
  ...props
}: ComponentProps<"code"> & ReactMarkdownExtraProps) {
  const {
    cwd,
    homeDirectory,
    imageBaseDir,
    fileLinkChip,
    mathEnabled,
    inline,
    sourceControlContent,
    windowsDrivePaths,
  } = use(ChatMarkdownRendererContext);
  const math = mathEnabled ? mathKind(className) : null;
  if (math) {
    return (
      <MarkdownMath
        tex={nodeToPlainText(children)}
        display={math === "display"}
        focusable={!inline}
      />
    );
  }
  if (!sourceControlContent && node?.properties?.dataInlineCode != null) {
    const codeText = nodeToPlainText(children);
    const fileLinkMeta = resolveInlineCodeFileLinkMeta(
      codeText.trim(),
      cwd,
      imageBaseDir ?? cwd,
      homeDirectory,
    );
    // Code is linked by its shape alone. On a host that cannot open drive paths, `C:\x` names a
    // file on another machine, so it stays code instead of a chip that opens nothing.
    if (
      fileLinkMeta &&
      (windowsDrivePaths !== false || !isWindowsDrivePath(fileLinkMeta.filePath))
    ) {
      return fileLinkChip(
        fileLinkMeta,
        `\`${codeText}\``,
        inlineCodeFilePathCandidate(codeText) ?? codeText.trim(),
      );
    }
  }
  return (
    <code {...props} className={className}>
      {children}
    </code>
  );
}

// Keep component types stable when streaming changes the message state.
const CHAT_MARKDOWN_COMPONENTS = {
  h1: markdownHeadingRenderer(1),
  h2: markdownHeadingRenderer(2),
  h3: markdownHeadingRenderer(3),
  h4: markdownHeadingRenderer(4),
  h5: markdownHeadingRenderer(5),
  h6: markdownHeadingRenderer(6),
  div: function MarkdownDiv({ node, children, ...props }) {
    const { onUseArtifactTemplate } = use(ChatMarkdownRendererContext);
    const artifactTemplate = artifactTemplateFromHastProperties(node?.properties);
    if (artifactTemplate) {
      return (
        <CodexArtifactTemplateCard template={artifactTemplate} onUse={onUseArtifactTemplate} />
      );
    }
    return <div {...props}>{children}</div>;
  },
  p: function MarkdownParagraph({ node: _node, children, ...props }) {
    const { skills, threadRef } = use(ChatMarkdownRendererContext);
    return <p {...props}>{renderSkillInlineMarkdownChildren(children, skills, threadRef)}</p>;
  },
  blockquote: function MarkdownBlockquote({ node: _node, children, ...props }) {
    const m = useMessages();
    const alertKind = String((props as Record<string, unknown>)["data-alert"] ?? "");
    const alert = GITHUB_ALERT_PRESENTATIONS[alertKind];
    if (!alert) {
      return <blockquote {...props}>{children}</blockquote>;
    }
    return (
      <div
        role="note"
        data-markdown-alert={alertKind}
        dir={props.dir}
        className={cn("border-s-2 ps-3", alert.borderClassName)}
      >
        <p
          data-thread-find-ignore="true"
          data-markdown-alert-label=""
          className={cn("flex items-center gap-1.5 font-medium", alert.titleClassName)}
        >
          <alert.Icon aria-hidden className="size-3.5 shrink-0" />
          {m(alert.label)}
        </p>
        {children}
      </div>
    );
  },
  ol: function MarkdownOrderedList({ node, start, style, ...props }) {
    const itemValues =
      node?.children?.flatMap((child) =>
        child.type === "element" && child.tagName === "li" ? [child.properties.value] : [],
      ) ?? [];
    const gutterStyle = orderedListGutterStyle(itemValues, start);
    return (
      <ol {...props} start={start} style={gutterStyle ? { ...style, ...gutterStyle } : style} />
    );
  },
  li: function MarkdownListItem({ node, children, ...props }) {
    const { skills, threadRef } = use(ChatMarkdownRendererContext);
    // The checkbox finds its marker from this offset when toggled, so list items
    // don't read the source text and re-render on every streamed token.
    // remark-gfm marks task items with this class; plain items carry no offset.
    const isTaskItem = String(props.className ?? "").includes("task-list-item");
    return (
      <li {...props} data-list-item-offset={isTaskItem ? node?.position?.start.offset : undefined}>
        {renderSkillInlineMarkdownChildren(children, skills, threadRef)}
      </li>
    );
  },
  th: function MarkdownTableHeaderCell({ node: _node, children, ...props }) {
    const { skills, threadRef } = use(ChatMarkdownRendererContext);
    return <th {...props}>{renderSkillInlineMarkdownChildren(children, skills, threadRef)}</th>;
  },
  td: function MarkdownTableCell({ node: _node, children, ...props }) {
    const { skills, threadRef } = use(ChatMarkdownRendererContext);
    return <td {...props}>{renderSkillInlineMarkdownChildren(children, skills, threadRef)}</td>;
  },
  input: function MarkdownInput({ node, type, checked, disabled: _disabled, ...props }) {
    const gt = useGT();
    const { onTaskListChange } = use(ChatMarkdownRendererContext);
    const text = use(ChatMarkdownTextContext);
    // remark-gfm's task checkbox has no source position; raw HTML inputs keep theirs.
    if (type !== "checkbox" || !onTaskListChange || node?.position !== undefined) {
      return (
        <input
          {...props}
          type={type}
          checked={type === "checkbox" ? checked === true : checked}
          disabled={_disabled}
          readOnly={type === "checkbox"}
        />
      );
    }
    return (
      <input
        {...props}
        type="checkbox"
        name="markdown-task"
        aria-label={gt`Toggle task`}
        checked={checked === true}
        onChange={(event) => {
          const listItemStart = Number(event.currentTarget.closest("li")?.dataset.listItemOffset);
          if (!Number.isSafeInteger(listItemStart)) return;
          const markerOffset = taskListMarkerOffset(text, listItemStart);
          if (markerOffset === null) return;
          onTaskListChange({ markerOffset, checked: event.currentTarget.checked });
        }}
      />
    );
  },
  a: function MarkdownAnchor({ node, href, children, title: _title, ...props }) {
    const m = useMessages();
    const gt = useGT();
    const {
      canOperateHost,
      canOperatePreview,
      cwd,
      environmentId,
      homeDirectory,
      imageBaseDir,
      sourceControlContent,
      threadRef,
      openMarkdownMedia,
      openChangeRequestLink,
      startDeferredLinkOpen,
      openIssueLink,
      openDeferredMarkdownLink,
      linkTargetPreference,
      openExternalLink,
      openExternalLinkInPreview,
      projectId,
      projects,
      issueProjects,
      issueTrackers,
      linkedThreadPullRequestFor,
      repositoryIdentity,
      resolveThreadPullRequest,
      pullRequestsEnabled,
      issuesEnabled,
      updateThreadPullRequestLink,
      fileLinkChip,
      renderContextReference,
      windowsDrivePaths,
    } = use(ChatMarkdownRendererContext);
    if (windowsDrivePaths === false && "data-bare-drive-path" in props) return children;
    const citation = href ? parseAssistantCitationHref(href) : null;
    if (citation) return <AssistantCitationChip citation={citation} />;

    const threadLink = href ? parseChatThreadLinkHref(href, environmentId) : null;
    if (threadLink) {
      const written = hastPlainTextDeep(node);
      // An autolink's text is its own URL, which is no label.
      const label =
        written && parseChatThreadLinkHref(written, environmentId) === null ? written : null;
      return environmentId ? (
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={threadRef ?? null}
          link={threadLink}
          label={label}
        />
      ) : (
        <span>{label ?? gt`Thread`}</span>
      );
    }
    const contextReference = href ? parseComposerContextHref(href) : null;
    if (contextReference) {
      const label = hastPlainTextDeep(node) || contextReference.contextId;
      return renderContextReference ? (
        renderContextReference({ ...contextReference, label })
      ) : (
        <span>{label}</span>
      );
    }
    const workflowRun = href ? parseWorkflowRunHref(href) : null;
    if (workflowRun) {
      return (
        <Link
          to="/workflows"
          search={{ env: workflowRun.environmentId, run: workflowRun.runId }}
          className={props.className}
          data-markdown-image-link={!hastHasText(node) || undefined}
        >
          <MarkdownLinkContext value>{children}</MarkdownLinkContext>
        </Link>
      );
    }
    const normalizedHref = href ? normalizeMarkdownLinkHrefKey(href) : "";
    if (
      sourceControlContent &&
      (parseMarkdownFileLink(normalizedHref) || isLocalEditorFileHref(normalizedHref))
    )
      return children;
    const fileLinkMeta =
      !sourceControlContent && normalizedHref
        ? resolveMarkdownFileLinkMeta(normalizedHref, cwd, imageBaseDir ?? cwd, homeDirectory)
        : null;
    if (
      !fileLinkMeta ||
      (windowsDrivePaths === false && isWindowsDrivePath(fileLinkMeta.filePath))
    ) {
      const faviconHost = resolveExternalWebLinkHost(href);
      const hasText = hastHasText(node);
      const pullRequestAutolink = String(
        (props as Record<string, unknown>)["data-pull-request-autolink"] ?? "",
      );
      const pullRequestCopy =
        pullRequestAutolink === "commit"
          ? /\/commit\/([0-9a-f]{7,40})$/iu.exec(href ?? "")?.[1]
          : pullRequestAutolink === "reference" || pullRequestAutolink === "mention"
            ? plainHastText(node)
            : undefined;
      const isPullRequestAutolink = pullRequestCopy !== undefined;
      const writtenText = plainHastText(node);
      const confirmBeforeOpen = pullRequestAutolink === "reference";
      const pullRequestCandidateUrl =
        confirmBeforeOpen && href
          ? sourceControlClients.changeRequestUrlFromReferenceAutolink(href)
          : href;
      const pullRequestLink = pullRequestCandidateUrl
        ? (sourceControlClients.parseChangeRequestUrl(pullRequestCandidateUrl)?.link ?? null)
        : null;
      const referenceLabel =
        href && writtenText === href
          ? changeRequestReferenceLabel(href, repositoryIdentity, pullRequestLink)
          : null;
      const resolvedProjectId =
        projectId ?? (threadRef ? readThreadShell(threadRef)?.projectId : undefined);
      const pullRequestPreviewTarget = pullRequestCandidateUrl
        ? resolvePullRequestPreviewTarget({
            environmentId,
            projects,
            pullRequestsEnabled,
            url: pullRequestCandidateUrl,
            link: pullRequestLink,
            projectId: resolvedProjectId,
            lendHostProject: confirmBeforeOpen,
          })
        : null;
      const inlineIssue =
        href && faviconHost && (!pullRequestLink || confirmBeforeOpen)
          ? resolveInlineIssue({ url: href, projects: issueProjects, trackers: issueTrackers })
          : null;
      const issuePreviewTarget =
        issuesEnabled && environmentId !== null && inlineIssue?.target
          ? { environmentId, input: inlineIssue.target.ref }
          : null;
      const isSameDocumentLink = href?.startsWith("#") ?? false;
      const onClick = props.onClick;
      const onPointerEnter = props.onPointerEnter;
      const onFocus = props.onFocus;
      const preloadLinkedPanel =
        pullRequestPreviewTarget !== null
          ? preloadPullRequestDetailPanel
          : issuePreviewTarget !== null
            ? preloadIssueDetailPanel
            : !isSameDocumentLink && pullRequestCandidateUrl
              ? () => {
                  const target = pullRequestLinkPanelTarget({
                    url: pullRequestCandidateUrl,
                    environmentId: environmentId ?? undefined,
                    projectId: resolvedProjectId,
                    primaryEnvironmentId: appAtomRegistry.get(primaryEnvironmentIdAtom),
                    lendHostProject: threadRef !== undefined,
                  });
                  if (target !== null) preloadPullRequestDetailPanel();
                }
              : undefined;
      const canOpenInPreview =
        canOperatePreview && Boolean(threadRef && isPreviewAvailableFor(threadRef.environmentId));
      const linkChildren = <MarkdownLinkContext value>{children}</MarkdownLinkContext>;
      if (!href) return <span id={props.id}>{linkChildren}</span>;
      const link = (
        <a
          {...props}
          className={cn(props.className, pullRequestAutolink === "commit" && "font-mono")}
          data-markdown-copy={pullRequestCopy ?? (referenceLabel ? href : undefined)}
          data-markdown-image-link={!hasText || undefined}
          href={href}
          target={isSameDocumentLink ? undefined : "_blank"}
          rel={isSameDocumentLink ? undefined : "noopener noreferrer"}
          onPointerEnter={
            preloadLinkedPanel
              ? (event) => {
                  onPointerEnter?.(event);
                  preloadLinkedPanel();
                }
              : onPointerEnter
          }
          onFocus={
            preloadLinkedPanel
              ? (event) => {
                  onFocus?.(event);
                  preloadLinkedPanel();
                }
              : onFocus
          }
          onClick={(event) => {
            onClick?.(event);
            if (isSameDocumentLink && href) {
              handleMarkdownFragmentClick(event, href);
              return;
            }
            if (
              href &&
              faviconHost !== null &&
              mediaKindFromPath(href) !== null &&
              mediaKindFromPath(href) !== "audio" &&
              !event.defaultPrevented &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              event.stopPropagation();
              openMarkdownMedia(event.currentTarget, href);
              return;
            }
            if (
              !href ||
              openChangeRequestLink(event, href, undefined, environmentId ?? undefined) ||
              openIssueLink(event, href, environmentId ?? undefined, issueTrackers)
            ) {
              return;
            }
            if (event.defaultPrevented) return;
            if (
              resolveLinkTarget({
                url: href,
                event,
                preference: linkTargetPreference,
                canOpenInApp: canOpenInPreview && !isRelayLoopbackLink(environmentId, href),
              }) !== "app"
            ) {
              if (
                (isElectron && (event.altKey || isLocalEditorFileHref(href))) ||
                loopbackWebPort(href) !== null
              ) {
                event.preventDefault();
                event.stopPropagation();
                void openExternalLink(href);
              }
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            void openExternalLinkInPreview(href).then((result) => {
              if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
              reportMarkdownActionFailure(
                { operation: "open-link-in-preview", target: href },
                result.cause,
              );
              if (isBrowserSettingsReadError(squashAtomCommandFailure(result))) return;
              void openExternalLink(href);
            });
          }}
          onAuxClick={(event) => {
            // A middle-click raises no click event, and the desktop popup handler only passes web links.
            if (
              event.button !== 1 ||
              !href ||
              !((isElectron && isLocalEditorFileHref(href)) || loopbackWebPort(href) !== null)
            )
              return;
            event.preventDefault();
            void openExternalLink(href);
          }}
          onKeyDown={(event) => {
            if (href && faviconHost) openContextMenuFromKeyboard(event);
          }}
          onContextMenu={(event) => {
            if (!href || !faviconHost) return;
            event.preventDefault();
            event.stopPropagation();
            const api = readLocalApi();
            if (!api) return;
            const source = contextMenuSourceOf(event);
            const threadLinkAction = !canOperateHost
              ? undefined
              : linkedThreadPullRequestFor(href) !== null
                ? "unlink-from-thread"
                : resolveThreadPullRequest(href) === null
                  ? undefined
                  : "link-to-thread";
            const destination = messageDestination(event.currentTarget);
            const title = event.currentTarget.textContent.trim();
            void showExternalLinkContextMenu({
              href,
              canOpenInPreview,
              threadLinkAction,
              position: { x: event.clientX, y: event.clientY },
              showContextMenu: async (items, position) => {
                const clicked = await api.contextMenu.show(
                  [
                    ...items,
                    ...(destination ? [destination.menuItem(m(msg("Add to message")))] : []),
                  ],
                  position,
                  source,
                );
                if (clicked !== "add-to-message") return clicked;
                destination?.add({ type: "link", url: href, title });
                return null;
              },
              openInPreview: async (target) => {
                if (isRelayLoopbackLink(environmentId, target)) return openExternalLink(target);
                const result = await openExternalLinkInPreview(target);
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                  reportMarkdownActionFailure(
                    { operation: "open-link-in-preview", target },
                    result.cause,
                  );
                }
              },
              openExternal: openExternalLink,
              copyLink: (target) =>
                writeTextToClipboard(target, {
                  target: "link",
                  unavailableMessage: msg("Clipboard API is unavailable while copying link."),
                  failureMessage: msg("Failed to copy link to the clipboard."),
                }),
              updateThreadLink: updateThreadPullRequestLink,
              reportFailure: (operation, cause) => {
                reportMarkdownActionFailure({ operation, target: href }, cause);
                if (
                  operation === "link-pull-request-to-thread" ||
                  operation === "unlink-pull-request-from-thread"
                ) {
                  toastManager.add(
                    stackedThreadToast({
                      type: "error",
                      title:
                        operation === "link-pull-request-to-thread"
                          ? gt`Unable to link pull request`
                          : gt`Unable to unlink pull request`,
                      description: thrownErrorMessage(cause, m) ?? gt`The request failed.`,
                    }),
                  );
                }
              },
            });
          }}
        >
          {faviconHost && href && hasText && (!isPullRequestAutolink || confirmBeforeOpen) ? (
            <MarkdownExternalLinkContent
              icon={markdownLinkIcon({
                host: faviconHost,
                href,
                environmentId,
                ambiguous: confirmBeforeOpen,
                pullRequest: pullRequestPreviewTarget,
                issue: inlineIssue?.issue,
              })}
              plainText={referenceLabel ?? writtenText}
            >
              {linkChildren}
            </MarkdownExternalLinkContent>
          ) : (
            linkChildren
          )}
        </a>
      );
      if (!faviconHost || !href) {
        return link;
      }
      if (pullRequestPreviewTarget !== null) {
        return (
          <PullRequestLinkPreview
            link={link}
            originalUrl={href}
            target={pullRequestPreviewTarget}
            confirmBeforeOpen={confirmBeforeOpen}
            startOpen={startDeferredLinkOpen}
            onOpenPullRequest={(targetUrl) =>
              openChangeRequestLink(
                {
                  metaKey: false,
                  ctrlKey: false,
                  preventDefault: () => undefined,
                  stopPropagation: () => undefined,
                },
                targetUrl,
                undefined,
                environmentId ?? undefined,
              )
            }
            // A reference that is not a pull request may still be an issue this app can show.
            onOpenFallback={async (url) => {
              const opened = openIssueLink(
                {
                  metaKey: false,
                  ctrlKey: false,
                  preventDefault: () => undefined,
                  stopPropagation: () => undefined,
                },
                url,
                environmentId ?? undefined,
                issueTrackers,
              );
              if (!opened) await openDeferredMarkdownLink(url);
            }}
            fallback={
              issuePreviewTarget === null ? undefined : (
                <IssueLinkPreviewFallback originalUrl={href} target={issuePreviewTarget} />
              )
            }
          />
        );
      }
      if (issuePreviewTarget !== null) {
        return <IssueLinkPreview link={link} originalUrl={href} target={issuePreviewTarget} />;
      }
      return <SharedTooltipTrigger render={link} label={href} />;
    }

    const label = nodeToPlainText(children);
    use(ChatMarkdownLinkRevisionContext);
    const source = authoredMarkdownLinkSource(node);
    const copyMarkdown = source
      ? source
      : // Drive paths keep backslash escapes literally, so character references stand in.
        `[${(label || fileLinkMeta.basename).replace(/[\\[\]]/g, (char) => `&#${char.charCodeAt(0)};`)}](${markdownDestination(normalizedHref)})`;
    const labelledWithFile = isMarkdownFileLinkLabel(label, normalizedHref);
    // Media previews resolve the parsed host path; they do not understand the sandbox: scheme.
    return fileLinkChip(
      fileLinkMeta,
      copyMarkdown,
      parseMarkdownSandboxFileLink(normalizedHref) ? undefined : normalizedHref,
      labelledWithFile ? undefined : children,
    );
  },
  code: MarkdownCode,
  img: function MarkdownImage({ node, title, src, alt, ...props }) {
    const gt = useGT();
    const {
      expandMedia,
      cwd,
      environmentId,
      sourceControlContent,
      sourceControlMediaRepository,
      sourceControlMediaHost,
      homeDirectory,
      imageBaseDir,
      mediaSizes,
      threadRef,
      workspaceMutationId,
      renderContextReference,
      fileLinkChip,
      resolvedTheme,
    } = use(ChatMarkdownRendererContext);
    const insideLink = use(MarkdownLinkContext);
    const imageExpand = insideLink ? undefined : expandMedia;
    const contextReference = typeof src === "string" ? parseComposerContextHref(src) : null;
    if (contextReference) {
      const label = alt || contextReference.contextId;
      return renderContextReference ? (
        renderContextReference({ ...contextReference, label })
      ) : (
        <span>{label}</span>
      );
    }
    const { authoredSrc: srcString = "", classifiedSrc = "" } =
      chatMarkdownImageSource(node?.properties ?? { src }, resolvedTheme) ?? {};
    const markdownTitle = node?.properties?.dataMarkdownTitle;
    const standalone = node?.properties?.dataStandalone === true;
    const authoredTitle = typeof markdownTitle === "string" ? markdownTitle : title;
    const altText = alt ?? "";
    const copyMarkdown = markdownImageCopy(altText, srcString, authoredTitle);
    const { className, style: _style, width, height, ...imageProps } = props;
    const authoredSizeStyle = authoredImageSizeStyle(width, height);
    const attachedImages = use(AttachedImagesContext);
    if (attachedImages && srcString.startsWith("attachment:")) {
      const authoredName = srcString.slice("attachment:".length);
      const name = attachedImages.has(authoredName)
        ? authoredName
        : safeDecodeURIComponent(authoredName);
      const attachedSrc = attachedImages.get(name);
      if (!attachedSrc) return altText;
      return (
        <ChatMarkdownImage
          key={name}
          src={attachedSrc}
          alt={altText}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          actionsSource={{ kind: "image", name: altText || name, src: attachedSrc }}
          onImageExpand={imageExpand}
        />
      );
    }
    const imageSource = classifyMarkdownImageSource(
      classifiedSrc,
      imageBaseDir ?? cwd,
      cwd ?? imageBaseDir,
    );
    const mediaKind = mediaKindFromPath(classifiedSrc);
    if (sourceControlContent && imageSource._tag === "WorkspaceFile") {
      return (
        <ChatMarkdownImageFallback
          alt={altText}
          copyMarkdown={copyMarkdown}
          kind={mediaKind ?? "image"}
        />
      );
    }
    if (mediaKind === "audio") {
      const filePath = imageSource._tag === "WorkspaceFile" ? imageSource.path : null;
      const segment = (filePath ?? classifiedSrc.split(/[?#]/, 1)[0] ?? "").split(/[\\/]/).at(-1);
      const name =
        (segment && filePath === null ? safeDecodeURIComponent(segment) : segment) ||
        altText ||
        gt({ context: "fallback name for an audio file" })`Audio`;
      if (imageSource._tag !== "Direct" && !(filePath && threadRef)) {
        return <ChatMarkdownImageFallback alt={altText} copyMarkdown={copyMarkdown} kind="audio" />;
      }
      return (
        <InlineAudioPreview
          key={classifiedSrc}
          name={name}
          copyMarkdown={copyMarkdown}
          {...(filePath && threadRef
            ? {
                environmentId: threadRef.environmentId,
                resource: {
                  _tag: "media-file" as const,
                  threadId: threadRef.threadId,
                  path: filePath,
                },
                onOpen: () => useRightPanelStore.getState().openFile(threadRef, filePath),
                workspaceMutationId,
              }
            : imageSource._tag === "Direct"
              ? { src: resolveProtocolRelativeMediaUrl(imageSource.uri) }
              : {})}
        />
      );
    }
    if (shouldRenderMarkdownImageAsFileLink(imageSource, mediaKind)) {
      const fileLinkMeta = resolveMarkdownFileLinkMeta(
        srcString,
        cwd,
        imageBaseDir ?? cwd,
        homeDirectory,
      );
      // A file chip is a link, and a link inside a link is invalid HTML.
      if (fileLinkMeta && insideLink) {
        return <span data-markdown-copy={copyMarkdown}>{altText || fileLinkMeta.basename}</span>;
      }
      if (fileLinkMeta) return fileLinkChip(fileLinkMeta, copyMarkdown, srcString);
    }
    const kind = mediaKind ?? "image";
    const directUri = imageSource._tag === "Direct" ? imageSource.uri : null;
    const mediaResource =
      directUri === null || cwd === undefined
        ? null
        : pullRequestMediaResource(
            directUri,
            cwd,
            sourceControlMediaRepository,
            sourceControlMediaHost,
          );
    if (
      sourceControlContent &&
      cwd !== undefined &&
      environmentId !== null &&
      directUri !== null &&
      mediaResource !== null
    ) {
      return (
        <ChatMarkdownAssetImage
          environmentId={environmentId}
          resource={mediaResource}
          alt={altText}
          kind={kind}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          srcFragment={markdownImageSourceFragment(classifiedSrc)}
          originalUrl={resolveProtocolRelativeMediaUrl(directUri)}
          framed={false}
          fallbackSrc={mediaResource.url}
          onImageExpand={imageExpand}
        />
      );
    }
    if (imageSource._tag === "Direct") {
      const mediaSrc = resolveProtocolRelativeMediaUrl(imageSource.uri);
      const originalUrl =
        resolveExternalWebLinkHost(imageSource.uri) !== null ? imageSource.uri : undefined;
      const reference = mediaUrlReference(imageSource.uri);
      const actionsSource: MediaActionSource = {
        kind,
        name: altText || kind,
        src: mediaSrc,
        ...(reference ? { reference } : {}),
      };
      if (kind === "video") {
        return (
          <ChatMarkdownVideo
            src={mediaSrc}
            alt={altText}
            copyMarkdown={copyMarkdown}
            originalUrl={originalUrl}
            style={authoredSizeStyle}
            actionsSource={actionsSource}
          />
        );
      }
      return (
        <ChatMarkdownImage
          key={mediaSrc}
          src={mediaSrc}
          alt={altText}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          actionsSource={actionsSource}
          originalUrl={originalUrl}
          onImageExpand={imageExpand}
        />
      );
    }
    const hostImageUrl = use(HostImageUrlContext);
    if (imageSource._tag === "WorkspaceFile" && kind === "image" && hostImageUrl !== null) {
      const hostSrc = hostImageUrl(imageSource.path);
      if (hostSrc === undefined) {
        return <span className="text-xs text-muted-foreground">{altText}</span>;
      }
      return (
        <ChatMarkdownImage
          key={hostSrc}
          src={hostSrc}
          alt={altText}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          actionsSource={{ kind, name: altText || kind, src: hostSrc }}
          onImageExpand={imageExpand}
        />
      );
    }
    if (imageSource._tag === "WorkspaceFile" && threadRef) {
      return (
        <ChatMarkdownAssetImage
          environmentId={threadRef.environmentId}
          resource={{
            _tag: "media-file",
            threadId: threadRef.threadId,
            path: imageSource.path,
            ...(imageSource.relative ? { hostOnly: true as const } : {}),
          }}
          alt={altText}
          kind={kind}
          copyMarkdown={copyMarkdown}
          srcFragment={markdownImageSourceFragment(classifiedSrc)}
          standalone={standalone}
          style={authoredSizeStyle}
          knownSize={mediaSizes?.[markdownImageSizeKey(classifiedSrc)]}
          workspaceRoot={cwd}
          workspaceMutationId={workspaceMutationId}
          onImageExpand={imageExpand}
        />
      );
    }
    return <ChatMarkdownImageFallback alt={altText} copyMarkdown={copyMarkdown} kind={kind} />;
  },
  table: function MarkdownTableRenderer({ node: _node, ...props }) {
    return <MarkdownTable {...props} />;
  },
  details: function MarkdownDetailsRenderer({ node: _node, children, open: detailsOpen, dir }) {
    return (
      <MarkdownDetails open={detailsOpen} dir={dir}>
        {children}
      </MarkdownDetails>
    );
  },
  pre: function MarkdownPre({ node, children, ...props }) {
    const gt = useGT();
    const {
      resolvedTheme,
      diffThemeName,
      expandMedia,
      isStreaming,
      onRunShellCommand,
      inline,
      mathEnabled,
      previewMarkdownFences,
    } = use(ChatMarkdownRendererContext);
    const text = use(ChatMarkdownTextContext);
    const codeBlock = extractCodeBlock(children);
    if (!codeBlock) {
      return <pre {...props}>{children}</pre>;
    }

    const language = extractFenceLanguage(codeBlock.className);
    if (
      mathEnabled &&
      language === "math" &&
      (!isStreaming ||
        mathKind(codeBlock.className) === "display" ||
        isClosedCodeFence(node, text, codeBlock.code))
    ) {
      return <MarkdownMath tex={codeBlock.code} display focusable={!inline} />;
    }
    const fenceTitle = extractFenceTitle(extractPreCodeMeta(node, text));
    const highlightedCode = (
      <RenderErrorBoundary
        resetKeys={[codeBlock.code, language, diffThemeName, isStreaming]}
        fallback={<pre {...props}>{children}</pre>}
      >
        <Suspense
          fallback={
            // Plain text looks the same once highlighted. While streaming, the highlighted block
            // fades in, so showing this first would flash.
            !isStreaming && isPlainTextFence(language) ? (
              <pre {...props}>{children}</pre>
            ) : (
              <pre {...props} className="invisible" aria-hidden>
                {children}
              </pre>
            )
          }
        >
          <SuspenseShikiCodeBlock
            className={codeBlock.className}
            code={codeBlock.code}
            themeName={diffThemeName}
            isStreaming={isStreaming && !isClosedCodeFence(node, text, codeBlock.code)}
          />
        </Suspense>
      </RenderErrorBoundary>
    );
    if (/^mermaid$/i.test(language)) {
      return (
        <MarkdownMermaidCodeBlock
          code={codeBlock.code}
          language={language}
          fenceTitle={fenceTitle}
          theme={resolvedTheme}
          isStreaming={isStreaming && !isClosedCodeFence(node, text, codeBlock.code)}
          onExpand={(src) =>
            expandMedia({
              images: [{ src, name: gt`Mermaid diagram`, mimeType: "image/svg+xml" }],
              index: 0,
            })
          }
        >
          {highlightedCode}
        </MarkdownMermaidCodeBlock>
      );
    }
    if (previewMarkdownFences && /^(?:markdown|md)$/i.test(language)) {
      return (
        <PreviewableMarkdownFence
          code={codeBlock.code}
          language={language}
          fenceTitle={fenceTitle}
          isStreaming={isStreaming}
        >
          {highlightedCode}
        </PreviewableMarkdownFence>
      );
    }
    return (
      <MarkdownCodeBlock
        code={codeBlock.code}
        language={language}
        fenceTitle={fenceTitle}
        theme={resolvedTheme}
        onRunShellCommand={
          onRunShellCommand && !isStreaming && isClosedCodeFence(node, text, codeBlock.code)
            ? onRunShellCommand
            : undefined
        }
        isStreaming={isStreaming}
      >
        {highlightedCode}
      </MarkdownCodeBlock>
    );
  },
} satisfies Components;

function PreviewableMarkdownFence({
  code,
  language,
  fenceTitle,
  isStreaming,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  isStreaming: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const [showPreview, setShowPreview] = useState(false);
  const rendered = showPreview && !isStreaming;
  const { agentDirectories, cwd, expandMedia, headingLevelOffset, resolvedTheme, threadRef } = use(
    ChatMarkdownRendererContext,
  );
  const label = rendered ? gt`Show markdown source` : gt`Show rendered markdown`;

  return (
    <MarkdownCodeBlock
      code={code}
      language={language}
      fenceTitle={fenceTitle}
      theme={resolvedTheme}
      isStreaming={isStreaming}
      canWrap={!rendered}
      viewToggle={
        isStreaming ? null : (
          <SharedTooltipTrigger
            label={label}
            render={
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                onClick={() => setShowPreview(!showPreview)}
                aria-label={label}
                aria-pressed={rendered}
              />
            }
          >
            {rendered ? <CodeIcon className="size-3" /> : <EyeIcon className="size-3" />}
          </SharedTooltipTrigger>
        )
      }
    >
      {rendered ? (
        <ChatMarkdown
          text={maskMarkdownFrontmatter(code)}
          cwd={cwd}
          agentDirectories={agentDirectories}
          threadRef={threadRef}
          headingLevelOffset={headingLevelOffset}
          onImageExpand={expandMedia}
          className="mt-1 border-t border-border/70 bg-background px-3 py-3"
        />
      ) : (
        children
      )}
    </MarkdownCodeBlock>
  );
}

// Shared lists, so every message with the same options shares a processor and its cache.
const CHAT_MARKDOWN_REMARK_PLUGIN_SETS = {
  plain: CHAT_MARKDOWN_REMARK_PLUGINS,
  breaks: CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS,
  math: [CHAT_MARKDOWN_MATH_REMARK_PLUGIN, ...CHAT_MARKDOWN_REMARK_PLUGINS],
  mathBreaks: [CHAT_MARKDOWN_MATH_REMARK_PLUGIN, ...CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS],
  dollarMath: [CHANGE_REQUEST_MATH_REMARK_PLUGIN, ...CHAT_MARKDOWN_REMARK_PLUGINS],
  dollarMathBreaks: [
    CHANGE_REQUEST_MATH_REMARK_PLUGIN,
    ...CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS,
  ],
} satisfies Record<string, PluggableList>;

const INSIGHT_REMARK_PLUGINS: PluggableList = [remarkAssistantInsights];

const combinedPlugins = new WeakMap<PluggableList, WeakMap<PluggableList, PluggableList>>();

// One combined list per pair, so a stable extra list shares a renderer and its parse cache.
function withExtraPlugins(shared: PluggableList, extra: PluggableList): PluggableList {
  if (extra.length === 0) return shared;
  let byShared = combinedPlugins.get(extra);
  if (!byShared) combinedPlugins.set(extra, (byShared = new WeakMap()));
  let combined = byShared.get(shared);
  if (!combined) byShared.set(shared, (combined = [...shared, ...extra]));
  return combined;
}

const markdownRenderers = new WeakMap<
  PluggableList,
  WeakMap<PluggableList, ReturnType<typeof createMarkdownRenderer>>
>();

function markdownRenderer(remarkPlugins: PluggableList, rehypePlugins: PluggableList) {
  let byRehype = markdownRenderers.get(remarkPlugins);
  if (!byRehype) markdownRenderers.set(remarkPlugins, (byRehype = new WeakMap()));
  let renderer = byRehype.get(rehypePlugins);
  if (!renderer) {
    renderer = createMarkdownRenderer({
      remarkPlugins,
      rehypePlugins,
      components: CHAT_MARKDOWN_COMPONENTS,
      urlTransform: markdownUrlTransform,
    });
    byRehype.set(rehypePlugins, renderer);
  }
  return renderer;
}

export function readRenderedFileMarkdown(
  text: string,
  math: boolean,
  extra: PluggableList = EMPTY_REHYPE_PLUGINS,
) {
  return markdownRenderer(
    math ? CHAT_MARKDOWN_REMARK_PLUGIN_SETS.math : CHAT_MARKDOWN_REMARK_PLUGIN_SETS.plain,
    withExtraPlugins(CHAT_MARKDOWN_RENDER_REHYPE_PLUGINS, extra),
  ).cachedTree(maskMarkdownFrontmatter(text));
}

const MarkdownSource = memo(function MarkdownSource({
  text,
  remarkPlugins,
  rehypePlugins,
  shared,
  cache,
}: {
  text: string;
  remarkPlugins: PluggableList;
  rehypePlugins: PluggableList;
  /** The plugins are one of the shared sets. */
  shared: boolean;
  /** The text will not change again; streamed text would only fill the cache with prefixes. */
  cache: boolean;
}) {
  // Per-instance plugins, such as the incremental parser, set up their state on every render.
  const render = shared
    ? markdownRenderer(remarkPlugins, rehypePlugins)
    : createMarkdownRenderer({
        remarkPlugins,
        rehypePlugins,
        components: CHAT_MARKDOWN_COMPONENTS,
        urlTransform: markdownUrlTransform,
      });
  const element = render(text);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Caching during render would make React Compiler rebuild the element when `cache` flips.
  useEffect(() => {
    if (shared && cache) render.remember(text, element);
  }, [render, text, element, shared, cache]);
  return (
    <ChatMarkdownTextContext value={text}>
      <ChatMarkdownLinkRevisionContext value={markdownLinkRevision(element)}>
        {element}
      </ChatMarkdownLinkRevisionContext>
    </ChatMarkdownTextContext>
  );
});

function ChatMarkdown({
  text: markdown,
  className,
  inline = false,
  lineBreaks = false,
  texDelimiters = true,
  parseRawHtml = true,
  extraRemarkPlugins = EMPTY_REMARK_PLUGINS,
  extraRehypePlugins = EMPTY_REHYPE_PLUGINS,
  fadeInitialBlocks = true,
  renderInsights = false,
  ...props
}: ChatMarkdownProps) {
  const text = renderInsights ? blankCodexQuestionFences(markdown) : markdown;
  const { isStreaming, streamingId } = props;
  // Merging the blocks at completion would clear the reader's selection and reset code wrapping.
  const [streamedId, setStreamedId] = useState(isStreaming ? streamingId : undefined);
  const keepBlocks = isStreaming || (streamingId !== undefined && streamedId === streamingId);
  const nextId = keepBlocks ? streamingId : undefined;
  if (streamedId !== nextId) setStreamedId(nextId);
  const [mountedText] = useState(text);
  const [remounted] = useState(
    () => streamingId !== undefined && shownStreamingIds.has(streamingId),
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Records the reply outside React so the next mount after a thread switch or virtualized scroll knows it was shown.
  useEffect(() => {
    if (isStreaming && streamingId !== undefined) shownStreamingIds.add(streamingId);
  }, [isStreaming, streamingId]);
  const canSplitStreamingBlocks =
    keepBlocks &&
    !inline &&
    extraRemarkPlugins.length === 0 &&
    extraRehypePlugins.length === 0 &&
    !props.onTaskListChange;
  const streamingBlocks = canSplitStreamingBlocks ? splitMarkdownStreamBlocks(text) : null;
  const { componentState, handleCopy, localMediaPreview, closeLocalMediaPreview } =
    useChatMarkdownState(
      { text, inline, ...props },
      canSplitStreamingBlocks ? streamingBlocks : undefined,
    );
  const fadesNewBlocks =
    componentState.isStreaming && (text !== mountedText || (fadeInitialBlocks && !remounted));
  const hasInsights =
    renderInsights &&
    (streamingBlocks !== null
      ? getPrefixTextFlags(streamingBlocks.finished).hasInsight ||
        streamingBlocks.tail.includes("★ Insight")
      : text.includes("★ Insight"));
  const incrementalParsing =
    props.isStreaming === true &&
    !hasInsights &&
    streamingBlocks === null &&
    extraRemarkPlugins.length === 0 &&
    extraRehypePlugins.length === 0 &&
    /(?:^|\n) {0,3}(?:`{3}|~{3})/.test(text);
  const Root = inline ? "span" : "div";
  const sharedRemarkPlugins =
    CHAT_MARKDOWN_REMARK_PLUGIN_SETS[
      componentState.mathEnabled
        ? texDelimiters
          ? lineBreaks
            ? "mathBreaks"
            : "math"
          : lineBreaks
            ? "dollarMathBreaks"
            : "dollarMath"
        : lineBreaks
          ? "breaks"
          : "plain"
    ];
  // The incremental parser keeps per-instance state, so its output is not shared.
  const uncachedPlugins = incrementalParsing;
  const remarkPlugins = incrementalParsing
    ? [...sharedRemarkPlugins, ...extraRemarkPlugins, createIncrementalMarkdownPlugin()]
    : withExtraPlugins(
        hasInsights
          ? withExtraPlugins(INSIGHT_REMARK_PLUGINS, sharedRemarkPlugins)
          : sharedRemarkPlugins,
        extraRemarkPlugins,
      );
  const rehypePlugins = withExtraPlugins(
    parseRawHtml ? CHAT_MARKDOWN_RENDER_REHYPE_PLUGINS : CHAT_MARKDOWN_LITERAL_HTML_REHYPE_PLUGINS,
    extraRehypePlugins,
  );
  const finishedBlocks = streamingBlocks?.finished;
  const finishedElements = finishedBlocks?.map((source, index) => (
    <MarkdownSource
      // oxlint-disable-next-line react/no-array-index-key -- streamed blocks only change at the end
      key={index}
      text={source}
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      shared
      cache
    />
  ));

  return (
    <Root
      className={cn(
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word]",
        !inline &&
          "text-sm leading-relaxed text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)]",
        className,
      )}
      data-streaming={fadesNewBlocks ? "" : undefined}
      onCopy={handleCopy}
      onDoubleClick={selectInlineCode}
    >
      <ChatMarkdownRendererContext value={componentState}>
        {finishedElements ? (
          [
            ...finishedElements,
            <MarkdownSource
              key={finishedElements.length}
              text={streamingBlocks?.tail ?? text}
              remarkPlugins={remarkPlugins}
              rehypePlugins={rehypePlugins}
              shared
              cache={!props.isStreaming}
            />,
          ]
        ) : (
          <MarkdownSource
            key={0}
            text={text}
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
            shared={!uncachedPlugins}
            cache={!props.isStreaming}
          />
        )}
      </ChatMarkdownRendererContext>
      {localMediaPreview ? (
        <ExpandedImageDialog preview={localMediaPreview} onClose={closeLocalMediaPreview} />
      ) : null}
    </Root>
  );
}

export default memo(ChatMarkdown);
