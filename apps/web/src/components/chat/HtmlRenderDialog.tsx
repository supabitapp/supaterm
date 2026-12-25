import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFitHeight,
  type HtmlRenderReference,
} from "@supaterm/shared/htmlRender";
import { useRef, useState, type ComponentProps } from "react";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { ExpandedPreviewDialog } from "./ExpandedPreviewDialog";

export function HtmlRenderDialog(props: {
  readonly onAskInSideChat?: ((text: string) => boolean) | undefined;
  readonly onCite?: ((text: string) => boolean) | undefined;
  readonly src: string;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly onSelection?: ComponentProps<typeof HtmlRenderDocument>["onSelection"];
  readonly onComplete?: () => void;
  readonly onClose: () => void;
}) {
  const { title } = props.htmlRender;
  const previewRef = useRef<HTMLIFrameElement>(null);
  const [contentHeight, setContentHeight] = useState<number>();
  return (
    <ExpandedPreviewDialog
      title={title}
      fit={{
        initialWidth: HTML_RENDER_COLUMN_WIDTH,
        heightAtWidth: (width) => htmlRenderFitHeight(props.htmlRender, width, contentHeight),
      }}
      initialFocus={previewRef}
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
        onContentHeight={(height) => setContentHeight(height)}
        {...(props.onComplete ? { onComplete: props.onComplete } : {})}
        onSelection={props.onSelection}
        onUnhandledEscape={props.onClose}
      />
    </ExpandedPreviewDialog>
  );
}
