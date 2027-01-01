import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFitHeight,
  type HtmlRenderReference,
} from "@supaterm/shared/htmlRender";
import { useRef, useState, type ComponentProps } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { ExpandedPreviewDialog } from "./ExpandedPreviewDialog";

export function HtmlRenderDialog(props: {
  readonly src: string;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly onSelection?: ComponentProps<typeof HtmlRenderDocument>["onSelection"];
  readonly onComplete?: () => void;
  readonly onClose: () => void;
}) {
  const { title } = props.htmlRender;
  const { document } = useOwnerWindow();
  const [opener] = useState(() => document.activeElement);
  const popupRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);
  // Safari types at the text cursor, not at the focus, so a cursor left in the message box would
  // take the keys pressed here. It goes back on close, unless something else was selected since.
  const holdPopup = (popup: HTMLDivElement) => {
    popupRef.current = popup;
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    selection?.removeAllRanges();
    return () => {
      if (range && selection?.rangeCount === 0) selection.addRange(range);
    };
  };
  const [contentHeight, setContentHeight] = useState<number>();
  return (
    <ExpandedPreviewDialog
      title={title}
      fit={{
        initialWidth: HTML_RENDER_COLUMN_WIDTH,
        heightAtWidth: (width) => htmlRenderFitHeight(props.htmlRender, width, contentHeight),
      }}
      ref={holdPopup}
      initialFocus={popupRef}
      onClose={props.onClose}
    >
      <HtmlRenderDocument
        key={props.src}
        frameRef={previewRef}
        src={props.src}
        title={title}
        threadRef={props.threadRef}
        className="block size-full outline-none"
        awaitingHeight={contentHeight === undefined}
        onContentHeight={(height) => {
          setContentHeight(height);
          // Focus given to a frame before its page arrives stays with the blank document
          // the page replaces, so the popup holds it until the first height. A fast page
          // sends that while focus is still where it was before the popup opened.
          const active = document.activeElement;
          if (
            contentHeight === undefined &&
            (active === popupRef.current || active === opener || active === document.body)
          )
            previewRef.current?.focus({ preventScroll: true });
        }}
        {...(props.onComplete ? { onComplete: props.onComplete } : {})}
        onSelection={props.onSelection}
        onUnhandledEscape={props.onClose}
      />
    </ExpandedPreviewDialog>
  );
}
