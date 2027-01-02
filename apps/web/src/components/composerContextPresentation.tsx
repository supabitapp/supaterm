import { isLinkReference } from "@supaterm/shared/composerContextReferences";
import { LinkIcon } from "@supaterm/icons";
import { canReferenceThread } from "@supaterm/shared/composerContextReferences";
import ChatMarkdown from "./ChatMarkdown";
import { CHAT_USER_MARKDOWN_REMARK_PLUGINS } from "@supaterm/shared/markdownPipeline";
import {
  isFileQuoteReviewComment,
  isFileReviewSectionId,
  isUserAuthoredReviewComment,
  resolveReviewCommentSectionTitle,
} from "@supaterm/shared/reviewCommentFormat";
import { ReadOnlySourcePreview } from "./files/AttachmentFilePreview";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment } from "@supaterm/contracts/chatAttachment";
import type {
  ComposerContextId,
  EnvironmentContextRecord,
  ModelContextRecord,
  ThreadContextRecord,
} from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewAnnotationPayload } from "@supaterm/contracts/ipc";
import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { videoMimeType } from "@supaterm/shared/video";
import { MessageCircleIcon, MousePointerClickIcon, QuoteIcon } from "@supaterm/icons";
import { createContext, type MouseEvent, type ReactElement, type ReactNode, use } from "react";

import type { ComposerFileAttachment, ComposerImageAttachment } from "~/composerDraftStore";
import { composerFileNeedsReattach } from "~/composerDraftStore";
import {
  attachmentUploadFailureText,
  type AttachmentUploadState,
} from "~/lib/attachmentUploadState";
import { useAttachmentUploadProgress } from "~/hooks/useAttachmentUploadProgress";
import { IssueGlyph } from "~/components/issue/issuePresentation";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import {
  fileContextReference,
  imageContextReference,
  isPullRequestSummaryContext,
  pullRequestContextKindLabel,
  previewAnnotationContextId,
  previewAnnotationContextLabel,
  reviewCommentContextId,
  reviewCommentSectionText,
  reviewCommentRangeText,
  reviewCommentContextLabel,
  terminalContextReference,
  uploadedAttachmentContextRecord,
  type ReferenceContextRecord,
} from "~/lib/composerContextRecords";
import type { TerminalContextDraft } from "~/lib/terminalContext";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./chat/queuedMessageEdit";
import { ComposerPendingTerminalContextChip } from "./chat/ComposerPendingTerminalContexts";
import { EnvironmentContextChip } from "./EnvironmentContextChip";
import { ModelContextChip } from "./ModelContextChip";
import { ThreadContextChip } from "./ThreadContextChip";
import {
  createContextPresentationRegistry,
  type ContextPresentationCapability,
} from "./contextPresentationRegistry";
import type { ContextChipKind } from "./ContextChip";
import { MiddleTruncate } from "./ui/middle-truncate";
import {
  ContextChipPopover,
  ContextChipShell,
  FileChip,
  ImageChipButton,
  OpenCommentedFile,
  PullRequestChip,
  UnresolvedChip,
} from "./contextChipParts";
import { T, useGT, useMessages, msg, plural, part } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export interface ComposerImageContextAttachment extends Omit<ComposerImageAttachment, "file"> {
  readonly file: File | null;
  readonly uploadedAttachmentId?: string | undefined;
}

export type ComposerDraftContextRecord =
  | { kind: "terminal"; record: TerminalContextDraft }
  | { kind: "review-comment"; record: ReviewCommentContext }
  | {
      kind: "preview-annotation";
      record: PreviewAnnotationPayload;

      screenshot?: ComposerImageAttachment | undefined;
    }
  | {
      kind: "image";
      record: ComposerImageContextAttachment;
      upload?: AttachmentUploadState | undefined;
      contextId?: ComposerContextId | undefined;
    }
  | {
      kind: "file";
      record: ComposerFileAttachment;
      upload?: AttachmentUploadState | undefined;
      contextId?: ComposerContextId | undefined;
    }
  | { kind: "thread"; record: ThreadContextRecord; unreadable: boolean }
  | { kind: "model"; record: ModelContextRecord }
  | { kind: "environment"; record: EnvironmentContextRecord };

export interface ComposerContextActions {
  environmentId: EnvironmentId | null;
  /** The thread the composer writes to. */
  threadRef: ScopedThreadRef | null;
  cwd?: string | undefined;
  projectId?: ProjectId | undefined;
  expandImage: (imageId: string) => void;
  expandVideo: (fileId: string) => void;
  openFile: (fileId: string) => void;
  retryFileUpload?: (fileId: string) => void;
  openMention: (path: string, line?: number) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
}

