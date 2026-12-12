import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@supaterm/contracts";

import {
  SUPATERM_DARK_THEME_COLORS,
  SUPATERM_LIGHT_THEME_COLORS,
  type ThemeAppearance,
  type ThemeColors,
} from "./themePalettes.ts";
import { GENERIC_MIME_TYPES } from "./image.ts";
import { EVENT_CODE_SHORTCUT_KEYS } from "./keybindings.ts";
import { graphemeCutIndex } from "./String.ts";

export const HTML_RENDER_TOOL_NAME = "html_render";
export const HTML_RENDER_MIN_HEIGHT = 80;
export const HTML_RENDER_MAX_HEIGHT = 2000;
// A client fits the frame to the live page up to this height. It only stops a
// page that grows with its frame, since vh units are rejected at publish.
export const HTML_RENDER_MAX_FIT_HEIGHT = 20_000;
export const HTML_RENDER_MAX_TITLE_LENGTH = 200;

export interface HtmlRenderReference {
  readonly attachmentId: string;
  readonly title: string;
  readonly height: number;
  readonly heights?: ReadonlyArray<readonly [width: number, height: number]>;
}

export const HTML_RENDER_MEASURE_WIDTHS = [320, 375, 430, 520, 640, 728, 860, 1000, 1144] as const;

export const HTML_RENDER_COLUMN_WIDTH = 728;

const MAX_MEASURED_HEIGHTS = 24;

function readMeasuredHeights(value: unknown) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEASURED_HEIGHTS) {
    return undefined;
  }
  const heights = value.flatMap((entry) =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    Number.isInteger(entry[0]) &&
    entry[0] >= 1 &&
    entry[0] <= 10_000 &&
    typeof entry[1] === "number" &&
    Number.isFinite(entry[1])
      ? [[entry[0] as number, clampHtmlRenderHeight(entry[1])] as const]
      : [],
  );
  return heights.length === value.length
    ? [...heights].sort((left, right) => left[0] - right[0])
    : undefined;
}

export function readHtmlRenderReference(value: unknown): HtmlRenderReference | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { attachmentId, title, height, heights } = value as Record<string, unknown>;
  if (
    typeof attachmentId !== "string" ||
    attachmentId.length === 0 ||
    attachmentId.length > 256 ||
    typeof title !== "string" ||
    typeof height !== "number" ||
    !Number.isFinite(height)
  ) {
    return undefined;
  }
  const measured = readMeasuredHeights(heights);
  return {
    attachmentId,
    title: title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || "HTML",
    height: clampHtmlRenderHeight(height),
    ...(measured === undefined ? {} : { heights: measured }),
  };
}

export function htmlRenderReferencesEqual(left: HtmlRenderReference, right: HtmlRenderReference) {
  return (
    left.attachmentId === right.attachmentId &&
    left.title === right.title &&
    left.height === right.height &&
    (left.heights ?? []).length === (right.heights ?? []).length &&
    (left.heights ?? []).every(
      ([width, height], index) =>
        right.heights?.[index]?.[0] === width && right.heights[index][1] === height,
    )
  );
}

// Use the taller neighboring measurement because breakpoints can select either height.
function measuredHeight(heights: NonNullable<HtmlRenderReference["heights"]>, width: number) {
  const above = heights.findIndex(([measuredWidth]) => measuredWidth >= width);
  if (above === -1) return heights[heights.length - 1]![1];
  const low = heights[above]![0] === width ? above : Math.max(0, above - 1);
  return Math.max(heights[low]![1], heights[above]![1]);
}

/**
 * A page even a few pixels taller than its frame scrolls inside it and takes
 * the reader's scroll, so the frame fits the page. A client that measured the
 * live page passes `contentHeight`, which wins over the agent's height: client
 * fonts often wrap the page taller than the server or agent measured it.
 */
export function htmlRenderFrameHeight(
  reference: HtmlRenderReference,
  width: number,
  contentHeight?: number,
) {
  if (contentHeight !== undefined) {
    return Math.min(
      HTML_RENDER_MAX_FIT_HEIGHT,
      Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(contentHeight)),
    );
  }
  const heights = reference.heights;
  if (heights === undefined || heights.length === 0) {
    return clampHtmlRenderHeight(reference.height);
  }
  const cap =
    measuredHeight(heights, HTML_RENDER_COLUMN_WIDTH) > reference.height
      ? reference.height
      : HTML_RENDER_MAX_HEIGHT;
  return clampHtmlRenderHeight(Math.min(cap, measuredHeight(heights, width)));
}

export function htmlRenderFileName(title: string) {
  const name = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/\p{Surrogate}$/u, "")
    .trim();
  return `${name || "Page"}.html`;
}

export function clampHtmlRenderHeight(height: number): number {
  return Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)));
}

export interface HtmlRenderFonts {
  readonly sans: string;
  readonly mono: string;
}

