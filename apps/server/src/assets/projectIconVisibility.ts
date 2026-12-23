import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import type { ThemeRgbColor } from "@supaterm/shared/themeColors";
import type { ThemeAppearance } from "@supaterm/shared/themePalettes";
import { SaxesParser } from "saxes";

const inflate = NodeUtil.promisify<Uint8Array, NodeZlib.ZlibOptions, Buffer>(NodeZlib.inflate);

const PNG_MAGIC = 0x89504e47;
const ICO_MAGIC = 0x00000100;
/** Reading an icon blocks the server, so one past this size is shown without a check. */
export const MAX_INSPECTED_ICON_BYTES = 2 * 1024 * 1024;
const MAX_PIXELS = 1024 * 1024;
const MAX_SAMPLES_PER_SIDE = 256;
const MIN_PAINTED_ALPHA = 96;
/** The share of an icon's painted pixels that must stand out for it to be recognizable. */
const MIN_VISIBLE_SHARE = 0.05;

// Blue adds little brightness, so navy sinks into a dark theme like black does.
const isDark = ({ r, g, b }: ThemeRgbColor) => Math.max(r, g, b * 0.6) < 92;
const isLight = ({ r, g, b }: ThemeRgbColor) => Math.min(r, g, b) > 200;

/** Reads pixel `x` of the row that starts at byte `row`. */
type ReadPixel = (row: number, x: number) => readonly [color: ThemeRgbColor, alpha: number];

function rasterHiddenIn(input: {
  readonly width: number;
  readonly height: number;
  readonly rowStart: (y: number) => number;
  readonly read: ReadPixel;
}): ThemeAppearance | null {
  const { width, height, rowStart, read } = input;
  const step = Math.max(1, Math.floor(Math.max(width, height) / MAX_SAMPLES_PER_SIDE));
  let sampled = 0;
  let painted = 0;
  let dark = 0;
  let light = 0;
  for (let y = 0; y < height; y += step) {
    const row = rowStart(y);
    for (let x = 0; x < width; x += step) {
      const [color, alpha] = read(row, x);
      sampled++;
      if (alpha < MIN_PAINTED_ALPHA) continue;
      painted++;
      if (isDark(color)) dark++;
      else if (isLight(color)) light++;
    }
  }
  // An image without transparency brings its own background.
  if (painted === 0 || painted === sampled) return null;
  const hidden = painted * (1 - MIN_VISIBLE_SHARE);
  return dark > hidden ? "dark" : light > hidden ? "light" : null;
}

const PNG_CHANNELS: Readonly<Partial<Record<number, number>>> = { 3: 1, 4: 2, 6: 4 };

function undoPngFilters(data: Uint8Array, rowBytes: number, height: number, pixelBytes: number) {
  for (let y = 0; y < height; y++) {
    const row = y * (rowBytes + 1) + 1;
    const filter = data[row - 1];
    const above = row - rowBytes - 1;
    for (let index = 0; index < rowBytes; index++) {
      const left = index >= pixelBytes ? data[row + index - pixelBytes]! : 0;
      const up = y > 0 ? data[above + index]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const corner = y > 0 && index >= pixelBytes ? data[above + index - pixelBytes]! : 0;
        const estimate = left + up - corner;
        const toLeft = Math.abs(estimate - left);
        const toUp = Math.abs(estimate - up);
        const toCorner = Math.abs(estimate - corner);
        predicted = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      data[row + index] = data[row + index]! + predicted;
    }
  }
}

async function pngHiddenIn(png: Uint8Array): Promise<ThemeAppearance | null> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const depth = png[24]!;
  const colorType = png[25]!;
  const interlaced = png[28] !== 0;
  // The other color types cannot hold transparency.
  const channels = PNG_CHANNELS[colorType];
  // Optimizers pack a black logo's few palette entries into less than a byte per pixel.
  const readable = colorType === 3 ? depth <= 8 : depth >= 8;
  if (channels === undefined || !readable || interlaced || width * height > MAX_PIXELS) return null;

  let palette: Uint8Array | undefined;
  let paletteAlpha: Uint8Array | undefined;
  const compressed: Array<Uint8Array> = [];
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = view.getUint32(offset);
    const chunk = png.subarray(offset + 8, offset + 8 + length);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    if (type === "PLTE") palette = chunk;
    else if (type === "tRNS") paletteAlpha = chunk;
    else if (type === "IDAT") compressed.push(chunk);
    offset += length + 12;
  }
  if (colorType === 3 && (!palette || !paletteAlpha)) return null;

  const sampleBytes = depth / 8;
  const pixelBytes = Math.max(1, channels * sampleBytes);
  const rowBytes = Math.ceil((width * channels * depth) / 8);
  const size = (rowBytes + 1) * height;
  const data = await inflate(Buffer.concat(compressed), { maxOutputLength: size });
  if (data.length < size) return null;
  undoPngFilters(data, rowBytes, height, pixelBytes);

  const read: ReadPixel = (row, x) => {
    if (palette && paletteAlpha) {
      const bit = x * depth;
      const shift = 8 - depth - (bit & 7);
      const entry = (data[row + (bit >> 3)]! >> shift) & ((1 << depth) - 1);
      const color = entry * 3;
      return [
        { r: palette[color] ?? 0, g: palette[color + 1] ?? 0, b: palette[color + 2] ?? 0 },
        paletteAlpha[entry] ?? 255,
      ];
    }
    const pixel = row + x * pixelBytes;
    const first = data[pixel]!;
    const second = data[pixel + sampleBytes]!;
    if (channels === 2) return [{ r: first, g: first, b: first }, second];
    return [
      { r: first, g: second, b: data[pixel + 2 * sampleBytes]! },
      data[pixel + 3 * sampleBytes]!,
    ];
  };
  return rasterHiddenIn({ width, height, rowStart: (y) => y * (rowBytes + 1) + 1, read });
}

