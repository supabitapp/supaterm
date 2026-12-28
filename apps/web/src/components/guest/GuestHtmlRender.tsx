import { GUEST_RENDER_ROUTE } from "@supaterm/contracts/guestShare";
import {
  type HtmlRenderReference,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_CONTAIN_SCROLL_FRAGMENT,
  htmlRenderFitHeight,
  htmlRenderHeightFollower,
  htmlRenderResult,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderContentHeight,
  readHtmlRenderLinkRequest,
} from "@supaterm/shared/htmlRender";
import { T, Var } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useHtmlRenderReveal } from "~/hooks/useHtmlRenderReveal";
import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { observeResize } from "~/lib/observeResize";
import type { GuestConnection } from "./guestConnection";
import { cn } from "~/lib/utils";

/**
 * A visual the agent published, as the guest sees it. The frame is sandboxed, so its scripts run
 * in an opaque origin: it can size itself and ask to open a web link, and it cannot read the link
 * or use the page's connection to the host.
 */
export function GuestHtmlRender({
  connection,
  itemId,
  reference,
}: {
  readonly connection: GuestConnection;
  readonly itemId: string;
  readonly reference: HtmlRenderReference;
}) {
  const theme = useHtmlRenderTheme();
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  const [contentHeight, setContentHeight] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const reveal = useHtmlRenderReveal(frameRef, contentHeight !== undefined || loaded);
  // The theme rides in the fragment for the first paint; later changes are posted. The page sits
  // inline among the shared messages, so its scrollIntoView calls are contained.
  const [src] = useState(
    () =>
      `/guest-render.html${htmlRenderThemeFragment(theme)}${HTML_RENDER_CONTAIN_SCROLL_FRAGMENT}`,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- measures the frame box and follows its width with a ResizeObserver before paint
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  }, []);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- posts theme changes to the iframe's window
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  }, [theme]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- loads the visual from the host and hands it to the frame once the frame is listening
  useEffect(() => {
    const abort = new AbortController();
    const html = connection
      .request(`${GUEST_RENDER_ROUTE}?item=${encodeURIComponent(itemId)}`, { signal: abort.signal })
      .then((response) => (response.ok ? response.text() : null))
      .catch(() => null);
    void html.then((content) => {
      if (content === null && !abort.signal.aborted) setFailed(true);
    });
    const onMessage = async (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || event.data?.supatermGuestRenderReady !== true) return;
      const content = await html;
      if (content !== null) frame.postMessage({ supatermGuestRender: content }, "*");
    };
    window.addEventListener("message", onMessage);
    return () => {
      abort.abort();
      window.removeEventListener("message", onMessage);
    };
  }, [connection, itemId]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- window message listener for the iframe's height reports and link requests
  useEffect(() => {
    const followHeight = htmlRenderHeightFollower();
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (frame === null || event.source !== frame.contentWindow) return;
      const height = readHtmlRenderContentHeight(event.data);
      if (height !== undefined) {
        followHeight(height, frame.clientWidth, setContentHeight);
        return;
      }
      // Only while the reader is using this frame, so a page cannot open links on its own.
      const link = readHtmlRenderLinkRequest(event.data);
      if (
        link === undefined ||
        document.activeElement !== frame ||
        navigator.userActivation?.isActive === false
      ) {
        return;
      }
      window.open(link.url, "_blank", "noopener,noreferrer");
      frame.contentWindow?.postMessage(htmlRenderResult(link.id), "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <div
      ref={boxRef}
      style={{
        height: htmlRenderFitHeight(reference, width, contentHeight),
      }}
    >
      {failed ? (
        <p className="flex size-full items-center justify-center rounded-lg border border-border text-xs text-muted-foreground select-none">
          <T>
            Unable to load <Var>{reference.title}</Var>
          </T>
        </p>
      ) : (
        <iframe
          ref={frameRef}
          src={src}
          title={reference.title}
          sandbox="allow-scripts allow-forms allow-popups allow-downloads"
          onLoad={() => setLoaded(true)}
          className={cn("block size-full rounded-lg border border-border", reveal)}
        />
      )}
    </div>
  );
}