export const HTML_RENDER_DEFAULT_FONTS: HtmlRenderFonts = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  // Concrete names only: some engines alias `ui-monospace` to the proportional UI font.
  mono: '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
};

/** Arial-metric substitutes keep measured wrapping close to client system fonts. */
export const HTML_RENDER_MEASURE_FONTS: HtmlRenderFonts = {
  sans: '"Liberation Sans", Arimo, Arial, Helvetica, sans-serif',
  mono: '"Liberation Mono", Cousine, Menlo, Consolas, monospace',
};

export interface HtmlRenderTheme {
  readonly appearance: ThemeAppearance;
  readonly variables: Readonly<Record<string, string>>;
}

// Fixed, not themed: an accent can be gray or match another series. The order keeps
// neighbors apart under protanopia and deuteranopia (OKLab ΔE×100 ≥ 8, ≥ 15 with full
// color vision), the first three apart pairwise, and every series at 3:1 on the canvas.
const FIXED_COLORS = {
  light: {
    success: "#10b981",
    successForeground: "#047857",
    info: "#3b82f6",
    infoForeground: "#1d4ed8",
    chart: ["#155dfc", "#f54900", "#0092b8", "#5ea500", "#ad46ff", "#e60076"],
  },
  dark: {
    success: "#10b981",
    successForeground: "#34d399",
    info: "#3b82f6",
    infoForeground: "#60a5fa",
    chart: ["#155dfc", "#f54900", "#0092b8", "#5ea500", "#ad46ff", "#f6339a"],
  },
} as const;

type Rgb = readonly [number, number, number];

