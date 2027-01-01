import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@supaterm/contracts/assistantCitations";
import { MessageId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { MessagesSquareIcon, QuoteIcon } from "@supaterm/icons";
import {
  htmlRenderClearSelectionMessage,
  htmlRenderSelectionActionMessage,
  type HtmlRenderBox,
  type HtmlRenderSelection,
} from "@supaterm/shared/htmlRender";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  captureAssistantTextSelection,
  createAssistantTextSelector,
  frameCitationSourceAnchor,
  withCiteClick,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import {
  intersectSelectionRects,
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { PRESENCE_POPUP_CLASS } from "../ui/popup-styles";
import type { HtmlRenderSelectionReport } from "./HtmlRenderFrame";
import { usePresence } from "~/hooks/usePresence";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { useGT } from "gt-react";

export interface AssistantSelectionToolbarHandle {
  citeSelection: (event: KeyboardEvent | null) => boolean;
  /** An HTML render's page reported its text selection, cleared it, or asked for the action. */
  reportRenderSelection: (messageId: MessageId, report: HtmlRenderSelectionReport) => void;
}

/** Where the shown selection lives. The host cannot read or clear one inside a render's page. */
type SelectionSource =
  | { readonly _tag: "document"; readonly anchor: AssistantCitationSourceAnchor }
  | {
      readonly _tag: "render";
      readonly anchor: AssistantCitationSourceAnchor | undefined;
      readonly frame: HTMLIFrameElement;
      /** Closes the expanded view. Absent for the inline render. */
      readonly collapse: (() => void) | undefined;
    };

type ClipRect = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

function focusableAction(toolbar: HTMLElement | null) {
  return toolbar && !toolbar.inert
    ? toolbar.querySelector<HTMLButtonElement>("button:enabled")
    : null;
}

/** The padding boxes of the ancestors from `from` up to `until` that clip their content. */
function ancestorClips(from: Element | null, until: Element | null): ClipRect[] {
  const clips: ClipRect[] = [];
  for (let element = from; element && element !== until; element = element.parentElement) {
    const style = getComputedStyle(element);
    const clipX = style.overflowX !== "visible";
    const clipY = style.overflowY !== "visible";
    if (!clipX && !clipY) continue;
    const bounds = element.getBoundingClientRect();
    const left = bounds.left + element.clientLeft;
    const top = bounds.top + element.clientTop;
    clips.push({
      left: clipX ? left : -Infinity,
      right: clipX ? left + element.clientWidth : Infinity,
      top: clipY ? top : -Infinity,
      bottom: clipY ? top + element.clientHeight : Infinity,
    });
  }
  return clips;
}

export function AssistantSelectionToolbar({
  ref,
  viewport,
  isWorking,
  threadRef,
  onCite,
  onAskInSideChat,
}: {
  ref?: Ref<AssistantSelectionToolbarHandle>;
  viewport: HTMLElement | null;
  isWorking: boolean;
  threadRef: ScopedThreadRef;
  onCite: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor | undefined,
  ) => boolean;
  /** Starts a side chat whose unsent draft cites the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => void;
}) {
  const gt = useGT();
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "releaseX" | "touchClearance"
    >;
    source: SelectionSource;
  } | null>(null);
  const renderReportRef = useRef<{
    messageId: MessageId;
    frame: HTMLIFrameElement;
    selection: HtmlRenderSelection;
    collapse: (() => void) | undefined;
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const presence = usePresence(selection);
  const setToolbar = (node: HTMLDivElement | null) => {
    toolbarRef.current = node;
    presence.props.ref(node);
  };
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();

  useImperativeHandle(
    ref,
    () => ({
      citeSelection(event) {
        const action = focusableAction(toolbarRef.current);
        if (
          !action ||
          (event &&
            isEditableFocused(event.target) &&
            (!viewport || !captureAssistantTextSelection(viewport, view.getSelection())))
        )
          return false;
        action.click();
        return true;
      },
      reportRenderSelection(messageId, { frame, event, collapse }) {
        const actions = actionsRef.current;
        if (event._tag === "selected") {
          if (!actions) return;
          renderReportRef.current = { messageId, frame, selection: event.selection, collapse };
          actions.selectionReported();
          return;
        }
        if (renderReportRef.current?.frame !== frame) return;
        if (event._tag === "focus-action") {
          focusableAction(toolbarRef.current)?.focus({ preventScroll: true });
          return;
        }
        // Focus moving to the action blurs the page, which clears its report. The quote stands.
        if (!event.scrolled && toolbarRef.current?.contains(view.document.activeElement)) return;
        renderReportRef.current = null;
        setSelection(null);
      },
    }),
    [view, viewport],
  );

  const offeredFrame =
    selection?.source._tag === "render" &&
    selection.citation.text.length <= ASSISTANT_CITATION_MAX_TEXT_LENGTH
      ? selection.source.frame
      : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tells the render's sandboxed page while an action is offered for its selection, so Tab pressed in the page can reach the button
  useEffect(() => {
    const page = offeredFrame?.contentWindow;
    if (!page) return;
    page.postMessage(htmlRenderSelectionActionMessage(true), "*");
    return () => page.postMessage(htmlRenderSelectionActionMessage(false), "*");
  }, [offeredFrame]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner. Layout size, not the rect,
    // which the entrance scale shrinks.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  }, [selection, view]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the working row can move the selection without a scroll or selectionchange
  useEffect(() => {
    if (!isWorking && toolbarRef.current) actionsRef.current?.refresh();
  }, [isWorking]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    // A render's page reports its own selection. The focused document owns the selection, so
    // the report stands only while its frame has focus.
    const updateFromRender = () => {
      const reported = renderReportRef.current;
      if (!reported) return false;
      const { frame, messageId, collapse } = reported;
      if (view.document.activeElement !== frame) {
        renderReportRef.current = null;
        return false;
      }
      const frameRect = frame.getBoundingClientRect();
      // The expanded view zooms its frame, so page pixels are not host pixels.
      const scaleX = frame.offsetWidth > 0 ? frameRect.width / frame.offsetWidth : 1;
      const scaleY = frame.offsetHeight > 0 ? frameRect.height / frame.offsetHeight : 1;
      const within = (value: number, max: number) => Math.min(Math.max(value, 0), max);
      const inHost = (box: HtmlRenderBox) => ({
        left: frameRect.left + within(box.left * scaleX, frameRect.width),
        top: frameRect.top + within(box.top * scaleY, frameRect.height),
        right: frameRect.left + within(box.right * scaleX, frameRect.width),
        bottom: frameRect.top + within(box.bottom * scaleY, frameRect.height),
      });
      // The expanded view sits in a dialog over the timeline, which does not clip it. The walk
      // stops at body, whose overflow applies to the window and not to its own box.
      const inline = collapse === undefined;
      const viewportRect = viewport.getBoundingClientRect();
      const { text } = reported.selection;
      const selector = createAssistantTextSelector(text, 0, text.length);
      if (
        !selector ||
        !isSelectionRectVisible(inHost(reported.selection.bounds), [
          frameRect,
          ...ancestorClips(frame.parentElement, inline ? viewport : view.document.body),
          ...(inline ? [viewportRect] : []),
        ])
      ) {
        clear();
        return true;
      }
      setSelection({
        source: {
          _tag: "render",
          frame,
          collapse,
          anchor: inline ? frameCitationSourceAnchor(frame, reported.selection.rect) : undefined,
        },
        citation: { version: 1, ...threadRef, messageId, ...selector },
        placement: {
          bounds: inline ? viewportRect : frameRect,
          selection: inHost(reported.selection.rect),
          anchorLeft: frameRect.left,
        },
      });
      return true;
    };
    const update = (releaseX: number | null, touchClearance: number) => {
      if (updateFromRender()) return;
      const nativeSelection = view.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection);
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips = [viewportRect, ...ancestorClips(node.parentElement, viewport)];
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSelection({
        source: {
          _tag: "document",
          anchor: { source: captured.source, range: captured.range, viewport },
        },
        citation: {
          version: 1,
          ...threadRef,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        placement: {
          bounds: {
            left: viewportRect.left,
            top: viewportRect.top,
            right: viewportRect.right,
            bottom: view.innerHeight,
          },
          selection: intersectSelectionRects(rect, [
            viewportRect,
            ...ancestorClips(
              common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement,
              viewport,
            ),
          ]),
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          releaseX,
          touchClearance,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      canHandleTouchSelection: (target) =>
        isElementOfAnyWindow(target) &&
        !target.closest("a, button, img, [role=button]") &&
        !isEditableFocused(target) &&
        captureAssistantTextSelection(viewport, view.getSelection())?.source.contains(target) ===
          true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    // The expanded view scrolls inside a dialog, outside the viewport the observer listens to.
    const onOuterScroll = (event: Event) => {
      const frame = renderReportRef.current?.frame;
      const scrolled = event.target;
      if (
        frame &&
        isElementOfAnyWindow(scrolled) &&
        scrolled.contains(frame) &&
        !viewport.contains(scrolled)
      ) {
        actions.scrolled(event);
      }
    };
    view.document.addEventListener("scroll", onOuterScroll, true);
    const focusActions = (event: KeyboardEvent) => {
      const toolbar = toolbarRef.current;
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        event.defaultPrevented ||
        !toolbar ||
        toolbar.contains(event.target as Node)
      ) {
        return;
      }
      const action = focusableAction(toolbar);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action.focus({ preventScroll: true });
    };
    view.document.addEventListener("keydown", focusActions, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("scroll", onOuterScroll, true);
      view.document.removeEventListener("keydown", focusActions, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
      renderReportRef.current = null;
    };
  }, [threadRef, view, viewport]);

  const shownSelection = presence.value;
  if (!shownSelection) return null;
  const tooLong = shownSelection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const { source } = shownSelection;
  const expanded = source._tag === "render" && source.collapse !== undefined;
  const dismiss = () => {
    actionsRef.current?.cancel();
    renderReportRef.current = null;
    setSelection(null);
  };
  const release = () => {
    if (source._tag === "render") {
      source.frame.contentWindow?.postMessage(htmlRenderClearSelectionMessage(), "*");
      source.collapse?.();
    } else {
      view.getSelection()?.removeAllRanges();
    }
    dismiss();
  };
  const cite = (event: MouseEvent<HTMLButtonElement>) => {
    const anchor = source.anchor && withCiteClick(source.anchor, event);
    if (tooLong || !onCite(shownSelection.citation, anchor)) return;
    release();
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat) return;
    onAskInSideChat(shownSelection.citation);
    release();
  };
  return createPortal(
    <div
      {...presence.props}
      ref={setToolbar}
      role="toolbar"
      aria-label={gt`Selection actions`}
      inert={presence.exiting}
      data-selection-action=""
      // The expanded view of a render is a media dialog, which sits above the timeline's layer.
      className={cn(
        PRESENCE_POPUP_CLASS,
        "fixed flex origin-top-left flex-wrap gap-0.5 rounded-lg p-0.5",
        expanded ? "z-[70]" : "z-50",
      )}
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Button
        data-assistant-cite-action={tooLong || presence.exiting ? "disabled" : "enabled"}
        type="button"
        size="xs-multiline"
        variant="ghost"
        className="max-w-full"
        disabled={tooLong}
        aria-label={
          tooLong
            ? gt`Selection is too long to annotate`
            : gt({ context: "verb, quotes selected code into the prompt" })`Quote`
        }
        onClick={cite}
      >
        <QuoteIcon aria-hidden="true" className="size-3.5" />
        {tooLong
          ? gt`Shorten selection`
          : gt({ context: "verb, quotes selected code into the prompt" })`Quote`}
      </Button>
      {onAskInSideChat ? (
        <Button
          type="button"
          size="xs-multiline"
          variant="ghost"
          className="max-w-full"
          disabled={tooLong}
          onClick={askInSideChat}
        >
          <MessagesSquareIcon aria-hidden="true" className="size-3.5" />
          {gt`Ask in side chat`}
        </Button>
      ) : null}
    </div>,
    portalContainer ?? document.body,
  );
}