async function icoHiddenIn(ico: Uint8Array): Promise<ThemeAppearance | null> {
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  let entry = 6;
  const sideOf = (offset: number) => ico[offset] || 256;
  for (let index = 1; index < view.getUint16(4, true); index++) {
    if (sideOf(6 + index * 16) > sideOf(entry)) entry = 6 + index * 16;
  }
  const start = view.getUint32(entry + 12, true);
  const image = ico.subarray(start, start + view.getUint32(entry + 8, true));
  if (view.getUint32(start) === PNG_MAGIC) return pngHiddenIn(image);

  const pixels = start + view.getUint32(start, true);
  const width = view.getInt32(start + 4, true);
  const height = view.getInt32(start + 8, true) / 2;
  if (view.getUint16(start + 14, true) !== 32) return null;
  return rasterHiddenIn({
    width,
    height,
    rowStart: (y) => pixels + y * width * 4,
    read: (row, x) => {
      const pixel = row + x * 4;
      return [{ r: ico[pixel + 2]!, g: ico[pixel + 1]!, b: ico[pixel]! }, ico[pixel + 3]!];
    },
  });
}

const RGB_RE = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i;

// The shared theme color parser knows more formats but adds 30 ms to every server start.
function parseColor(value: string): ThemeRgbColor | null {
  if (/^black$/i.test(value)) return { r: 0, g: 0, b: 0 };
  if (/^white$/i.test(value)) return { r: 255, g: 255, b: 255 };
  const hex = value.match(/^#([\da-f]{3,8})$/i)?.[1];
  if (hex) {
    const width = hex.length < 6 ? 1 : 2;
    const channel = (index: number) => {
      const digits = hex.slice(index * width, (index + 1) * width);
      return Number.parseInt(width === 1 ? digits + digits : digits, 16);
    };
    return { r: channel(0), g: channel(1), b: channel(2) };
  }
  const rgb = value.match(RGB_RE);
  return rgb ? { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) } : null;
}

const SIMPLE_SELECTOR_RE = /^(?:\*|[.#]?[\w-]+)$/;
const SHAPES = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
]);
/** Their shapes cut or tint others and are never painted themselves. */
const UNPAINTED = new Set(["clipPath", "mask", "filter", "marker", "metadata"]);
/** What these paint cannot be read from the markup. */
const UNREADABLE = new Set(["image", "foreignObject", "pattern"]);
const PAINT_PROPERTIES = ["color", "fill", "stroke", "stop-color", "display", "opacity"] as const;
type PaintProperty = (typeof PAINT_PROPERTIES)[number];
type Paint = Readonly<Partial<Record<PaintProperty, string>>>;

interface StyleRule {
  /** Its place in the stylesheet: of two classes on an element, the later rule wins. */
  readonly order: number;
  readonly paint: Paint;
}

function parseDeclarations(css: string): Paint {
  const paint: Partial<Record<PaintProperty, string>> = {};
  for (const declaration of css.split(";")) {
    const separator = declaration.indexOf(":");
    const name = declaration.slice(0, separator).trim().toLowerCase();
    const property = PAINT_PROPERTIES.find((candidate) => candidate === name);
    if (property)
      paint[property] = declaration
        .slice(separator + 1)
        .replace(/!.*/, "")
        .trim();
  }
  return paint;
}

/**
 * Rules by selector, or null when one needs more than an element's own name, class and id. Splits
 * instead of matching: a hostile file would make a pattern rescan the rest of it at every step.
 */
function parseStylesheet(svg: string): ReadonlyMap<string, StyleRule> | null {
  const rules = new Map<string, StyleRule>();
  let order = 0;
  for (const part of svg.split(/<\/style>/i).slice(0, -1)) {
    const opening = part.search(/<style\b/i);
    if (opening === -1) return null;
    const css = part.slice(part.indexOf(">", opening) + 1).replace("<![CDATA[", "");
    if (css.includes("@")) return null;
    for (const rule of css.split("}").slice(0, -1)) {
      const [selectors = "", body = ""] = rule.split("{");
      const paint = parseDeclarations(body);
      for (const item of selectors.split(",")) {
        const selector = item.trim().replace(/^:root$/, "svg");
        if (!SIMPLE_SELECTOR_RE.test(selector)) return null;
        const earlier = rules.get(selector)?.paint;
        rules.set(selector, { order: order++, paint: { ...earlier, ...paint } });
      }
    }
  }
  return rules;
}

