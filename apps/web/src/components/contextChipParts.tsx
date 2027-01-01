import { referenceActions } from "./chat/referenceDrag";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestContextMetadata } from "@supaterm/contracts/composerContext";
import { fileCommentFirstLine } from "@supaterm/client-runtime/user-message";
import { isFileReviewSectionId } from "@supaterm/shared/reviewCommentFormat";
import {
  CircleDashedIcon,
  FilmIcon,
  ImageIcon,
  PaperclipIcon,
  RefreshCwIcon,
} from "@supaterm/icons";
import { type ComponentProps, type MouseEvent, type ReactNode } from "react";

import { PULL_REQUEST_STATE_PRESENTATION } from "~/components/pullRequest/pullRequestIcons";
import { useInlinePullRequestState } from "~/state/pullRequests";
import { pullRequestContextKindLabel } from "~/lib/composerContextRecords";
import { middleTruncateAttachmentName } from "./composerInlineChip";
import { PullRequestContextDetails } from "./PullRequestContextDetails";
import { ContextChip, ContextChipLabel, type ContextChipKind } from "./ContextChip";
import { Button } from "./ui/button";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "./ui/popover";
import { PullRequestLinkPreview } from "./pullRequest/PullRequestLinkPreview";
import { usePullRequestPreviewTarget } from "~/lib/openPullRequestLink";
import { useGT, useMessages } from "gt-react";
import { preloadPullRequestDetailPanel } from "./chat/rightPanelSurfacePreload";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function ContextChipShell({
  icon,
  label,
  tooltip,
  ...props
}: Omit<ComponentProps<typeof ContextChip>, "className" | "render"> & {
  icon: ReactNode;
  label: string;
  tooltip?: ReactNode;
}) {
  const chip = (
    <ContextChip
      data-context-unresolved={props.state === "unresolved" ? "true" : undefined}
      tabIndex={tooltip ? 0 : undefined}
      {...props}
    >
      {icon}
      <ContextChipLabel>{label}</ContextChipLabel>
    </ContextChip>
  );
  if (!tooltip) return chip;
  return <SharedTooltipTrigger render={chip} label={tooltip} className="whitespace-pre-wrap" />;
}

export function ContextChipPopover(props: {
  linkUrl?: string | undefined;
  kind: ContextChipKind;
  icon: ReactNode;
  label: string;
  copyMarkdown?: string | undefined;
  accessibleLabel: string;
  onPreload?: (() => void) | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <ContextChip
            kind={props.kind}
            render={
              <button
                type="button"
                {...(props.linkUrl
                  ? referenceActions(
                      { type: "link", url: props.linkUrl, title: props.label },
                      gt`Add to message`,
                    )
                  : {})}
              />
            }
            aria-label={gt`${{ label: props.accessibleLabel }}. Show details`}
            data-markdown-copy={props.copyMarkdown}
            onPointerEnter={props.onPreload}
            onFocus={props.onPreload}
          />
        }
      >
        {props.icon}
        <ContextChipLabel>{props.label}</ContextChipLabel>
      </PopoverTrigger>
      <PopoverPopup side="top" width="lg" padding="compact">
        <PopoverTitle className="sr-only">{props.accessibleLabel}</PopoverTitle>
        {props.children}
      </PopoverPopup>
    </Popover>
  );
}

/** Inside a comment's popover: shows the file at the line the comment starts on. */
export function OpenCommentedFile(props: {
  comment: {
    readonly sectionId: string;
    readonly filePath: string;
    readonly rangeLabel: string;
    readonly startIndex: number;
  };
  onOpen: (path: string, line: number) => void;
}) {
  const gt = useGT();
  const { comment } = props;
  if (!isFileReviewSectionId(comment.sectionId)) return null;
  return (
    <PopoverClose
      render={<Button variant="outline" size="sm" />}
      onClick={() => props.onOpen(comment.filePath, fileCommentFirstLine(comment))}
    >
      {gt`Open file`}
    </PopoverClose>
  );
}