export const ComposerContextActionsContext = createContext<ComposerContextActions>({
  environmentId: null,
  threadRef: null,
  expandImage: () => {},
  expandVideo: () => {},
  openFile: () => {},
  openMention: () => {},
  openPullRequest: () => {},
});

export type ComposerDraftContextRecords = ReadonlyMap<string, ComposerDraftContextRecord>;

export const EMPTY_COMPOSER_CONTEXT_RECORDS: ComposerDraftContextRecords = new Map();

export function uploadedContextRecordFromDraft(entry: ComposerDraftContextRecord) {
  if (entry.kind !== "image" && entry.kind !== "file") return null;
  return uploadedAttachmentContextRecord(entry.record, entry.upload, entry.contextId);
}

export const ComposerContextRecordsContext = createContext<ComposerDraftContextRecords>(
  EMPTY_COMPOSER_CONTEXT_RECORDS,
);

export function composerContextRecordsFromDraft(input: {
  terminalContexts: ReadonlyArray<TerminalContextDraft>;
  reviewComments?: ReadonlyArray<ReviewCommentContext>;
  previewAnnotations?: ReadonlyArray<PreviewAnnotationPayload>;
  referenceContexts?: ReadonlyArray<ReferenceContextRecord>;
  images?: ReadonlyArray<ComposerImageAttachment>;
  files?: ReadonlyArray<ComposerFileAttachment>;
  existingAttachments?:
    | ReadonlyArray<{
        readonly attachment: ChatAttachment;
        readonly url: string | null;
        readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
      }>
    | undefined;
  environmentId: EnvironmentId;
  linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  uploadsByImageId?: Readonly<Record<string, AttachmentUploadState>>;
}): ComposerDraftContextRecords {
  const records = new Map<string, ComposerDraftContextRecord>();
  for (const entry of input.existingAttachments ?? []) {
    for (const contextId of entry.contextIds ?? []) {
      if (isQueuedImageAttachment(entry.attachment)) {
        records.set(contextId, {
          kind: "image",
          contextId,
          record: {
            ...entry.attachment,
            previewUrl: entry.url ?? "",
            file: null,
            uploadedAttachmentId: entry.attachment.id,
          },
        });
      } else if (isQueuedFileAttachment(entry.attachment)) {
        records.set(contextId, {
          kind: "file",
          contextId,
          record: {
            ...entry.attachment,
            file: null,
            uploadedAttachmentId: entry.attachment.id,
            uploadEnvironmentId: input.environmentId,
          },
        });
      }
    }
  }
  for (const record of input.images ?? []) {
    records.set(imageContextReference(record).contextId, {
      kind: "image",
      record,
      upload: input.uploadsByImageId?.[record.id],
    });
  }
  for (const record of input.files ?? []) {
    records.set(fileContextReference(record).contextId, {
      kind: "file",
      record,
      upload: input.uploadsByImageId?.[record.id],
    });
  }
  for (const record of input.terminalContexts) {
    records.set(terminalContextReference(record).contextId, { kind: "terminal", record });
  }
  for (const record of input.reviewComments ?? []) {
    records.set(reviewCommentContextId(record.id), { kind: "review-comment", record });
  }
  const imagesById = new Map((input.images ?? []).map((image) => [image.id, image]));
  for (const record of input.previewAnnotations ?? []) {
    records.set(previewAnnotationContextId(record.id), {
      kind: "preview-annotation",
      record,
      screenshot: imagesById.get(record.id),
    });
  }
  for (const record of input.referenceContexts ?? []) {
    records.set(
      record.contextId,
      record.kind === "thread"
        ? { kind: "thread", record, unreadable: !canReferenceThread(input, record.environmentId) }
        : record.kind === "model"
          ? { kind: "model", record }
          : { kind: "environment", record },
    );
  }
  return records;
}

function ContextChip(props: {
  icon: ReactElement;
  label: string;
  kindLabel: string;
  details: ReactNode;
  detailsMode: ContextPresentationCapability["details"];
  kind: ContextChipKind;
}) {
  const m = useMessages();
  const kindLabel = m(props.kindLabel);
  if (props.detailsMode === "popover") {
    return (
      <ContextChipPopover
        kind={props.kind}
        icon={props.icon}
        label={props.label}
        accessibleLabel={kindLabel + ", " + props.label}
      >
        {props.details}
      </ContextChipPopover>
    );
  }
  return (
    <ContextChipShell
      kind={props.kind}
      icon={props.icon}
      label={props.label}
      aria-label={props.detailsMode === "tooltip" ? `${kindLabel}, ${props.label}` : undefined}
      tooltip={props.detailsMode === "tooltip" ? props.details : undefined}
    />
  );
}

