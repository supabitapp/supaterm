export const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
export const OPEN_LINK_METHOD = "ui/open-link";
export const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
// Custom bridge forwards app shortcuts because focused frames otherwise capture them.
export const SHORTCUTS_METHOD = "supaterm/notifications/shortcuts";
export const KEY_DOWN_METHOD = "supaterm/notifications/keydown";
export const OPEN_IMAGE_METHOD = "supaterm/notifications/open-image";
export const SELECTION_CHANGED_METHOD = "supaterm/notifications/selection-changed";
export const FOCUS_SELECTION_ACTION_METHOD = "supaterm/notifications/focus-selection-action";
export const CLEAR_SELECTION_METHOD = "supaterm/notifications/clear-selection";
export const SELECTION_ACTION_METHOD = "supaterm/notifications/selection-action";
// One past ASSISTANT_CITATION_MAX_TEXT_LENGTH, so the host can tell an oversized selection from one
// that fits. Contracts would bloat the page bundle, so the citation limit test guards this copy.
export const MAX_REPORTED_SELECTION_LENGTH = 8_001;

export const THEME_FRAGMENT_KEY = "supaterm-theme";

export const CONTAIN_SCROLL_FRAGMENT_KEY = "supaterm-contain-scroll";

export const INERT_LINKS_FRAGMENT_KEY = "supaterm-inert-links";

export const FILE_PREVIEW_SCROLL_METHOD = "supaterm/notifications/file-preview-scroll";
export const FILE_PREVIEW_RESTORE_SCROLL_METHOD = "supaterm/file-preview/restore-scroll";
export const FILE_PREVIEW_SCROLL_RESTORED_METHOD =
  "supaterm/notifications/file-preview-scroll-restored";
