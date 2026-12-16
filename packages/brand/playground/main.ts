import devIcon from "../../../assets/dev/blueprint-macos-1024.png";
import nightlyIcon from "../../../assets/nightly/nightly-macos-1024.png";
import prodIcon from "../../../assets/prod/black-macos-1024.png";
import edgeArt from "../art/edge.png";
import keycap from "../art/keycap.svg?raw";
import { paintBolt } from "../src/canvas.ts";
import { CHANNELS, type Channel } from "../src/channels.ts";
import {
  bodySizeFor,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconFrames,
} from "../src/dock.ts";
import { ICON_BOLT, iconLayerSvgs, KEYCAP_VIEW, type IconLayer } from "../src/icon.ts";
import { drawBolt, BOLT_GRID, BOLT_SHAPE, type BoltShape } from "../src/bolt.ts";
import { BOLT_STATES, MOTIONS, smooth, type MotionName } from "../src/motions.ts";
import { ERROR, GOLD, ICON, inChannel, type BoltPalette } from "../src/palette.ts";
import { boltSvg } from "../src/svg.ts";

const MAC_ICONS: Record<Channel, string> = { prod: prodIcon, nightly: nightlyIcon, dev: devIcon };
const PALETTES = {
  icon: ICON,
  gold: GOLD,
  glow: { ...ICON, glow: { far: ICON.ink, near: ICON.ink, farOpacity: 0.55, nearOpacity: 0.7 } },
  flat: { ...ICON, glow: null },
  error: ERROR,
} satisfies Record<string, BoltPalette>;
type PaletteName = keyof typeof PALETTES;

const ICON_SIZE = 420;
const DOCK_SIZE = 256;

const state = {
  channel: "prod" as Channel,
  palette: "icon" as PaletteName,
  agent: "thinking" as keyof typeof BOLT_STATES,
  motion: "strike" as MotionName,
  amplitude: 0.8,
  seconds: 1.9,
  bakedLegend: false,
  width: BOLT_SHAPE.width,
  height: BOLT_SHAPE.height,
  lean: BOLT_SHAPE.lean,
  rotation: BOLT_SHAPE.rotation,
  fill: BOLT_SHAPE.fill,
  roundness: BOLT_SHAPE.roundness,
  staysInside: BOLT_SHAPE.staysInside,
};
type State = typeof state;
type Key = keyof State;

type Control =
  | { readonly kind: "select"; readonly key: Key; readonly options: ReadonlyArray<string> }
  | { readonly kind: "range"; readonly key: Key; readonly min: number; readonly max: number }
  | { readonly kind: "check"; readonly key: Key; readonly label: string };

const CONTROLS: ReadonlyArray<readonly [string, ReadonlyArray<Control>]> = [
  [
    "Brand",
    [
      { kind: "select", key: "channel", options: CHANNELS },
      { kind: "select", key: "palette", options: Object.keys(PALETTES) },
      { kind: "check", key: "bakedLegend", label: "show the icon's legend layer" },
    ],
  ],
  [
    "Motion",
    [
      { kind: "select", key: "agent", options: Object.keys(BOLT_STATES) },
      { kind: "select", key: "motion", options: MOTIONS },
      { kind: "range", key: "amplitude", min: 0, max: 2 },
      { kind: "range", key: "seconds", min: 0.4, max: 6 },
    ],
  ],
  [
    "Shape",
    [
      { kind: "range", key: "width", min: 200, max: 700 },
      { kind: "range", key: "height", min: 400, max: 900 },
      { kind: "range", key: "lean", min: -0.6, max: 0.6 },
      { kind: "range", key: "rotation", min: -45, max: 45 },
      { kind: "range", key: "fill", min: 0.2, max: 1.2 },
      { kind: "range", key: "roundness", min: 0, max: 1 },
      { kind: "check", key: "staysInside", label: "keep pulses inside B" },
    ],
  ],
];

