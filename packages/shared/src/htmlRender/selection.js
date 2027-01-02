import {
  CLEAR_SELECTION_METHOD,
  FOCUS_SELECTION_ACTION_METHOD,
  MAX_REPORTED_SELECTION_LENGTH,
  SELECTION_ACTION_METHOD,
  SELECTION_CHANGED_METHOD,
} from "./protocol.ts";

const SELECTION_SETTLE_MS = 120;

const box = (rect) => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
});

// Reports a selection once it settles, never while it is being dragged, so the host hears of it
// once. Clears go out at once: on collapse, on blur, and when a scroll moves the selection.
// The text is trimmed before it is capped, so a capped length always means an oversized selection.
// Tab goes to the host only while it offers an action for the reported selection.
export function listenForSelection(send = (message) => window.parent.postMessage(message, "*")) {
  let dragging = false;
  let reported = false;
  let actionOffered = false;
  let settleTimer = 0;
  const post = (params) => send({ jsonrpc: "2.0", method: SELECTION_CHANGED_METHOD, params });
  let shown = false;
  // Escape can come before the event that reports the selection it closed.
  let dismissed = null;
  const ends = () => {
    const selection = getSelection();
    return [
      selection?.anchorNode,
      selection?.anchorOffset,
      selection?.focusNode,
      selection?.focusOffset,
    ];
  };
  const clearReported = (scrolled = false) => {
    actionOffered = false;
    if (!reported && !(scrolled && shown)) return;
    reported = false;
    if (scrolled) shown = false;
    post({ text: "", scrolled });
  };
  const report = () => {
    settleTimer = 0;
    if (dragging) return;
    const current = ends();
    if (dismissed?.every((end, index) => end === current[index])) return;
    dismissed = null;
    const selection = getSelection();
    const focused = document.activeElement;
    const text = selection?.rangeCount ? selection.toString().trim() : "";
    const editing =
      focused && (focused.isContentEditable || /^(?:INPUT|TEXTAREA)$/.test(focused.tagName));
    if (!text || editing || !document.hasFocus()) {
      clearReported();
      return;
    }
    const range = selection.getRangeAt(selection.rangeCount - 1);
    const bounds = range.getBoundingClientRect();
    const lines = Array.from(range.getClientRects()).filter(
      (line) => line.width > 0 && line.height > 0,
    );
    shown = true;
    reported = true;
    post({
      text: text.slice(0, MAX_REPORTED_SELECTION_LENGTH),
      rect: box(lines.at(-1) ?? bounds),
      bounds: box(bounds),
    });
  };
  const schedule = () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(report, SELECTION_SETTLE_MS);
  };
  const endDrag = (event) => {
    if (!event.isPrimary) return;
    dragging = false;
    schedule();
  };

  document.addEventListener("selectionchange", () => {
    clearReported();
    schedule();
  });
  window.addEventListener(
    "pointerdown",
    (event) => {
      dismissed = null;
      if (event.isPrimary && event.button === 0) dragging = true;
    },
    true,
  );
  window.addEventListener("pointerup", endDrag, true);
  window.addEventListener("pointercancel", endDrag, true);
  window.addEventListener("blur", () => {
    dragging = false;
    clearReported();
  });
  window.addEventListener("focus", schedule);
  window.addEventListener(
    "scroll",
    (event) => {
      if (!reported && !shown && !settleTimer) return;
      const selection = getSelection();
      const scrolled = event.target;
      const holdsSelection =
        !selection?.rangeCount ||
        !scrolled ||
        scrolled.nodeType !== 1 ||
        selection.getRangeAt(0).intersectsNode(scrolled);
      if (!holdsSelection) return;
      clearReported(true);
      schedule();
    },
    true,
  );
  window.addEventListener("message", ({ source, data }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0") return;
    if (data.method === CLEAR_SELECTION_METHOD) getSelection()?.removeAllRanges();
    else if (data.method === SELECTION_ACTION_METHOD)
      actionOffered = reported && data.params?.offered === true;
  });
  window.addEventListener("keydown", (event) => {
    // Firefox reports Select All again when everything is already selected. A non-Latin layout
    // sends another letter with the same code.
    const selectAll = event.key.toLowerCase() === "a" || event.code === "KeyA";
    if ((event.ctrlKey || event.metaKey) && selectAll && !event.isComposing) dismissed = null;
    if (event.key === "Escape" && !event.isComposing) {
      dismissed = ends();
      clearTimeout(settleTimer);
      clearReported();
      return;
    }
    const plainTab =
      event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    if (!actionOffered || !plainTab || !event.isTrusted || event.isComposing) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    window.parent.postMessage({ jsonrpc: "2.0", method: FOCUS_SELECTION_ACTION_METHOD }, "*");
  });
}