function useUploadStatusSuffix(
  key: string,
  upload: AttachmentUploadState | undefined,
): string | null {
  const gt = useGT();
  const progress = useAttachmentUploadProgress(key, upload);
  if (upload?.status === "failed") return gt`upload failed`;
  return progress;
}

function attachmentTooltip(
  attachment: Pick<ComposerImageContextAttachment | ComposerFileAttachment, "name" | "sizeBytes">,
  upload: AttachmentUploadState | undefined,
  resolve: MessageResolver,
  locale: string | undefined,
): string {
  const lines = [attachment.name, formatAttachmentSize(attachment.sizeBytes, resolve, locale)];
  if (upload?.status === "failed") lines.push("", attachmentUploadFailureText(upload, resolve));
  return lines.join("\n");
}

function ImageContextChip(props: {
  record: ComposerImageContextAttachment;
  upload: AttachmentUploadState | undefined;
}) {
  const actions = use(ComposerContextActionsContext);
  const messages = useMessages();
  const locale = useFormattingLocale();
  const suffix = useUploadStatusSuffix(props.record.id, props.upload);
  return (
    <SharedTooltipTrigger
      render={
        <ImageChipButton
          name={props.record.name}
          size={formatAttachmentSize(props.record.sizeBytes, messages, locale)}
          suffix={suffix}
          onClick={() => actions.expandImage(props.record.id)}
        />
      }
      label={attachmentTooltip(props.record, props.upload, messages, locale)}
      className="whitespace-pre-wrap"
    />
  );
}