const byId = <T extends HTMLElement>(id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
};

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
const svgUrl = (svg: string) => URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
const loadSvg = async (svg: string) => {
  const url = svgUrl(svg);
  try {
    return await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** Premultiplied BGRA of `image` drawn `size` square, as macOS hands the Dock's frames their layers. */
function bitmapOf(image: CanvasImageSource, size: number) {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D context");
  context.drawImage(image, 0, 0, size, size);
  const pixels = context.getImageData(0, 0, size, size).data;
  for (let o = 0; o < pixels.length; o += 4) {
    const alpha = (pixels[o + 3] ?? 0) / 255;
    const red = pixels[o] ?? 0;
    pixels[o] = Math.round((pixels[o + 2] ?? 0) * alpha);
    pixels[o + 1] = Math.round((pixels[o + 1] ?? 0) * alpha);
    pixels[o + 2] = Math.round(red * alpha);
  }
  return new Uint8Array(pixels.buffer);
}

/** `bitmap`, premultiplied BGRA, as straight RGBA for a canvas. */
function unpremultiplied(bitmap: Uint8Array, size: number) {
  const image = new ImageData(size, size);
  for (let o = 0; o < bitmap.length; o += 4) {
    const alpha = bitmap[o + 3] ?? 0;
    for (let ch = 0; ch < 3; ch++) {
      image.data[o + ch] = alpha
        ? Math.min(255, Math.round(((bitmap[o + 2 - ch] ?? 0) * 255) / alpha))
        : 0;
    }
    image.data[o + 3] = alpha;
  }
  return image;
}

const iconView = byId<HTMLDivElement>("icon");
const boltCanvas = document.createElement("canvas");
const dockCanvas = byId<HTMLCanvasElement>("dock");
interface ChannelArt {
  readonly images: Readonly<Record<IconLayer, HTMLImageElement>>;
  readonly dock: LaunchIconFrames;
}
let layers: ChannelArt | undefined;

async function loadChannel(channel: Channel): Promise<ChannelArt> {
  const svgs = iconLayerSvgs(keycap, channel);
  const [housing, backlight, key, legend, edge, macIcon] = await Promise.all([
    loadSvg(svgs.housing),
    loadSvg(svgs.backlight),
    loadSvg(svgs.key),
    loadSvg(svgs.legend),
    loadImage(edgeArt),
    loadImage(MAC_ICONS[channel]),
  ]);
  const scale = tileScale(DOCK_SIZE);
  const body = bodySizeFor(DOCK_SIZE, scale);
  const inTile = (image: HTMLImageElement) =>
    placeInTile(bitmapOf(image, body), body, DOCK_SIZE, scale);
  const dock = makeLaunchIconFrames(
    {
      housing: inTile(housing),
      backlight: inTile(backlight),
      key: inTile(key),
      edge: inTile(edge),
    },
    DOCK_SIZE,
    bitmapOf(macIcon, DOCK_SIZE),
    channel,
  );
  return { images: { housing, backlight, key, legend, edge }, dock };
}

const channelArt = new Map<Channel, Promise<ChannelArt>>();
function showIcon() {
  if (!layers) return;
  const { images } = layers;
  iconView.replaceChildren(
    images.housing,
    images.backlight,
    images.key,
    state.bakedLegend ? images.legend : boltCanvas,
    images.edge,
  );
}
async function showChannel(channel: Channel) {
  const loading = channelArt.get(channel) ?? loadChannel(channel);
  channelArt.set(channel, loading);
  const art = await loading;
  if (channel !== state.channel) return;
  layers = art;
  showIcon();
  draw();
}

const shapeOf = (): BoltShape => ({
  width: state.width,
  height: state.height,
  lean: state.lean,
  rotation: state.rotation,
  fill: state.fill,
  roundness: state.roundness,
  staysInside: state.staysInside,
});
const paletteOf = (): BoltPalette =>
  state.palette === "error" ? ERROR : inChannel(PALETTES[state.palette], state.channel);

function paintIconBolt(context: CanvasRenderingContext2D, size: number, phase: number) {
  const unit = size / KEYCAP_VIEW.size;
  const shape = shapeOf();
  context.save();
  context.translate(
    (ICON_BOLT.centerX - KEYCAP_VIEW.x) * unit - size / 2,
    (ICON_BOLT.centerY - KEYCAP_VIEW.y) * unit - size / 2,
  );
  const scale = ((ICON_BOLT.height * unit) / BOLT_GRID.height) * (1000 / size);
  const squares = drawBolt(shape, { name: state.motion, t: phase, amplitude: state.amplitude });
  paintBolt(context, size, squares, paletteOf(), scale, shape);
  context.restore();
}

let elapsed = 0;
let playing = true;
let settledAt: number | undefined;
let last = performance.now();
const phaseLabel = byId<HTMLSpanElement>("phase");
const scrub = byId<HTMLInputElement>("scrub");

function draw() {
  const phase = (elapsed / state.seconds) % 1;
  const ratio = Math.min(2, devicePixelRatio || 1);
  const size = Math.round(ICON_SIZE * ratio);
  if (boltCanvas.width !== size) boltCanvas.width = boltCanvas.height = size;
  const context = boltCanvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, size, size);
    paintIconBolt(context, size, phase);
  }
  if (layers) {
    const glow = settledAt === undefined ? 0 : smooth((elapsed - settledAt) / 0.6);
    dockCanvas.width = dockCanvas.height = DOCK_SIZE;
    dockCanvas
      .getContext("2d")
      ?.putImageData(unpremultiplied(layers.dock.render(elapsed, glow), DOCK_SIZE), 0, 0);
  }
  scrub.value = String(phase);
  phaseLabel.textContent = `${state.motion} · t ${phase.toFixed(3)} · ${(phase * state.seconds).toFixed(2)} s of ${state.seconds.toFixed(2)} s`;
}