/**
 * The markup says which colors an SVG uses but not how much of each, so one color that stands out,
 * or one that cannot be read, is enough to count as visible.
 */
function svgHiddenIn(svg: string): ThemeAppearance | null {
  const rules = parseStylesheet(svg);
  if (!rules) return null;
  let painted = 0;
  let dark = 0;
  let light = 0;
  const paintWith = (value: string | undefined, color: string | undefined) => {
    const resolved = value?.toLowerCase() === "currentcolor" ? (color ?? "black") : value;
    // A gradient counts through its stops.
    if (!resolved || /^(?:none|transparent|url\()/i.test(resolved)) return;
    painted++;
    const rgb = parseColor(resolved);
    if (rgb && isDark(rgb)) dark++;
    else if (rgb && isLight(rgb)) light++;
  };

  const ancestors: Array<Paint> = [{ fill: "black" }];
  let unpaintedDepth = 0;
  const parser = new SaxesParser();
  parser.on("error", (error) => {
    throw error;
  });
  parser.on("opentag", ({ name, attributes }) => {
    const inherited = ancestors.at(-1)!;
    const own: Partial<Record<PaintProperty, string>> = {};
    for (const property of PAINT_PROPERTIES) {
      const value = attributes[property];
      if (value !== undefined) own[property] = value;
    }
    const classRules = (attributes["class"]?.split(/\s+/) ?? [])
      .flatMap((item) => rules.get(`.${item}`) ?? [])
      .toSorted((left, right) => left.order - right.order);
    for (const rule of [
      rules.get("*"),
      rules.get(name),
      ...classRules,
      rules.get(`#${attributes["id"]}`),
    ]) {
      Object.assign(own, rule?.paint);
    }
    Object.assign(own, parseDeclarations(attributes["style"] ?? ""));
    const { color = inherited.color, fill = inherited.fill, stroke = inherited.stroke } = own;
    ancestors.push({
      ...(color === undefined ? {} : { color }),
      ...(fill === undefined ? {} : { fill }),
      ...(stroke === undefined ? {} : { stroke }),
    });
    const skipped = own.display === "none" || Number(own.opacity ?? 1) === 0;
    if (unpaintedDepth > 0 || UNPAINTED.has(name) || skipped) {
      unpaintedDepth++;
      return;
    }
    if (UNREADABLE.has(name)) painted++;
    else if (name === "stop") paintWith(own["stop-color"] ?? "black", color);
    else if (SHAPES.has(name)) {
      if (name !== "line") paintWith(fill, color);
      paintWith(stroke, color);
    }
  });
  parser.on("closetag", () => {
    ancestors.pop();
    if (unpaintedDepth > 0) unpaintedDepth--;
  });
  parser.write(svg).close();
  if (painted === 0) return null;
  return dark === painted ? "dark" : light === painted ? "light" : null;
}

export interface ProjectIconVisibility {
  /**
   * The theme whose background would swallow this icon, such as "dark" for a black logo without a
   * background of its own. Null when it shows in both, or when its format cannot be read.
   */
  readonly hiddenIn: ThemeAppearance | null;
  /** Whether it is an SVG that restyles itself for each theme. */
  readonly isAdaptive: boolean;
}

async function inspect(bytes: Uint8Array): Promise<ProjectIconVisibility> {
  if (bytes.length > MAX_INSPECTED_ICON_BYTES) return { hiddenIn: null, isAdaptive: false };
  try {
    const magic = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (magic === PNG_MAGIC) return { hiddenIn: await pngHiddenIn(bytes), isAdaptive: false };
    if (magic === ICO_MAGIC) return { hiddenIn: await icoHiddenIn(bytes), isAdaptive: false };
    const text = new TextDecoder().decode(bytes);
    if (/<svg\b/i.test(text)) {
      const isAdaptive = text.includes("prefers-color-scheme");
      return { hiddenIn: isAdaptive ? null : svgHiddenIn(text), isAdaptive };
    }
  } catch {
    // An image this cannot read is shown as it is.
  }
  return { hiddenIn: null, isAdaptive: false };
}

const MAX_REMEMBERED = 512;
const remembered = new Map<string, Promise<ProjectIconVisibility>>();

/** Inspects each icon once: `revision` names its contents, so the answer never goes stale. */
export function projectIconVisibility(
  revision: string,
  bytes: Uint8Array,
): Promise<ProjectIconVisibility> {
  const known = remembered.get(revision);
  if (known) return known;
  const visibility = inspect(bytes);
  remembered.set(revision, visibility);
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
  return visibility;
}
