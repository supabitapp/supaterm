import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import type { ResponseContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  assistantCitationExcerpt,
  assistantCitationLabel,
  serializeAssistantCitation,
} from "@supaterm/shared/assistantCitations";
import { Link, useNavigate } from "@tanstack/react-router";
import { PencilIcon, QuoteIcon } from "@supaterm/icons";
import {
  useEffect,
  useId,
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
import { isHTMLElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { ContextChip, ContextChipAction, ContextChipLabel } from "../ContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  AssistantCitationCommentEditor,
  type AssistantCitationCommentEditorHandle,
  type AssistantCitationSpeechTarget,
} from "./AssistantCitationCommentEditor";
import { resolveAssistantCitationCommentDismissal } from "./assistantCitationCommentDismissal";
import { observeAssistantCitationCommentSource } from "./AssistantCitationSource";
import { composerFloatingLayerProps } from "./composerEventScope";
import { textDirection } from "~/textDirection";
import { useGT } from "gt-react";

function useCitationSourceLinkProps(
  citation: AssistantCitation,
  threadRef: ScopedThreadRef | null,
) {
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
      openAssistantCitation(navigate, citation, threadRef);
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
  const rects = "frame" in range ? null : range.getClientRects();
  const rect = rects?.item(rects.length - 1) ?? range.getBoundingClientRect();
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

export function ResponseReplyBarLink({
  citation,
  threadRef,
}: {
  citation: AssistantCitation;
  /** The thread the composer writes to. */
  threadRef: ScopedThreadRef | null;
}) {
  const linkProps = useCitationSourceLinkProps(citation, threadRef);
  return (
    <Link {...linkProps} className="text-inherit no-underline hover:text-foreground">
      {assistantCitationLabel(citation)}
    </Link>
  );
}

export function ResponseReplyQuote({
  record,
  threadRef,
  copyMarkdown,
}: {
  record: ResponseContextRecord;
  /** The thread the reply shows in. */
  threadRef: ScopedThreadRef | null;
  copyMarkdown: string;
}) {
  const gt = useGT();
  const { citation } = record;
  const linkProps = useCitationSourceLinkProps(citation, threadRef);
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
  threadRef,
  composer = false,
  commentEditor,
}: {
  citation: AssistantCitation;
  /** The thread the chip shows in. */
  threadRef: ScopedThreadRef | null;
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
  const sourceLinkProps = useCitationSourceLinkProps(citation, threadRef);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);
  const commentPopupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusMovedToControlRef = useRef(false);
  const anchorName = `--citation-${useId()}`;
  const [scrolledSource, setScrolledSource] = useState<AssistantCitationSourceAnchor>();
  const [pencil, setPencil] = useState<{
    source: AssistantCitationSourceAnchor | null;
    contextElement: HTMLButtonElement;
    getBoundingClientRect: () => DOMRect;
  }>();
  const draftCommentRef = useRef<string | null>(null);
  const editorRef = useRef<AssistantCitationCommentEditorHandle>(null);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const commentOpen = commentEditor?.open ?? false;
  const sourceAnchor = commentEditor?.sourceAnchor;
  const source = pencil ? pencil.source : sourceAnchor;
  const activeSourceAnchor = pencil ? undefined : (scrolledSource ?? sourceAnchor);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops the uncommitted comment draft held in a ref once the parent closes the comment editor
  useEffect(() => {
    if (!commentOpen) return;
    return () => {
      draftCommentRef.current = null;
      setScrolledSource(undefined);
      setPencil(undefined);
    };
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
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- observes the cited DOM source while the comment editor is open and reacts when it disappears
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!commentOpen || !trigger) return;
    const composer = trigger.closest("[data-composer-rich-text]");
    const fallback = {
      contextElement: trigger,
      getBoundingClientRect: () => {
        const rect = trigger.getBoundingClientRect();
        const box = composer?.getBoundingClientRect();
        if (box) rect.y = Math.min(Math.max(rect.y, box.top), box.bottom - rect.height);
        return rect;
      },
    };
    if (!source) {
      const reconnect = () => {
        const anchor = findAssistantCitationSourceAnchor(view.document, citation);
        if (anchor || source === undefined) setPencil({ ...fallback, source: anchor });
      };
      reconnect();
      const timeline =
        view.document.querySelector(
          `[data-thread-find-key="${CSS.escape(scopedThreadKey(citation))}"]`,
        ) ??
        trigger.closest("[data-chat-canvas]")?.querySelector("[data-timeline-loading]")
          ?.parentElement;
      if (!timeline) return;
      const observer = new MutationObserver(reconnect);
      observer.observe(timeline, { childList: true, subtree: true });
      return () => observer.disconnect();
    }
    const { viewport, range, source: message } = source;
    const stopObserving = observeAssistantCitationCommentSource({
      anchor: source,
      anchorName,
      citation,
      onUnavailable: () => setPencil({ ...fallback, source: null }),
    });
    // Base UI tracks the pencil's scroll parents. The quote moves independently in the timeline.
    let previous = range.getBoundingClientRect();
    const updatePosition = () => {
      const quote = range.getBoundingClientRect();
      if (source === sourceAnchor) {
        const rect = resolveCommentAnchorRect(source);
        const bounds = viewport.getBoundingClientRect();
        if (
          rect.bottom > bounds.top &&
          rect.top < bounds.bottom &&
          rect.right > bounds.left &&
          rect.left < bounds.right
        ) {
          // The click stays still when a code block scrolls underneath it.
          const moved = quote.left !== previous.left || quote.right !== previous.right;
          if (source.clickedAt && moved) {
            setScrolledSource({ ...source });
          }
          previous = quote;
          setPencil(undefined);
          return;
        }
      }
      const popup = commentPopupRef.current?.getBoundingClientRect();
      const bottom = fallback.getBoundingClientRect().top - 4;
      const overlaps = (rect: DOMRect) =>
        popup && rect.top < bottom && rect.bottom > bottom - popup.height;
      const reposition = overlaps(previous) || overlaps(quote);
      previous = quote;
      setPencil((current) => (current && !reposition ? current : { ...fallback, source }));
    };
    const content = message.closest(".legend-list-content-container");
    const stopResize = observeResize(content ? [message, content] : message, updatePosition);
    updatePosition();
    viewport.addEventListener("scroll", updatePosition, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("scroll", updatePosition, { capture: true });
      stopResize();
      stopObserving();
    };
  }, [anchorName, citation, commentOpen, source, sourceAnchor, view]);
  const popupAnchor = activeSourceAnchor
    ? {
        // Cite can sit in the margin outside the clipped text column.
        contextElement: activeSourceAnchor.clickedAt
          ? (activeSourceAnchor.source.closest("[data-timeline-root]") ?? activeSourceAnchor.source)
          : activeSourceAnchor.source,
        getBoundingClientRect: () => resolveCommentAnchorRect(activeSourceAnchor),
      }
    : pencil;
  const label = assistantCitationExcerpt(citation);
  const { comment, ...quoted } = citation;
  return (
    <span
      className={cn(comment && "block min-w-0 max-w-full [&+br]:hidden")}
      contentEditable={false}
      data-markdown-copy={serializeAssistantCitation(citation)}
    >
      <ContextChip kind="citation" data-assistant-citation-chip={composer || undefined}>
        <SharedTooltipTrigger
          disabled={commentOpen}
          label={
            <span
              className="block max-h-64 max-w-80 overflow-y-auto whitespace-pre-wrap wrap-break-word"
              dir={textDirection(citation.text)}
            >
              {citation.text}
            </span>
          }
          render={
            <Link
              {...sourceLinkProps}
              data-markdown-copy={serializeAssistantCitation(quoted)}
              data-citation-excerpt=""
              className="inline-flex h-full min-w-0 items-center gap-[0.33em] rounded-sm text-inherit no-underline focus-visible:outline-2 focus-visible:outline-foreground"
              aria-label={gt`View cited assistant text: ${{ label }}`}
            />
          }
        >
          <QuoteIcon aria-hidden="true" />
          <ContextChipLabel className="max-w-[16em]" dir={textDirection(label)}>
            {label}
          </ContextChipLabel>
        </SharedTooltipTrigger>
        {commentEditor ? (
          <Popover
            open={commentEditor.open && !voiceSetupOpen}
            onOpenChange={(open, eventDetails) => {
              if (
                !open &&
                eventDetails.reason === "escape-key" &&
                (eventDetails.event.repeat ||
                  eventDetails.event.metaKey ||
                  eventDetails.event.ctrlKey ||
                  eventDetails.event.altKey ||
                  eventDetails.event.shiftKey)
              ) {
                eventDetails.cancel();
                return;
              }
              if (!open && !settleDraftOnClose(eventDetails.reason)) {
                eventDetails.cancel();
                return;
              }
              const focusTarget =
                eventDetails.reason === "focus-out" && "relatedTarget" in eventDetails.event
                  ? eventDetails.event.relatedTarget
                  : null;
              focusMovedToControlRef.current =
                isHTMLElementOfAnyWindow(focusTarget) && focusTarget.tabIndex >= 0;
              commentEditor.onOpenChange(open);
            }}
          >
            <PopoverTrigger
              ref={triggerRef}
              aria-label={
                citation.comment ? gt`Edit citation comment` : gt`Add comment to citation`
              }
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
                sideOffset={({ side, align, positioner }) => {
                  if (!source || !popupAnchor || (side !== "top" && side !== "bottom")) return 4;
                  const quote = source.range.getBoundingClientRect();
                  // Leave the 4px gap and Base UI's 6px collision padding on the preferred side.
                  const needed = positioner.height + 10;
                  // A quote can fill the window. Keep the editor usable if neither side fits.
                  if (Math.max(quote.top, view.innerHeight - quote.bottom) < needed) return 4;
                  const anchor = popupAnchor.getBoundingClientRect();
                  if (!activeSourceAnchor) {
                    if (side !== "top") return 4;
                    const viewport = source.viewport.getBoundingClientRect();
                    const right =
                      align === "start"
                        ? Math.min(anchor.left + positioner.width, view.innerWidth - 5)
                        : Math.max(anchor.right, positioner.width + 5);
                    if (
                      quote.bottom <= Math.max(viewport.top, anchor.top - positioner.height - 4) ||
                      quote.top >= Math.min(viewport.bottom, anchor.top - 4) ||
                      quote.left >= right ||
                      quote.right <= right - positioner.width
                    )
                      return 4;
                    return quote.top >= needed
                      ? anchor.top - quote.top + 4
                      : anchor.top - quote.bottom - positioner.height - 4;
                  }
                  if (side === "bottom") return Math.max(4, quote.bottom - anchor.bottom + 4);
                  const clearance = anchor.top - quote.top + 4;
                  const offset = source.clickedAt && saveOffset(commentPopupRef.current);
                  if (!offset) return Math.max(4, clearance);
                  // If the popup would shift sideways, keep the entire row clear of the pointer.
                  const right = anchor.right + offset.x;
                  const left = right - positioner.width;
                  const shifts = right > view.innerWidth - 8 || left < 8;
                  const top = anchor.top + offset.y - positioner.height;
                  if (
                    !shifts &&
                    (quote.right + 4 <= left || quote.left >= right + 4 || quote.bottom + 4 <= top)
                  )
                    return -offset.y;
                  return Math.max(shifts ? 4 : -offset.y, clearance);
                }}
                anchor={popupAnchor}
                scrollAnchor={
                  activeSourceAnchor && { element: activeSourceAnchor.source, name: anchorName }
                }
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
                        const focusMovedToControl = focusMovedToControlRef.current;
                        focusMovedToControlRef.current = false;
                        if (focusMovedToControl) return false;
                        const activeElement = view.document.activeElement;
                        if (
                          activeElement === view.document.body ||
                          (activeElement !== null &&
                            commentPopupRef.current?.contains(activeElement))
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
      {comment ? (
        <span className="whitespace-pre-wrap wrap-break-word" dir={textDirection(comment)}>
          {" "}
          {comment}
        </span>
      ) : null}
    </span>
  );
}