function frame(now: number) {
  if (playing) {
    elapsed += Math.min(100, now - last) / 1000;
    if (settledAt !== undefined && elapsed - settledAt > 1.6) settledAt = undefined;
    draw();
  }
  last = now;
  requestAnimationFrame(frame);
}

const controls = byId<HTMLElement>("controls");
const inputs = new Map<Key, HTMLInputElement | HTMLSelectElement>();
function syncInputs() {
  for (const [key, input] of inputs) {
    const value = state[key];
    if (input instanceof HTMLInputElement && input.type === "checkbox")
      input.checked = Boolean(value);
    else input.value = String(value);
    const output = input.parentElement?.querySelector("output");
    if (output) output.textContent = typeof value === "number" ? value.toFixed(2) : "";
  }
}

function update(key: Key, value: string | number | boolean) {
  Object.assign(state, { [key]: value });
  if (key === "agent") {
    const agent = BOLT_STATES[state.agent];
    Object.assign(state, {
      motion: agent.motion,
      seconds: agent.seconds,
      palette:
        state.agent === "error" ? "error" : state.palette === "error" ? "icon" : state.palette,
    });
  }
  if (key === "channel") void showChannel(state.channel);
  if (key === "bakedLegend") showIcon();
  syncInputs();
  if (!playing) draw();
}

for (const [title, group] of CONTROLS) {
  const heading = document.createElement("h3");
  heading.textContent = title;
  controls.append(heading);
  for (const control of group) {
    const label = document.createElement("label");
    const name = document.createElement("span");
    let input: HTMLInputElement | HTMLSelectElement;
    if (control.kind === "select") {
      input = document.createElement("select");
      for (const option of control.options) input.add(new Option(option, option));
      input.addEventListener("input", () => update(control.key, input.value));
      name.textContent = control.key;
      label.append(name, input);
    } else if (control.kind === "check") {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.addEventListener("input", () => update(control.key, box.checked));
      input = box;
      label.className = "check";
      name.textContent = control.label;
      label.append(box, name);
    } else {
      const range = document.createElement("input");
      range.type = "range";
      range.min = String(control.min);
      range.max = String(control.max);
      range.step = "any";
      range.addEventListener("input", () => update(control.key, Number(range.value)));
      input = range;
      name.textContent = control.key;
      label.append(name, range, document.createElement("output"));
    }
    inputs.set(control.key, input);
    controls.append(label);
  }
}

const download = (name: string, url: string) => {
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
};
const exports = document.createElement("div");
const svgButton = document.createElement("button");
svgButton.textContent = "Export B as SVG";
svgButton.addEventListener("click", () => {
  const phase = (elapsed / state.seconds) % 1;
  const shape = shapeOf();
  const squares = drawBolt(shape, { name: state.motion, t: phase, amplitude: state.amplitude });
  download(`b-${state.channel}-${state.motion}.svg`, svgUrl(boltSvg(squares, paletteOf(), shape)));
});
const pngButton = document.createElement("button");
pngButton.textContent = "Export icon as PNG";
pngButton.addEventListener("click", () => {
  if (!layers) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const context = canvas.getContext("2d");
  if (!context) return;
  const { images } = layers;
  for (const image of [images.housing, images.backlight, images.key])
    context.drawImage(image, 0, 0, 1024, 1024);
  if (state.bakedLegend) context.drawImage(images.legend, 0, 0, 1024, 1024);
  else paintIconBolt(context, 1024, (elapsed / state.seconds) % 1);
  context.drawImage(images.edge, 0, 0, 1024, 1024);
  download(`icon-${state.channel}.png`, canvas.toDataURL());
});
exports.append(svgButton, pngButton);
controls.append(exports);

byId<HTMLButtonElement>("play").addEventListener("click", (event) => {
  playing = !playing;
  if (event.currentTarget instanceof HTMLButtonElement)
    event.currentTarget.textContent = playing ? "Pause" : "Play";
});
byId<HTMLButtonElement>("settle").addEventListener("click", () => {
  settledAt = elapsed;
});
scrub.addEventListener("input", () => {
  playing = false;
  byId<HTMLButtonElement>("play").textContent = "Play";
  elapsed = Number(scrub.value) * state.seconds;
  draw();
});

syncInputs();
await showChannel(state.channel);
requestAnimationFrame(frame);