function parseHexColor(color: string): Rgb | undefined {
  if (!/^#[0-9a-f]{6}$/iu.test(color)) return undefined;
  const channel = (offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [first, second] = [luminance(a), luminance(b)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** Moves `color` toward white or black until lines drawn with it reach WCAG's 3:1 on `background`. */
function graphicColorOn(color: string, background: string): string {
  const ink = parseHexColor(color);
  const paper = parseHexColor(background);
  if (ink === undefined || paper === undefined || contrastRatio(ink, paper) >= 3) return color;
  const target = contrastRatio([255, 255, 255], paper) >= contrastRatio([0, 0, 0], paper) ? 255 : 0;
  let mixed = ink;
  for (let step = 1; step <= 20 && contrastRatio(mixed, paper) < 3; step += 1) {
    const toward = (value: number) => Math.round(value + ((target - value) * step) / 20);
    mixed = [toward(ink[0]), toward(ink[1]), toward(ink[2])];
  }
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Uses app tokens, except --accent is the brand color rather than a neutral hover surface. */
export function htmlRenderTheme(
  colors: ThemeColors,
  appearance: ThemeAppearance,
  fonts: HtmlRenderFonts = HTML_RENDER_DEFAULT_FONTS,
): HtmlRenderTheme {
  const fixed = FIXED_COLORS[appearance];
  const accent = graphicColorOn(colors.accent, colors.canvas);
  return {
    appearance,
    variables: {
      "--background": colors.canvas,
      "--foreground": colors.text,
      "--muted": colors.muted,
      "--muted-foreground": colors.mutedForeground,
      "--card": colors.surface,
      "--card-foreground": colors.text,
      "--popover": colors.surfaceOverlay,
      "--popover-foreground": colors.text,
      "--secondary": colors.secondary,
      "--secondary-foreground": colors.secondaryForeground,
      "--border": colors.border,
      "--input": colors.input,
      "--ring": colors.focus,
      "--primary": colors.messageAction,
      "--primary-foreground": colors.messageActionForeground,
      "--accent": accent,
      "--accent-foreground": colors.accentForeground,
      "--accent-surface": colors.accentSurface,
      "--accent-surface-foreground": colors.accentSurfaceForeground,
      "--destructive": colors.error,
      "--destructive-foreground": colors.errorForeground,
      "--destructive-surface": colors.errorSurface,
      "--warning": colors.warning,
      "--warning-foreground": colors.warningForeground,
      "--warning-surface": colors.warningSurface,
      "--success": fixed.success,
      "--success-foreground": fixed.successForeground,
      "--info": fixed.info,
      "--info-foreground": fixed.infoForeground,
      "--code-background": colors.codeBackground,
      "--code-foreground": colors.codeForeground,
      "--link": "var(--info-foreground)",
      "--grid": "color-mix(in oklab, var(--foreground) 8%, transparent)",
      "--chart-context": "color-mix(in oklab, var(--muted-foreground) 65%, var(--background))",
      ...Object.fromEntries(fixed.chart.map((color, index) => [`--chart-${index + 1}`, color])),
      "--radius": "0.625rem",
      "--font-sans": fonts.sans,
      "--font-mono": fonts.mono,
    },
  };
}

export const HTML_RENDER_THEME_GUIDE = [
  "Use theme CSS variables on :root, not fixed colors:",
  "--background, --foreground, --muted, --card, --popover, --secondary, --border, --ring, --primary, --accent, --destructive, --warning, --success, --info, --code-background",
  "(most have a matching -foreground; accent, destructive, and warning also have -surface),",
  "--chart-1 to --chart-6, --radius, --font-sans, --font-mono.",
  "The base sheet sets background, text, and font.",
].join(" ");

export const HTML_RENDER_LAYOUT_GUIDE = [
  `Frame width is reply width (${HTML_RENDER_COLUMN_WIDTH}px desktop, about 360px phones), on the thread background.`,
  "Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding. This wins over any rule that sets a page background.",
  "Supaterm adds an overridable 8px html gutter for selection rings and shadows. Use fluid widths within it.",
  "A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights.",
  "Let content set the height. Do not use vh units or height:100% on html or body. Both are rejected or loop.",
].join(" ");

const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
const OPEN_LINK_METHOD = "ui/open-link";
const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
// Custom bridge forwards app shortcuts because focused frames otherwise capture them.
const SHORTCUTS_METHOD = "supaterm/notifications/shortcuts";
const KEY_DOWN_METHOD = "supaterm/notifications/keydown";
const OPEN_IMAGE_METHOD = "supaterm/notifications/open-image";
const SELECTION_CHANGED_METHOD = "supaterm/notifications/selection-changed";
const FOCUS_SELECTION_ACTION_METHOD = "supaterm/notifications/focus-selection-action";
const CLEAR_SELECTION_METHOD = "supaterm/notifications/clear-selection";
const SELECTION_ACTION_METHOD = "supaterm/notifications/selection-action";
// One past the limit, so the host can tell an oversized selection from one that fits.
const MAX_REPORTED_SELECTION_LENGTH = ASSISTANT_CITATION_MAX_TEXT_LENGTH + 1;

export const HTML_RENDER_FULLSCREEN_PARAM = "supaterm-fullscreen";

// Served with the fullscreen document so previously published pages get the bridge too.
export const HTML_RENDER_ESCAPE_SCRIPT = `<script>
if (window.parent !== window) {
  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.key !== "Escape" || event.isComposing || event.repeat ||
        document.fullscreenElement || document.querySelector(":modal")) return;
    // Register during capture to run after the page's existing bubble listeners.
    const forward = (bubbled) => {
      if (bubbled !== event || event.defaultPrevented || event.cancelBubble) return;
      window.parent.postMessage({
        jsonrpc: "2.0",
        method: ${JSON.stringify(KEY_DOWN_METHOD)},
        params: { key: event.key, code: event.code },
      }, "*");
    };
    window.addEventListener("keydown", forward);
    setTimeout(() => window.removeEventListener("keydown", forward));
  }, true);
}
</script>`;

export function readHtmlRenderContentHeight(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== SIZE_CHANGED_METHOD) return undefined;
  const height =
    typeof params === "object" && params !== null
      ? (params as { height?: unknown }).height
      : undefined;
  return typeof height === "number" && Number.isFinite(height) && height > 0 ? height : undefined;
}

export function readHtmlRenderLinkRequest(data: unknown):
  | {
      readonly id: string | number;
      readonly url: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
    }
  | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, id, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== OPEN_LINK_METHOD) return undefined;
  if (typeof id !== "string" && typeof id !== "number") return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { url, metaKey, ctrlKey } = params as Record<string, unknown>;
  return typeof url === "string" && /^https?:\/\//i.test(url)
    ? { id, url, metaKey: metaKey === true, ctrlKey: ctrlKey === true }
    : undefined;
}

interface HtmlRenderImage {
  readonly src: string;
  readonly name: string;
}

function isHtmlRenderImageSource(src: string): boolean {
  if (/^https?:\/\//i.test(src)) return true;
  if (!/^data:/i.test(src)) return false;
  const end = src.search(/[;,]/);
  if (end < 0) return false;
  // Browsers sniff the bytes of untyped or generic data URLs, so the page renders them.
  const mimeType = src.slice(5, end).trim().toLowerCase();
  return mimeType.startsWith("image/") || mimeType === "" || GENERIC_MIME_TYPES.has(mimeType);
}

function readHtmlRenderImage(src: unknown, name: unknown): HtmlRenderImage | undefined {
  if (typeof src !== "string" || !isHtmlRenderImageSource(src)) return undefined;
  const trimmed = typeof name === "string" ? name.trim() : "";
  // The page sends any alt text; never end the label inside a grapheme cluster.
  const characters = Array.from(trimmed);
  let end = 0;
  for (let units = 0; end < characters.length; end++) {
    units += characters[end]!.length;
    if (units > HTML_RENDER_MAX_TITLE_LENGTH) break;
  }
  const label = characters.slice(0, graphemeCutIndex(characters, end)).join("");
  return { src, name: label || "Image" };
}

/**
 * Published local images arrive as `data:image/` URLs. `images` and `index` carry the
 * page's other images; a page bootstrapped by an older server sends only `src` and `name`.
 */
export function readHtmlRenderImageRequest(
  data: unknown,
): { readonly images: ReadonlyArray<HtmlRenderImage>; readonly index: number } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== OPEN_IMAGE_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { src, name, images, index } = params as Record<string, unknown>;
  const clicked = readHtmlRenderImage(src, name);
  if (clicked === undefined) return undefined;
  const gallery: HtmlRenderImage[] = [];
  let at = -1;
  if (Array.isArray(images)) {
    images.forEach((entry: unknown, position) => {
      if (typeof entry !== "object" || entry === null) return;
      const image = readHtmlRenderImage(
        (entry as Record<string, unknown>).src,
        (entry as Record<string, unknown>).name,
      );
      if (image === undefined) return;
      if (position === index) at = gallery.length;
      gallery.push(image);
    });
  }
  return at >= 0 && gallery[at]?.src === clicked.src
    ? { images: gallery, index: at }
    : { images: [clicked], index: 0 };
}

export interface HtmlRenderBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Boxes are in the page's own viewport coordinates. */
export interface HtmlRenderSelection {
  /** Trimmed, and one character past the citation limit when the selection was longer. */
  readonly text: string;
  /** The last line box, where the annotate action sits. */
  readonly rect: HtmlRenderBox;
  /** The whole selection, which decides whether any of it is on screen. */
  readonly bounds: HtmlRenderBox;
}

function readHtmlRenderBox(value: unknown): HtmlRenderBox | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { left, top, right, bottom } = value as Record<string, unknown>;
  return typeof left === "number" &&
    typeof top === "number" &&
    typeof right === "number" &&
    typeof bottom === "number" &&
    [left, top, right, bottom].every(Number.isFinite) &&
    right >= left &&
    bottom >= top
    ? { left, top, right, bottom }
    : undefined;
}

/** What a page says about its text selection. */
export type HtmlRenderSelectionEvent =
  | { readonly _tag: "selected"; readonly selection: HtmlRenderSelection }
  | { readonly _tag: "cleared" }
  /** Tab was pressed while the host offers an action for the selection. */
  | { readonly _tag: "focus-action" };

/**
 * A page can report any text, so it is trimmed and then capped here: a text at the cap is
 * oversized, never a shorter one that lost its end.
 */
export function readHtmlRenderSelectionEvent(data: unknown): HtmlRenderSelectionEvent | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0") return undefined;
  if (method === FOCUS_SELECTION_ACTION_METHOD) return { _tag: "focus-action" };
  if (method !== SELECTION_CHANGED_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { text, rect, bounds } = params as Record<string, unknown>;
  if (typeof text !== "string") return undefined;
  const quote = text.trim().slice(0, MAX_REPORTED_SELECTION_LENGTH);
  if (quote.length === 0) return { _tag: "cleared" };
  const line = readHtmlRenderBox(rect);
  const box = readHtmlRenderBox(bounds);
  return line && box
    ? { _tag: "selected", selection: { text: quote, rect: line, bounds: box } }
    : undefined;
}

export function htmlRenderClearSelectionMessage() {
  return { jsonrpc: "2.0", method: CLEAR_SELECTION_METHOD } as const;
}

/**
 * Tells the page whether the host offers an action for its selection. Only then does the page
 * hand Tab to the host, so Tab keeps moving through the page wherever no action is offered.
 */
export function htmlRenderSelectionActionMessage(offered: boolean) {
  return { jsonrpc: "2.0", method: SELECTION_ACTION_METHOD, params: { offered } } as const;
}

export function readHtmlRenderKeyDown(data: unknown):
  | {
      readonly key: string;
      readonly code: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
      readonly shiftKey: boolean;
      readonly altKey: boolean;
      readonly repeat: boolean;
    }
  | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== KEY_DOWN_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { key, code, metaKey, ctrlKey, shiftKey, altKey, repeat } = params as Record<
    string,
    unknown
  >;
  if (typeof key !== "string" || typeof code !== "string") return undefined;
  return {
    key,
    code,
    metaKey: metaKey === true,
    ctrlKey: ctrlKey === true,
    shiftKey: shiftKey === true,
    altKey: altKey === true,
    repeat: repeat === true,
  };
}

