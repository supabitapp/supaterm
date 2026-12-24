import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import type { ResponseContextRecord } from "@supaterm/contracts/composerContext";
import {
  assistantCitationExcerpt,
  assistantCitationLabel,
  serializeAssistantCitation,
} from "@supaterm/shared/assistantCitations";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, PencilIcon, QuoteIcon } from "@supaterm/icons";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  findAssistantCitationSourceAnchor,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import {
  assistantCitationRoute,
  openAssistantCitation,
  useSideChatParentId,
} from "../../lib/assistantCitationNavigation";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "~/lib/utils";
import { ContextChip, ContextChipAction, ContextChipLabel } from "../ContextChip";
import { ContextChipPopover } from "../contextChipParts";
import { Button } from "../ui/button";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import {
  AssistantCitationCommentEditor,
  type AssistantCitationCommentEditorHandle,
  type AssistantCitationSpeechTarget,
} from "./AssistantCitationCommentEditor";
import { resolveAssistantCitationCommentDismissal } from "./assistantCitationCommentDismissal";
import { observeAssistantCitationCommentSource } from "./AssistantCitationSource";
import { composerFloatingLayerProps } from "./composerEventScope";
import { observeResize } from "~/lib/observeResize";
import { textDirection } from "~/textDirection";
import { T, useGT } from "gt-react";

function useCitationSourceLinkProps(citation: AssistantCitation) {
  const navigate = useNavigate();
  const parentThreadId = useSideChatParentId(
    scopeThreadRef(citation.environmentId, citation.threadId),
  );
  return {
    ...assistantCitationRoute(citation, parentThreadId),
    "data-markdown-copy": serializeAssistantCitation(citation),
    onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      openAssistantCitation(navigate, citation, parentThreadId);
    },
  };
}

// Send is optional and both labels are translated. Measure Save before placing it under the click.
function saveOffset(popup: HTMLElement | null) {
  const save = popup?.querySelector("[data-citation-save]");
  if (!popup || !save) return null;
  const button = save.getBoundingClientRect();
  const bounds = popup.getBoundingClientRect();
  const entranceScale = bounds.width / popup.offsetWidth;
  return {
    x: (bounds.right - button.left - button.width / 2) / entranceScale,
    y: (bounds.bottom - button.top - button.height / 2) / entranceScale,
  };
}

/** Where the comment popup attaches; its in-view check must use the same rect. */
function resolveCommentAnchorRect({ source, range, clickedAt }: AssistantCitationSourceAnchor) {
  const bounds = source.getBoundingClientRect();
  if (clickedAt) {
    return new DOMRect(bounds.left + clickedAt.x, bounds.top + clickedAt.y, 0, 0);
  }
  const rects = range.getClientRects();
  const rect = rects.item(rects.length - 1) ?? range.getBoundingClientRect();
  // Code blocks and tables scroll sideways inside the message, so the cited
  // text can end in their hidden overflow. Base UI only shifts the popup while
  // it still touches the anchor, so clamp the anchor to the message's width.
  const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
  const right = Math.max(Math.min(rect.right, bounds.right), left);
  return new DOMRect(left, rect.top, right - left, rect.height);
}

export const citationCardClassName =
  "block min-w-0 rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm text-muted-foreground! no-underline! wrap-break-word hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50";

export function CitationCardTitle({ children }: { children: ReactNode }) {
  return (
    <span className="block truncate text-xs font-medium text-foreground/80" dir="auto">
      {children}
    </span>
  );
}

export function ResponseReplyBarLink({ citation }: { citation: AssistantCitation }) {
  const linkProps = useCitationSourceLinkProps(citation);
  return (
    <Link {...linkProps} className="text-inherit no-underline hover:text-foreground">
      {assistantCitationLabel(citation)}
    </Link>
  );
}