export function PullRequestChip(props: {
  metadata: PullRequestContextMetadata;
  environmentId: EnvironmentId | null;
  projectId: ProjectId | undefined;
  label: string;
  copyMarkdown?: string;
  onOpen: (event: MouseEvent<HTMLElement>, url: string) => void;
}) {
  const gt = useGT();
  const previewTarget = usePullRequestPreviewTarget(
    props.environmentId,
    props.metadata.url,
    props.projectId,
  );
  const messages = useMessages();
  const liveState = useInlinePullRequestState(
    props.metadata.state === "merged" ? null : previewTarget,
  );
  const displayState =
    liveState ??
    (props.metadata.state === "open" && props.metadata.isDraft ? "draft" : props.metadata.state);
  const metadata = {
    ...props.metadata,
    state: displayState === "draft" ? ("open" as const) : displayState,
    isDraft: displayState === "draft",
  };
  const kindLabel = pullRequestContextKindLabel({ pullRequest: metadata }, messages);
  const StateIcon = PULL_REQUEST_STATE_PRESENTATION[displayState].Icon;
  const button = (
    <ContextChip
      kind={`pr-${displayState}`}
      render={<button type="button" />}
      aria-label={gt`Open ${{ kind: kindLabel }} ${{ label: props.label }}: ${{ title: props.metadata.title }}`}
      data-markdown-copy={props.copyMarkdown}
      onPointerEnter={preloadPullRequestDetailPanel}
      onFocus={preloadPullRequestDetailPanel}
      onClick={(event) => props.onOpen(event, props.metadata.url)}
      onAuxClick={(event) => props.onOpen(event, props.metadata.url)}
      {...(props.copyMarkdown === undefined
        ? {}
        : referenceActions(
            { type: "pull-request", pullRequest: props.metadata },
            gt`Add to message`,
          ))}
    >
      <StateIcon />
      <ContextChipLabel>{props.label}</ContextChipLabel>
    </ContextChip>
  );
  if (previewTarget !== null) {
    return (
      <PullRequestLinkPreview
        link={button}
        originalUrl={props.metadata.url}
        target={previewTarget}
        confirmBeforeOpen={false}
        fallback={<PullRequestContextDetails metadata={metadata} />}
      />
    );
  }
  return (
    <SharedTooltipTrigger
      render={button}
      label={
        <>
          <PullRequestContextDetails metadata={metadata} />
        </>
      }
    />
  );
}

/** An attachment where it was placed in the text: its name in the text's own color. */
function AttachmentReferenceLabel(props: { name: string; suffix?: string | null | undefined }) {
  return (
    <ContextChipLabel>
      {middleTruncateAttachmentName(props.name)}
      {props.suffix ? <span className="ms-[0.33em] text-3xs">{props.suffix}</span> : null}
    </ContextChipLabel>
  );
}

export function ImageChipButton({
  name,
  size,
  suffix,
  disabled,
  ...props
}: Omit<ComponentProps<typeof ContextChip>, "kind" | "render"> & {
  name: string;
  size: string;
  suffix?: string | null | undefined;
  disabled?: boolean | undefined;
}) {
  const gt = useGT();
  return (
    <ContextChip
      render={<button type="button" disabled={disabled} />}
      aria-label={
        suffix
          ? gt`Image attachment, ${{ name }}, ${{ size }}, ${{ status: suffix }}`
          : gt`Image attachment, ${{ name }}, ${{ size }}`
      }
      {...props}
    >
      <ImageIcon />
      <AttachmentReferenceLabel name={name} suffix={suffix} />
    </ContextChip>
  );
}

export function FileChip(props: {
  name: string;
  isVideo: boolean;
  accessibleLabel: string;
  tooltip: string;
  suffix?: string | null;
  copyMarkdown?: string;
  disabled?: boolean;
  error?: boolean;
  unresolved?: boolean;
  onOpen?: (() => void) | undefined;
}) {
  const state = props.unresolved
    ? ("unresolved" as const)
    : props.error
      ? ("invalid" as const)
      : null;
  const content = (
    <>
      {props.unresolved ? (
        <CircleDashedIcon />
      ) : props.error ? (
        <RefreshCwIcon />
      ) : props.isVideo ? (
        <FilmIcon />
      ) : (
        <PaperclipIcon />
      )}
      <AttachmentReferenceLabel name={props.name} suffix={props.suffix} />
    </>
  );
  const attributes = {
    ...(state ? { state } : {}),
    "aria-label": [props.accessibleLabel, props.suffix].filter(Boolean).join(", "),
    "data-markdown-copy": props.copyMarkdown,
    "data-context-unresolved": props.unresolved ? "true" : undefined,
  } as const;
  return (
    <SharedTooltipTrigger
      render={
        props.onOpen ? (
          <ContextChip
            render={<button type="button" disabled={props.disabled} />}
            onClick={props.onOpen}
            {...attributes}
          >
            {content}
          </ContextChip>
        ) : (
          <ContextChip tabIndex={0} {...attributes}>
            {content}
          </ContextChip>
        )
      }
      label={props.tooltip}
      className="whitespace-pre-wrap"
    />
  );
}

export function UnresolvedChip(props: { label: string; tooltip: string; copyMarkdown?: string }) {
  const gt = useGT();
  return (
    <ContextChipShell
      icon={<CircleDashedIcon />}
      label={props.label}
      state="unresolved"
      aria-label={gt`Unavailable context, ${{ label: props.label }}`}
      data-markdown-copy={props.copyMarkdown}
      tooltip={props.tooltip}
    />
  );
}
