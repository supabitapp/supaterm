import { SIZE_CHANGED_METHOD } from "./protocol.ts";

const READER_RESIZE_MS = 1000;

/** How far down the page reaches past its root box: positioned content does not stretch the box. */
function contentBottom() {
  const { body } = document;
  // In quirks mode the body's scrollHeight is the viewport's.
  if (!body || document.compatMode !== "CSS1Compat") return 0;
  // The body clips its own overflow once the root has an overflow for the viewport to use.
  const clips = [document.documentElement, body].every(
    (element) => getComputedStyle(element).overflowY !== "visible",
  );
  const clipped = clips ? body.scrollHeight : 0;
  // Content positioned against the viewport only counts once the body contains it.
  const { willChange } = body.style;
  body.style.willChange = "transform";
  const reach = body.scrollHeight;
  const { top } = body.getBoundingClientRect();
  body.style.willChange = willChange;
  return reach > clipped ? top + window.scrollY + reach * (body.currentCSSZoom ?? 1) : 0;
}

function contentHeight() {
  const root = document.documentElement;
  const boxHeight = root.getBoundingClientRect().height;
  // scrollHeight is rounded, so alone it can leave the frame a fraction short. Chromium then
  // gives trackpad swipes to the frame instead of the thread. Android WebView stretches it and
  // innerHeight alike on a page wider than its frame.
  if (root.scrollHeight > Math.max(root.clientHeight, window.innerHeight))
    return Math.ceil(Math.max(root.scrollHeight, boxHeight));
  const bottom = contentBottom();
  return Math.ceil(bottom > boxHeight + 1 ? bottom : boxHeight);
}

export function reportSize(send) {
  let lastWidth;
  let lastHeight;
  let readerActedAt = -Infinity;
  for (const type of ["click", "input", "keydown"]) {
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) readerActedAt = performance.now();
      },
      true,
    );
  }
  function measure() {
    const width = document.documentElement.clientWidth;
    const height = contentHeight();
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    const byReader = performance.now() - readerActedAt < READER_RESIZE_MS;
    send({ jsonrpc: "2.0", method: SIZE_CHANGED_METHOD, params: { height, width, byReader } });
  }

  const observer = window.ResizeObserver && new ResizeObserver(measure);
  observer?.observe(document.documentElement);
  function start() {
    if (document.body) observer?.observe(document.body);
    measure();
  }
  // A native WebView can inject this after the document has parsed.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  window.addEventListener("load", measure);
  // A fixed-width document can keep both observed boxes unchanged as its frame resizes.
  window.addEventListener("resize", () => {
    if (document.documentElement.clientWidth !== lastWidth) measure();
  });
}