function FileContextChip(props: {
  record: ComposerFileAttachment;
  upload: AttachmentUploadState | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const actions = use(ComposerContextActionsContext);
  const needsReattach = composerFileNeedsReattach(props.record);
  const uploadSuffix = useUploadStatusSuffix(props.record.id, props.upload);
  const suffix = needsReattach
    ? gt`attach again`
    : props.upload?.status === "failed"
      ? attachmentUploadFailureText(props.upload, messages)
      : uploadSuffix;
  const size = formatAttachmentSize(props.record.sizeBytes, messages, locale);
  const isVideo = videoMimeType(props.record) !== null;
  // A failed file has no row in the composer, so its name carries the retry.
  const retry =
    !needsReattach && props.upload?.status === "failed" ? actions.retryFileUpload : undefined;
  return (
    <FileChip
      name={props.record.name}
      isVideo={isVideo}
      error={props.upload?.status === "failed"}
      unresolved={needsReattach}
      suffix={suffix}
      accessibleLabel={
        retry
          ? gt`Retry upload for ${{ name: props.record.name }}`
          : isVideo && !needsReattach
            ? gt`Preview video attachment, ${{ name: props.record.name }}, ${{ size }}`
            : gt`File attachment, ${{ name: props.record.name }}, ${{ size }}`
      }
      onOpen={
        retry
          ? () => retry(props.record.id)
          : !needsReattach
            ? () =>
                isVideo ? actions.expandVideo(props.record.id) : actions.openFile(props.record.id)
            : undefined
      }
      tooltip={
        needsReattach
          ? gt`${{ name: props.record.name }} was not saved with this draft. Attach it again to send it.`
          : attachmentTooltip(props.record, props.upload, messages, locale)
      }
    />
  );
}

function PullRequestContextChip(props: { record: ReviewCommentContext }) {
  const actions = use(ComposerContextActionsContext);
  const messages = useMessages();
  const metadata = props.record.pullRequest;
  if (metadata === undefined) return null;
  return (
    <PullRequestChip
      metadata={metadata}
      environmentId={actions.environmentId}
      projectId={actions.projectId}
      label={reviewCommentContextLabel(props.record, messages)}
      onOpen={actions.openPullRequest}
    />
  );
}

function previewAnnotationTooltip(
  annotation: PreviewAnnotationPayload,
  resolve: MessageResolver,
): string {
  const lines = [annotation.pageTitle?.trim() || annotation.pageUrl];
  if (annotation.comment.trim()) lines.push("", annotation.comment.trim());
  const targets: string[] = [];
  if (annotation.elements.length > 0) {
    targets.push(
      resolve(
        msg`${plural({ count: annotation.elements.length }, { one: part`${{ count: annotation.elements.length }} element`, other: part`${{ count: annotation.elements.length }} elements` })}`,
      ),
    );
  }
  if (annotation.regions.length > 0) {
    targets.push(
      resolve(
        msg`${plural({ count: annotation.regions.length }, { one: part`${{ count: annotation.regions.length }} region`, other: part`${{ count: annotation.regions.length }} regions` })}`,
      ),
    );
  }
  if (annotation.strokes.length > 0) {
    targets.push(
      resolve(
        msg`${plural({ count: annotation.strokes.length }, { one: part`${{ count: annotation.strokes.length }} drawing`, other: part`${{ count: annotation.strokes.length }} drawings` })}`,
      ),
    );
  }
  if (annotation.styleChanges.length > 0) {
    targets.push(
      resolve(
        msg`${plural({ count: annotation.styleChanges.length }, { one: part`${{ count: annotation.styleChanges.length }} style change`, other: part`${{ count: annotation.styleChanges.length }} style changes` })}`,
      ),
    );
  }
  if (targets.length > 0) lines.push("", targets.join(", "));
  return lines.join("\n");
}

function ComposerReviewCommentDetails({ comment }: { comment: ReviewCommentContext }) {
  const userAuthored = isUserAuthoredReviewComment(comment);
  const messages = useMessages();
  const { openMention } = use(ComposerContextActionsContext);
  if (isLinkReference(comment))
    return <ChatMarkdown text={`<${comment.text}>`} cwd={undefined} parseRawHtml={false} />;
  const sectionTitle = resolveReviewCommentSectionTitle(comment);
  const previewName =
    isFileReviewSectionId(comment.sectionId) || (comment.fenceLanguage ?? "diff") !== "diff"
      ? comment.filePath || `review.${comment.fenceLanguage || "txt"}`
      : "review.diff";
  return (
    <div className="space-y-2 overflow-hidden rounded-lg border border-border/70 bg-background/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex text-xs font-medium text-foreground">
            <MiddleTruncate dir="ltr" value={comment.filePath} />
          </div>
          <div className="text-secondary-label text-2xs">
            {reviewCommentSectionText(sectionTitle, messages)} ·{" "}
            {reviewCommentRangeText(comment.rangeLabel, messages)}
          </div>
        </div>
        <OpenCommentedFile comment={comment} onOpen={openMention} />
      </div>
      {comment.text.trim() ? (
        <ChatMarkdown
          text={comment.text.trim()}
          cwd={undefined}
          parseRawHtml={false}
          lineBreaks
          math={!userAuthored}
          {...(userAuthored ? { extraRemarkPlugins: CHAT_USER_MARKDOWN_REMARK_PLUGINS } : {})}
        />
      ) : null}
      {comment.diff.trim() ? (
        <div className="flex h-64 min-h-0 flex-col overflow-hidden rounded-md border border-border">
          <ReadOnlySourcePreview name={previewName} text={comment.diff} />
        </div>
      ) : null}
    </div>
  );
}

function ComposerPreviewAnnotationDetails({
  annotation,
  screenshot,
}: {
  annotation: PreviewAnnotationPayload;
  screenshot: ComposerImageAttachment | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const summary = previewAnnotationTooltip(annotation, messages);

  const screenshotUrl = annotation.screenshot?.dataUrl || screenshot?.previewUrl;
  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-background/70">
      {screenshotUrl ? (
        <img
          src={screenshotUrl}
          alt={gt`Annotated preview crop`}
          className="max-h-64 w-full border-border/70 border-b bg-muted object-contain"
        />
      ) : (
        <div className="border-border/70 border-b bg-muted/40 px-3 py-2 text-secondary-label text-xs">
          <T>Screenshot unavailable</T>
        </div>
      )}
      <div className="whitespace-pre-wrap wrap-break-word px-3 py-2.5 text-sm text-foreground">
        {summary}
      </div>
    </div>
  );
}

function ReviewCommentContextChip(props: {
  record: ReviewCommentContext;
  isPullRequest: boolean;
  detailsMode: ContextPresentationCapability["details"];
  kind: ContextChipKind;
}) {
  const messages = useMessages();
  const isFileQuote = !props.isPullRequest && isFileQuoteReviewComment(props.record);
  const isIssue = props.record.sectionId === "issue";
  return (
    <ContextChip
      icon={
        props.isPullRequest ? (
          <PullRequestGlyph.pullRequest />
        ) : props.record.sectionId === "link" ? (
          <LinkIcon />
        ) : isIssue ? (
          <IssueGlyph.issue />
        ) : isFileQuote ? (
          <QuoteIcon />
        ) : (
          <MessageCircleIcon />
        )
      }
      label={reviewCommentContextLabel(props.record, messages)}
      kindLabel={
        props.isPullRequest
          ? pullRequestContextKindLabel(props.record, messages)
          : props.record.sectionId === "link"
            ? msg("Link")
            : isIssue
              ? msg("Issue")
              : isFileQuote
                ? msg("File excerpt")
                : msg("Review comment")
      }
      details={<ComposerReviewCommentDetails comment={props.record} />}
      detailsMode={props.detailsMode}
      kind={props.kind}
    />
  );
}

function PreviewAnnotationContextChip(props: {
  annotation: PreviewAnnotationPayload;
  screenshot: ComposerImageAttachment | undefined;
  detailsMode: ContextPresentationCapability["details"];
}) {
  const messages = useMessages();
  return (
    <ContextChip
      icon={<MousePointerClickIcon />}
      label={previewAnnotationContextLabel(props.annotation, messages)}
      kindLabel={msg("Preview annotation")}
      details={
        <ComposerPreviewAnnotationDetails
          annotation={props.annotation}
          screenshot={props.screenshot}
        />
      }
      detailsMode={props.detailsMode}
      kind="preview-annotation"
    />
  );
}

function UnresolvedContextChip(props: { label: string }) {
  const gt = useGT();
  return (
    <UnresolvedChip
      label={props.label}
      tooltip={gt`This context is no longer available. Remove it or attach it again.`}
    />
  );
}

interface ComposerContextRenderContext {
  label: string;
}

const composerContextPresentationRegistry = createContextPresentationRegistry<
  ComposerDraftContextRecord,
  ComposerContextRenderContext,
  ReactElement
>({
  requiredKinds: [
    "image",
    "file",
    "terminal",
    "review-comment",
    "preview-annotation",
    "thread",
    "model",
  ],
  handlers: [
    {
      kind: "terminal",
      canRender: (entry) => entry.kind === "terminal",
      render: (entry, context, definition) =>
        entry.kind === "terminal" ? (
          <ComposerPendingTerminalContextChip
            context={entry.record}
            detailsMode={definition.capabilities.details}
          />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "image",
      canRender: (entry) => entry.kind === "image",
      render: (entry, context) =>
        entry.kind === "image" ? (
          <ImageContextChip record={entry.record} upload={entry.upload} />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "file",
      canRender: (entry) => entry.kind === "file",
      render: (entry, context) =>
        entry.kind === "file" ? (
          <FileContextChip record={entry.record} upload={entry.upload} />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "review-comment",
      canRender: (entry) => entry.kind === "review-comment",
      render: (entry, context, definition) => {
        if (entry.kind !== "review-comment") {
          return <UnresolvedContextChip label={context.label} />;
        }
        const isPullRequest = isPullRequestSummaryContext(entry.record);
        if (isPullRequest && entry.record.pullRequest !== undefined) {
          return <PullRequestContextChip record={entry.record} />;
        }
        return (
          <ReviewCommentContextChip
            record={entry.record}
            isPullRequest={isPullRequest}
            detailsMode={definition.capabilities.details}
            kind={isPullRequest ? "pull-request" : "review-comment"}
          />
        );
      },
    },
    {
      kind: "preview-annotation",
      canRender: (entry) => entry.kind === "preview-annotation",
      render: (entry, context, definition) =>
        entry.kind === "preview-annotation" ? (
          <PreviewAnnotationContextChip
            annotation={entry.record}
            screenshot={entry.screenshot}
            detailsMode={definition.capabilities.details}
          />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "thread",
      canRender: (entry) => entry.kind === "thread",
      render: (entry, context) =>
        entry.kind === "thread" ? (
          <ThreadContextChip record={entry.record} unreadable={entry.unreadable} />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "model",
      canRender: (entry) => entry.kind === "model",
      render: (entry, context) =>
        entry.kind === "model" ? (
          <ModelContextChip record={entry.record} />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
    {
      kind: "environment",
      canRender: (entry) => entry.kind === "environment",
      render: (entry, context) =>
        entry.kind === "environment" ? (
          <EnvironmentContextChip record={entry.record} />
        ) : (
          <UnresolvedContextChip label={context.label} />
        ),
    },
  ],
  fallback: (_kind, _entry, context) => <UnresolvedContextChip label={context.label} />,
});

export function ComposerContextReferenceChip(props: {
  kind: string;
  contextId: string;
  label: string;
}): ReactElement {
  const records = use(ComposerContextRecordsContext);
  return composerContextPresentationRegistry.render(props.kind, records.get(props.contextId), {
    label: props.label,
  });
}