export interface HtmlRenderShortcut {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export function htmlRenderShortcutsMessage(
  shortcuts: ReadonlyArray<HtmlRenderShortcut>,
  blocked: ReadonlyArray<HtmlRenderShortcut>,
) {
  return { jsonrpc: "2.0", method: SHORTCUTS_METHOD, params: { shortcuts, blocked } } as const;
}

export function htmlRenderResult(id: string | number) {
  return { jsonrpc: "2.0", id, result: {} } as const;
}

const THEME_FRAGMENT_KEY = "supaterm-theme";
const SELECTION_SETTLE_MS = 120;

export function htmlRenderThemeFragment(theme: HtmlRenderTheme): string {
  return `#${THEME_FRAGMENT_KEY}=${encodeURIComponent(JSON.stringify(theme))}`;
}

const CONTAIN_SCROLL_FRAGMENT_KEY = "supaterm-contain-scroll";

/** Appended after the theme fragment for a frame whose page must not scroll the host. */
export const HTML_RENDER_CONTAIN_SCROLL_FRAGMENT = `&${CONTAIN_SCROLL_FRAGMENT_KEY}`;

export function htmlRenderThemeMessage(theme: HtmlRenderTheme) {
  return {
    jsonrpc: "2.0",
    method: HOST_CONTEXT_CHANGED_METHOD,
    params: { theme: theme.appearance, styles: { variables: theme.variables } },
  } as const;
}

const BASE_CSS =
  "html{box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}" +
  "html::-webkit-scrollbar{display:none}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}" +
  // Focus outlines paint inside the element, so the frame edge never clips them.
  ":where(:focus-visible){outline:2px solid var(--ring)}:focus-visible{outline-width:2px!important;outline-offset:-2px!important}" +
  ":where(img:not(a[href] img,button img)){cursor:zoom-in}";

function rootRule(theme: HtmlRenderTheme): string {
  const declarations = Object.entries(theme.variables)
    .map(([name, value]) => `${name}:${value};`)
    .join("");
  return `:root{color-scheme:${theme.appearance};${declarations}}`;
}

// Reports a selection once it settles, never while it is being dragged, so the host hears of it
// once. Clears go out at once: on collapse, on blur, and when a scroll moves the selection.
// The text is trimmed before it is capped, so a capped length always means an oversized selection.
// Tab goes to the host only while it offers an action for the reported selection.
const SELECTION_BRIDGE_SCRIPT = `(function () {
  var dragging = false;
  var reported = false;
  var actionOffered = false;
  var settleTimer = 0;
  function post(params) {
    window.parent.postMessage(
      { jsonrpc: "2.0", method: ${JSON.stringify(SELECTION_CHANGED_METHOD)}, params: params },
      "*"
    );
  }
  function box(rect) {
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  }
  function clearReported() {
    actionOffered = false;
    if (!reported) return;
    reported = false;
    post({ text: "" });
  }
  function report() {
    settleTimer = 0;
    if (dragging) return;
    var selection = getSelection();
    var focused = document.activeElement;
    var text = selection && selection.rangeCount ? selection.toString().trim() : "";
    var editing =
      focused && (focused.isContentEditable || /^(?:INPUT|TEXTAREA)$/.test(focused.tagName));
    if (!text || editing || !document.hasFocus()) {
      clearReported();
      return;
    }
    var range = selection.getRangeAt(selection.rangeCount - 1);
    var bounds = range.getBoundingClientRect();
    var lines = [].filter.call(range.getClientRects(), function (line) {
      return line.width > 0 && line.height > 0;
    });
    reported = true;
    post({
      text: text.slice(0, ${MAX_REPORTED_SELECTION_LENGTH}),
      rect: box(lines[lines.length - 1] || bounds),
      bounds: box(bounds)
    });
  }
  function schedule() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(report, ${SELECTION_SETTLE_MS});
  }
  function endDrag(event) {
    if (!event.isPrimary) return;
    dragging = false;
    schedule();
  }
  document.addEventListener("selectionchange", function () {
    clearReported();
    schedule();
  });
  window.addEventListener(
    "pointerdown",
    function (event) {
      if (event.isPrimary && event.button === 0) dragging = true;
    },
    true
  );
  window.addEventListener("pointerup", endDrag, true);
  window.addEventListener("pointercancel", endDrag, true);
  window.addEventListener("blur", function () {
    dragging = false;
    clearReported();
  });
  window.addEventListener("focus", schedule);
  window.addEventListener(
    "scroll",
    function (event) {
      if (!reported && !settleTimer) return;
      var selection = getSelection();
      var scrolled = event.target;
      var holdsSelection =
        !selection ||
        !selection.rangeCount ||
        !scrolled ||
        scrolled.nodeType !== 1 ||
        selection.getRangeAt(0).intersectsNode(scrolled);
      if (!holdsSelection) return;
      clearReported();
      schedule();
    },
    true
  );
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.jsonrpc !== "2.0") return;
    if (data.method === ${JSON.stringify(CLEAR_SELECTION_METHOD)}) {
      var selection = getSelection();
      if (selection) selection.removeAllRanges();
    } else if (data.method === ${JSON.stringify(SELECTION_ACTION_METHOD)}) {
      actionOffered = reported && !!data.params && data.params.offered === true;
    }
  });
  window.addEventListener("keydown", function (event) {
    var plainTab =
      event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    if (!actionOffered || !plainTab || !event.isTrusted || event.isComposing) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    window.parent.postMessage(
      { jsonrpc: "2.0", method: ${JSON.stringify(FOCUS_SELECTION_ACTION_METHOD)} },
      "*"
    );
  });
})();`;

// Native scrollIntoView also scrolls every scroller outside a framed page, such as the chat around an
// inline render. In a contained frame, it scrolls each scroller inside the page and then the page's own
// viewport, innermost first, aligning the target as the browser would (block, inline, scroll-margin,
// scroll-padding, clamped offsets), and stops there. A fixed target or ancestor leaves the viewport alone.
const CONTAINED_SCROLL_INTO_VIEW = `Element.prototype.scrollIntoView=function(v){var o=v!==null&&(typeof v==="object"||typeof v==="function")?v:{block:v===undefined||v===null||v?"start":"end"},B=o.block||"start",I=o.inline||"nearest",H=o.behavior||"auto",m=function(z){return parseFloat(z)||0;},g=getComputedStyle(this),r=this.getBoundingClientRect(),t=r.top-m(g.scrollMarginTop),b=r.bottom+m(g.scrollMarginBottom),l=r.left-m(g.scrollMarginLeft),R=r.right+m(g.scrollMarginRight),x=0,y=0,e=this,f=g.position==="fixed",d=function(a,z,lo,hi,k){var L=z-a>hi-lo;return k==="start"?a-lo:k==="end"?z-hi:k==="center"?(a+z-lo-hi)/2:a<lo&&z>hi?0:a<lo?L?z-hi:a-lo:z>hi?L?a-lo:z-hi:0;},w=function(top,left,c,s,go){var p=function(n){return m(s["scrollPadding"+n]);},n=s.direction==="rtl"?c.clientWidth-c.scrollWidth:0,dy=d(t-y,b-y,top+p("Top"),top+c.clientHeight-p("Bottom"),B),dx=d(l-x,R-x,left+p("Left"),left+c.clientWidth-p("Right"),I);dy=Math.max(-c.scrollTop,Math.min(c.scrollHeight-c.clientHeight-c.scrollTop,dy));dx=Math.max(n-c.scrollLeft,Math.min(n+c.scrollWidth-c.clientWidth-c.scrollLeft,dx));if(dx||dy)go({left:dx,top:dy,behavior:H});x+=dx;y+=dy;},u=document.scrollingElement||document.documentElement;while(!f){e=e.parentElement||(e.getRootNode&&e.getRootNode().host);if(!e)break;if(e===u||e===document.documentElement)continue;var h=getComputedStyle(document.documentElement),s=getComputedStyle(e),c=e.getBoundingClientRect();if(e===document.body&&h.overflowX+h.overflowY==="visiblevisible")continue;if(/auto|scroll|hidden/.test(s.overflowX+s.overflowY))w(c.top+e.clientTop,c.left+e.clientLeft,e,s,e.scrollBy.bind(e));f=s.position==="fixed";}if(!f)w(0,0,u,getComputedStyle(u),window.scrollBy.bind(window));};`;

// Opacity-zero layers still receive clicks (e.g. stacked cross-fade galleries); resolve the visible target in capture before page handlers mutate styles, then open after bubble if unhandled.
const openImageListener = (post: (message: string) => string) =>
  `window.addEventListener("click",function(e){var t=e.composedPath()[0],u,a,b,h=function(n){for(;n&&n.nodeType===1;n=n.parentElement||(n.getRootNode&&n.getRootNode().host))if(parseFloat(getComputedStyle(n).opacity)===0)return true;return false;};if(!e.isTrusted||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||!t||t.nodeType!==1||t.closest("a[href],button"))return;if(h(t)){if(t.closest("input,select,textarea,label")||(!e.detail&&!e.clientX&&!e.clientY))return;var r=t.getRootNode&&t.getRootNode().elementsFromPoint?t.getRootNode():document,f=function(d){return d.elementsFromPoint?d.elementsFromPoint(e.clientX,e.clientY).find(function(n){return !h(n);}):null;};t=f(r)||(r!==document?f(document):null);}if(!t||t.tagName!=="IMG"||t.closest("a[href],button"))return;u=t.currentSrc||t.src;if(!u)return;a=t.alt||t.title||"";b=function(v){if(v!==e)return;window.removeEventListener("click",b);if(e.defaultPrevented)return;var g=[],i=-1;Array.prototype.forEach.call(document.images,function(m){var s=m.currentSrc||m.src;if(!s||m.closest("a[href],button"))return;if(m===t)i=g.length;g.push({src:s,name:m.alt||m.title||""});});${post(`{jsonrpc:"2.0",method:${JSON.stringify(OPEN_IMAGE_METHOD)},params:{src:u,name:a,images:g,index:i}}`)};};window.addEventListener("click",b);setTimeout(function(){window.removeEventListener("click",b);});},true);`;

// Apply overridable theme CSS before paint and strip the fragment before routing; framed navigation uses the client.
// Forward shortcuts after page handlers; text fields retain their keys.
const BOOTSTRAP_SCRIPT = `(function(){var s=document.getElementById("supaterm-theme"),n=0,P=/[#&]${CONTAIN_SCROLL_FRAGMENT_KEY}(?:&|$)/.test(location.hash);if(!s)return;var b=${JSON.stringify(BASE_CSS)};function a(t){if(!t||typeof t!=="object"||!t.variables||typeof t.variables!=="object")return;var c=":root{color-scheme:"+(t.appearance==="light"?"light":"dark")+";";for(var k in t.variables){if(/^--[a-z0-9-]+$/.test(k))c+=k+":"+String(t.variables[k]).replace(/[;{}<>]/g,"")+";";}s.textContent=c+"}"+b;}try{var m=/[#&]${THEME_FRAGMENT_KEY}=([^&]*)/.exec(location.hash);if(m){a(JSON.parse(decodeURIComponent(m[1])));history.replaceState(history.state,"",location.pathname+location.search);}}catch(e){}window.addEventListener("message",function(e){var d=e.data,p=d&&d.params;if(d&&d.jsonrpc==="2.0"&&d.method===${JSON.stringify(HOST_CONTEXT_CHANGED_METHOD)}&&p&&p.styles)a({appearance:p.theme,variables:p.styles.variables});});document.addEventListener("click",function(e){var l=e.isTrusted?e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");}):null,u;if(!l)return;try{u=new URL(l.getAttribute("href"),document.baseURI);}catch(x){return;}if(!/^https?:$/.test(u.protocol)||u.href.split("#")[0]===location.href.split("#")[0])return;if(window.parent!==window){e.preventDefault();window.parent.postMessage({jsonrpc:"2.0",id:"supaterm-link-"+(++n),method:${JSON.stringify(OPEN_LINK_METHOD)},params:{url:u.href,metaKey:e.metaKey,ctrlKey:e.ctrlKey}},"*");}else{l.setAttribute("target","_blank");l.setAttribute("rel","noopener");}},true);document.addEventListener("click",function(e){var t=e.composedPath()[0],l=t&&t.closest?t.closest("label,a[href],button,input,select,textarea"):null,c=l&&l.tagName==="LABEL"?l.control:null;if(e.isTrusted&&c&&document.activeElement!==c)c.focus({preventScroll:true});},true);if(window.parent!==window){if(P){${CONTAINED_SCROLL_INTO_VIEW}}var h,o,z=function(){var r=document.documentElement,v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h)return;h=v;window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(SIZE_CHANGED_METHOD)},params:{height:v}},"*");};if(window.ResizeObserver){o=new ResizeObserver(z);o.observe(document.documentElement);}document.addEventListener("DOMContentLoaded",function(){if(o&&document.body)o.observe(document.body);z();});window.addEventListener("load",z);${openImageListener((message) => `window.parent.postMessage(${message},"*")`)}var K=[],B=[],C=${JSON.stringify(EVENT_CODE_SHORTCUT_KEYS)};window.addEventListener("message",function(e){var d=e.data,p=d&&d.params;if(e.source===window.parent&&d&&d.jsonrpc==="2.0"&&d.method===${JSON.stringify(SHORTCUTS_METHOD)}&&p&&Array.isArray(p.shortcuts)&&Array.isArray(p.blocked)){K=p.shortcuts;B=p.blocked;}});window.addEventListener("keydown",function(e){var t=e.composedPath()[0],c=e.code||"",l=e.key.toLowerCase(),x=/^[a-z]$/.test(l)?[l]:[l,!e.shiftKey||e.altKey?"":e.key==="{"?"[":e.key==="}"?"]":"",(e.key.length===1||e.key==="Dead")&&/^Key[A-Z]$/.test(c)?c.slice(3).toLowerCase():"",l==="+"&&!e.shiftKey&&!e.altKey&&!/^Digit/.test(c)?"":C.hasOwnProperty(c)?C[c]:""],f,m=function(s){return s&&s.metaKey===e.metaKey&&s.ctrlKey===e.ctrlKey&&s.shiftKey===e.shiftKey&&s.altKey===e.altKey&&x.indexOf(s.key)>-1;};if(!e.isTrusted||e.isComposing||e.getModifierState("AltGraph")&&!/^[a-z0-9]$/i.test(e.key)||t&&(t.isContentEditable||/^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName))||!K.some(m)||B.some(m))return;f=function(v){window.removeEventListener("keydown",f);if(v!==e||e.defaultPrevented)return;e.preventDefault();window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(KEY_DOWN_METHOD)},params:{key:e.key,code:e.code,metaKey:e.metaKey,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,altKey:e.altKey,repeat:e.repeat}},"*");};window.addEventListener("keydown",f);setTimeout(function(){window.removeEventListener("keydown",f);});},true);${SELECTION_BRIDGE_SCRIPT}}})();`;

/**
 * A native WebView loads the render as its top page, where the bootstrap's frame bridge stays off.
 * Inject this there and read its messages with `readHtmlRenderImageRequest`.
 */
export const HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT = `(function(){${openImageListener((message) => `window.ReactNativeWebView.postMessage(JSON.stringify(${message}))`)}})();true;`;

// The tag patterns below stop at the next `<` outside a quoted value, so matching stays linear in
// the length of the document.
function hasViewportMeta(markup: string): boolean {
  for (const [, attrs = ""] of markup.matchAll(/<meta(?=[\s/])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    for (const [, attrName, doubleQuoted, singleQuoted, unquoted] of attrs.matchAll(
      /([^\s"'/<=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
    )) {
      if (attrName?.toLowerCase() === "name") {
        const value = doubleQuoted ?? singleQuoted ?? unquoted;
        if (value?.toLowerCase() === "viewport") return true;
        break;
      }
    }
  }
  return false;
}

function bootstrapMarkup(markup: string): string {
  const dark = htmlRenderTheme(SUPATERM_DARK_THEME_COLORS, "dark");
  const light = htmlRenderTheme(SUPATERM_LIGHT_THEME_COLORS, "light");
  const defaultCss = `${rootRule(dark)}@media (prefers-color-scheme: light){${rootRule(light)}}${BASE_CSS}`;
  return [
    /<meta\s[^<>]*charset/i.test(markup.slice(0, 4096)) ? "" : '<meta charset="utf-8">',
    hasViewportMeta(markup)
      ? ""
      : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="supaterm-theme">${defaultCss}</style>`,
    `<script>${BOOTSTRAP_SCRIPT}</script>`,
  ].join("");
}

// Blank inert content without shifting offsets so it cannot receive the bootstrap.
const blankNonMarkup = (html: string) => {
  const scan = html.replace(
    /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => " ".repeat(match.length),
  );
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let at = 0;
  for (const match of scan.matchAll(/<(\/?)template(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>/gi)) {
    if (!match[1]) {
      if (depth++ === 0) start = match.index;
    } else if (depth > 0 && --depth === 0) {
      const end = match.index + match[0].length;
      parts.push(scan.slice(at, start), " ".repeat(end - start));
      at = end;
    }
  }
  if (depth > 0) {
    parts.push(scan.slice(at, start), " ".repeat(scan.length - start));
    at = scan.length;
  }
  parts.push(scan.slice(at));
  return parts.join("");
};

export function injectHtmlRenderBootstrap(html: string): string {
  const scan = blankNonMarkup(html);
  const markup = bootstrapMarkup(scan);
  const headOpen = /<head(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + markup + html.slice(at);
  }
  const htmlOpen = /<html(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan);
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  return `<!doctype html><head>${markup}</head>${html}`;
}

const FILE_PREVIEW_SCROLL_METHOD = "supaterm/notifications/file-preview-scroll";
const FILE_PREVIEW_RESTORE_SCROLL_METHOD = "supaterm/file-preview/restore-scroll";
const FILE_PREVIEW_SCROLL_RESTORED_METHOD = "supaterm/notifications/file-preview-scroll-restored";

export interface FilePreviewScroll {
  readonly x: number;
  readonly y: number;
}

/**
 * Appended after a served workspace page so it lands at the end of the body without changing
 * the doctype. A preview frame is an opaque origin, so only the page can report and restore its
 * scroll position across the reload that follows each workspace change.
 */
export const FILE_PREVIEW_SCROLL_SCRIPT = `<script>(function(){var p=window.parent,f=0;if(p===window)return;addEventListener("scroll",function(){if(!f)f=requestAnimationFrame(function(){f=0;p.postMessage({jsonrpc:"2.0",method:${JSON.stringify(FILE_PREVIEW_SCROLL_METHOD)},params:{x:scrollX,y:scrollY}},"*");});},{passive:true});addEventListener("message",function(e){var d=e.data,q=d&&d.params;if(e.source!==p||!d||d.jsonrpc!=="2.0"||d.method!==${JSON.stringify(FILE_PREVIEW_RESTORE_SCROLL_METHOD)}||!q||typeof q.x!=="number"||typeof q.y!=="number")return;scrollTo({left:q.x,top:q.y,behavior:"instant"});p.postMessage({jsonrpc:"2.0",method:${JSON.stringify(FILE_PREVIEW_SCROLL_RESTORED_METHOD)}},"*");});})();</script>`;

export function readFilePreviewScroll(data: unknown): FilePreviewScroll | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== FILE_PREVIEW_SCROLL_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { x, y } = params as Record<string, unknown>;
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
    ? { x, y }
    : undefined;
}

export function isFilePreviewScrollRestored(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as Record<string, unknown>).jsonrpc === "2.0" &&
    (data as Record<string, unknown>).method === FILE_PREVIEW_SCROLL_RESTORED_METHOD
  );
}

export function filePreviewRestoreScrollMessage(scroll: FilePreviewScroll) {
  return {
    jsonrpc: "2.0",
    method: FILE_PREVIEW_RESTORE_SCROLL_METHOD,
    params: { x: scroll.x, y: scroll.y },
  } as const;
}
