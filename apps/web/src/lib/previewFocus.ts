export const FILE_PREVIEW_DIALOG_ID = "file-preview-dialog";
export const COMPOSER_FILE_PREVIEW_DIALOG_ID = "composer-file-preview-dialog";

export function isPreviewFocused(doc: Document = document): boolean {
  // File dialogs are modal: keys pressed in a menu over them are not for the chat behind them either.
  // Looked up by id because this runs on key presses, where a selector would walk the whole thread.
  if (
    doc.getElementById(FILE_PREVIEW_DIALOG_ID) ||
    doc.getElementById(COMPOSER_FILE_PREVIEW_DIALOG_ID)
  ) {
    return true;
  }
  const activeElement = doc.activeElement;
  if (!(activeElement instanceof HTMLElement)) return false;
  if (!activeElement.isConnected) return false;
  if (activeElement.tagName.toLowerCase() === "webview") return true;
  // Page overlays of a sheet-hosted browser render outside the panel, above its webview.
  if (activeElement.closest("[data-browser-surface-overlay]")) return true;
  return (
    activeElement.closest("[data-preview-panel-mode]") !== null &&
    activeElement.closest("[data-side-chat-pane], [data-terminal-owner]") === null
  );
}

/** Resolves preview shortcut labels as they apply while the preview owns focus. */
export const PREVIEW_FOCUS_SHORTCUT_OPTIONS = { context: { previewFocus: true } };

/** Narrower than isPreviewFocused, whose panel also hosts PR, diff, files and other surfaces. */
export function isBrowserSurfaceFocused(doc: Document = document): boolean {
  const activeElement = doc.activeElement;
  if (!(activeElement instanceof HTMLElement) || !activeElement.isConnected) return false;
  if (activeElement.tagName.toLowerCase() === "webview") return true;
  if (activeElement.closest("[data-browser-surface-overlay]")) return true;
  if (activeElement.closest("[data-terminal-owner]")) return false;
  const panel = activeElement.closest("[data-tabset-id], [data-preview-panel-mode]");
  return panel?.querySelector("[data-preview-view]") != null;
}

export function isPanelFindAvailable(doc: Document = document): boolean {
  if (isBrowserSurfaceFocused(doc)) return true;
  const panel = doc.activeElement?.closest("[data-tabset-id], [data-preview-panel-mode]");
  if (!panel) return false;
  return Array.from(panel.querySelectorAll("[data-panel-find-responder]")).some(
    (responder) => responder.getClientRects().length > 0,
  );
}