export function ResponseReplyQuote({
  record,
  copyMarkdown,
}: {
  record: ResponseContextRecord;
  copyMarkdown: string;
}) {
  const gt = useGT();
  const { citation } = record;
  const linkProps = useCitationSourceLinkProps(citation);
  const title = record.subagents?.map((subagent) => subagent.title).join(", ");
  return (
    <Link
      {...linkProps}
      data-markdown-copy={copyMarkdown}
      data-citation-excerpt=""
      // The response is findable in its own message; here it is clamped and mostly hidden.
      data-thread-find-ignore
      className="mb-1.5 flex w-fit max-w-full min-w-0 flex-col border-s-2 border-muted-foreground/40 ps-2 text-xs/5 text-muted-foreground no-underline transition-colors duration-150 hover:border-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={gt`Go to the response this replies to: ${{ label: record.label }}`}
    >
      {title ? (
        <span className="truncate font-medium text-foreground/80" dir="auto">
          {title}
        </span>
      ) : null}
      <span className="line-clamp-2 wrap-break-word" dir={textDirection(citation.text)}>
        {citation.text.replace(/\s+/g, " ")}
      </span>
    </Link>
  );
}

export function AssistantCitationChip({
  citation,
  composer = false,
  commentEditor,
}: {
  citation: AssistantCitation;
  composer?: boolean;
  commentEditor?: {
    open: boolean;
    sourceAnchor?: AssistantCitationSourceAnchor | undefined;
    speechTarget?: AssistantCitationSpeechTarget | undefined;
    onOpenChange: (open: boolean) => void;
    onCancel?: () => void;
    onSave: (comment: string) => boolean;
    onSaveAndSend?: (comment: string) => boolean;
    onDraftChange?: (comment: string) => void;
    onRestoreFocus?: () => void;
  };
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const sourceLinkProps = useCitationSourceLinkProps(citation);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);
  const commentPopupRef = useRef<HTMLDivElement>(null);
  const draftCommentRef = useRef<string | null>(null);
  const editorRef = useRef<AssistantCitationCommentEditorHandle>(null);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const [unavailableSourceAnchor, setUnavailableSourceAnchor] =
    useState<AssistantCitationSourceAnchor | null>(null);
  const commentOpen = commentEditor?.open ?? false;
  const sourceAnchor = commentEditor?.sourceAnchor;
  const activeSourceAnchor = sourceAnchor === unavailableSourceAnchor ? undefined : sourceAnchor;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops the uncommitted comment draft held in a ref once the parent closes the comment editor
  useEffect(() => {
    if (!commentOpen) draftCommentRef.current = null;
  }, [commentOpen]);
  const settleDraft = (reason: string): boolean => {
    const dismissal = resolveAssistantCitationCommentDismissal({
      reason,
      draft: draftCommentRef.current,
      savedComment: citation.comment,
    });
    if (dismissal.kind === "commit") return commentEditor?.onSave(dismissal.comment) ?? true;
    return dismissal.kind !== "keep-open";
  };
  // Closing unmounts the editor, which would discard its dictation, so it stays open until that lands.
  const settleDraftOnClose = (reason: string): boolean => {
    if (reason === "escape-key") {
      if (editorRef.current?.confirmDiscard()) return false;
      editorRef.current?.cancelDictation();
      return settleDraft(reason);
    }
    const finishing = editorRef.current?.finish((comment) => {
      draftCommentRef.current = comment;
      if (settleDraft(reason)) commentEditor?.onOpenChange(false);
    });
    return !finishing && settleDraft(reason);
  };
  // The timeline virtualizes rows, so a vanished source is routine; the user may still be typing.
  const onSourceUnavailable = useEffectEvent(() => {
    if (sourceAnchor) setUnavailableSourceAnchor(sourceAnchor);
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- observes the cited DOM source while the comment editor is open and reacts when it disappears
  useEffect(() => {
    if (!commentOpen || sourceAnchor === unavailableSourceAnchor) return;
    const anchor = sourceAnchor ?? findAssistantCitationSourceAnchor(view.document, citation);
    if (!anchor) return;
    const stopObserving = observeAssistantCitationCommentSource({
      anchor,
      citation,
      onUnavailable: onSourceUnavailable,
    });
    if (!sourceAnchor) return stopObserving;
    // Base UI hides the popup once its anchor scrolls out of view, leaving focus in an unseen editor.
    const { viewport } = sourceAnchor;
    const checkInView = () => {
      const rect = resolveCommentAnchorRect(sourceAnchor);
      const bounds = viewport.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) onSourceUnavailable();
    };
    checkInView();
    viewport.addEventListener("scroll", checkInView, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("scroll", checkInView, { capture: true });
      stopObserving();
    };
  }, [citation, commentOpen, sourceAnchor, unavailableSourceAnchor, view]);
  const popupAnchor = activeSourceAnchor
    ? {
        // Cite can sit in the margin outside the clipped text column. Use the column itself
        // so only its ancestors clip the click point and timeline scrolls still move the popup.
        contextElement: activeSourceAnchor.clickedAt
          ? (activeSourceAnchor.source.closest("[data-timeline-root]") ?? activeSourceAnchor.source)
          : activeSourceAnchor.source,
        getBoundingClientRect: () => resolveCommentAnchorRect(activeSourceAnchor),
      }
    : undefined;
  const label = assistantCitationLabel(citation);
  const composerSourceLink = (
    <Link
      {...sourceLinkProps}
      className="inline-flex h-full min-w-0 items-center gap-[0.33em] rounded-sm text-inherit no-underline focus-visible:outline-2 focus-visible:outline-foreground"
      aria-label={gt`View cited assistant text: ${{ label }}`}
    >
      <QuoteIcon aria-hidden="true" />
      <ContextChipLabel className="max-w-[16em]" dir={textDirection(label)}>
        {label}
      </ContextChipLabel>
    </Link>
  );
  if (!composer) {
    const comment = citation.comment?.trim();
    if (comment) {
      const excerpt = assistantCitationExcerpt(citation);
      const { "data-markdown-copy": markdownCopy, ...annotationLinkProps } = sourceLinkProps;
      return (
        <span
          className="my-2.5 flex flex-col gap-1 first:mt-0 last:mb-0"
          data-markdown-copy={markdownCopy}
        >
          <Link
            {...annotationLinkProps}
            data-citation-excerpt=""
            className="flex min-w-0 max-w-full self-start border-s-2 border-muted-foreground/40 ps-2 text-xs/5 text-muted-foreground no-underline transition-colors duration-150 hover:border-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={gt`Go to quoted assistant text: ${{ excerpt }}`}
          >
            <span className="truncate" dir={textDirection(excerpt)}>
              {excerpt}
            </span>
          </Link>
          <span className="whitespace-pre-wrap wrap-break-word" dir={textDirection(comment)}>
            {comment}
          </span>
        </span>
      );
    }
    return (
      <ContextChipPopover
        kind="citation"
        icon={<QuoteIcon />}
        label={label}
        accessibleLabel={gt`Quoted assistant text: ${{ label }}`}
        copyMarkdown={serializeAssistantCitation(citation)}
      >
        <div className="flex max-h-[calc(var(--available-height)_-_1rem_-_2px)] flex-col items-start gap-3 p-1 text-sm">
          <AssistantCitationQuote citation={citation} />
          <PopoverClose
            render={<Button variant="outline" size="sm" render={<Link {...sourceLinkProps} />} />}
          >
            <ArrowUpRightIcon aria-hidden="true" />
            <T>Go to source</T>
          </PopoverClose>
        </div>
      </ContextChipPopover>
    );
  }
  return (
    <ContextChip
      kind="citation"
      contentEditable={false}
      data-assistant-citation-chip="true"
      data-markdown-copy={serializeAssistantCitation(citation)}
    >
      {composerSourceLink}
      {commentEditor ? (
        <Popover
          open={commentEditor.open && !voiceSetupOpen}
          onOpenChange={(open, eventDetails) => {
            if (!open && !settleDraftOnClose(eventDetails.reason)) {
              eventDetails.cancel();
              return;
            }
            commentEditor.onOpenChange(open);
          }}
        >
          <PopoverTrigger
            aria-label={citation.comment ? gt`Edit citation comment` : gt`Add comment to citation`}
            data-citation-comment-trigger="true"
            render={<ContextChipAction />}
          >
            <PencilIcon aria-hidden="true" />
          </PopoverTrigger>
          {commentEditor.open ? (
            <PopoverPopup
              // The editor stays mounted while its voice setup dialog replaces the popover.
              keepMounted
              {...composerFloatingLayerProps}
              side={activeSourceAnchor && !activeSourceAnchor.clickedAt ? "bottom" : "top"}
              align="end"
              alignOffset={
                activeSourceAnchor?.clickedAt
                  ? () => -(saveOffset(commentPopupRef.current)?.x ?? 0)
                  : undefined
              }
              sideOffset={
                activeSourceAnchor?.clickedAt
                  ? ({ side, positioner }) => {
                      const offset = saveOffset(commentPopupRef.current);
                      if (!offset || side !== "top") return 4;
                      // If the popup would shift sideways, keep the entire row clear of the pointer.
                      const right = resolveCommentAnchorRect(activeSourceAnchor).right + offset.x;
                      return right > view.innerWidth - 8 || right - positioner.width < 8
                        ? 4
                        : -offset.y;
                    }
                  : undefined
              }
              anchor={popupAnchor}
              initialFocus={() => {
                const input = commentInputRef.current;
                if (input) {
                  input.focus({ preventScroll: true });
                  input.setSelectionRange(input.value.length, input.value.length);
                  // Moving the caret doesn't scroll a long comment to it.
                  input.scrollTop = input.scrollHeight;
                }
                return false;
              }}
              finalFocus={
                commentEditor.onRestoreFocus
                  ? () => {
                      const activeElement = view.document.activeElement;
                      if (
                        activeElement === view.document.body ||
                        (activeElement !== null && commentPopupRef.current?.contains(activeElement))
                      ) {
                        commentEditor.onRestoreFocus?.();
                      }
                      return false;
                    }
                  : undefined
              }
              ref={commentPopupRef}
              aria-label={gt`Edit citation comment`}
              width="md"
              padding="compact"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <AssistantCitationCommentEditor
                key={serializeAssistantCitation(citation)}
                citation={citation}
                inputRef={commentInputRef}
                editorRef={editorRef}
                speechTarget={commentEditor.speechTarget}
                onVoiceSetupOpenChange={setVoiceSetupOpen}
                onDraftChange={(comment) => {
                  draftCommentRef.current = comment;
                  commentEditor.onDraftChange?.(comment);
                }}
                onSubmit={(comment) => {
                  if (!commentEditor.onSave(comment)) return false;
                  commentEditor.onOpenChange(false);
                  return true;
                }}
                {...(commentEditor.onSaveAndSend
                  ? {
                      onSubmitAndSend: (comment: string) => {
                        if (!commentEditor.onSaveAndSend?.(comment)) return false;
                        commentEditor.onOpenChange(false);
                        return true;
                      },
                    }
                  : {})}
                onCancel={() => {
                  if (commentEditor.onCancel) {
                    commentEditor.onCancel();
                  } else {
                    commentEditor.onOpenChange(false);
                  }
                }}
              />
            </PopoverPopup>
          ) : null}
        </Popover>
      ) : null}
    </ContextChip>
  );
}

function AssistantCitationQuote({ citation }: { citation: AssistantCitation }) {
  const [fade, setFade] = useState({ top: false, bottom: false });
  const updateFade = (element: HTMLElement) => {
    const top = element.scrollTop > 1;
    const bottom = element.scrollHeight - element.clientHeight - element.scrollTop > 1;
    setFade((current) =>
      current.top === top && current.bottom === bottom ? current : { top, bottom },
    );
  };
  const observeFade = (element: HTMLDivElement | null) =>
    element ? observeResize(element, () => updateFade(element)) : undefined;
  return (
    <div
      ref={observeFade}
      onScroll={(event) => updateFade(event.currentTarget)}
      className={cn(
        "max-h-64 min-h-0 self-stretch overflow-y-auto whitespace-pre-wrap wrap-break-word",
        getVirtualizedScrollFadeClassName(fade),
      )}
    >
      <blockquote
        className="border-l-2 border-border pl-3 text-muted-foreground"
        dir={textDirection(citation.text)}
      >
        {citation.text}
      </blockquote>
    </div>
  );
}
