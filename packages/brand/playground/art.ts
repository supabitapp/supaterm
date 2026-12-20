import { BOLT_STATES, type MotionName } from "../src/motions.ts";
import devIcon from "../../../assets/dev/blueprint-macos-1024.png";
import nightlyIcon from "../../../assets/nightly/nightly-macos-1024.png";
import prodIcon from "../../../assets/prod/black-macos-1024.png";
import edgeArt from "../art/edge.png";
import keycap from "../art/keycap.svg?raw";
import {
  bodySizeFor,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconFrames,
} from "../src/dock.ts";
import { iconLayerSvgs, type IconLayer } from "../src/icon.ts";
import type { Channel } from "../src/channels.ts";

const MAC_ICONS: Record<Channel, string> = { prod: prodIcon, nightly: nightlyIcon, dev: devIcon };
export const DOCK_SIZE = 256;

export const byId = <T extends HTMLElement>(id: string) => {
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
export const svgUrl = (svg: string) =>
  URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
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
export function unpremultiplied(bitmap: Uint8Array, size: number) {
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

export interface ChannelArt {
  readonly images: Readonly<Record<IconLayer, HTMLImageElement>>;
  readonly dock: LaunchIconFrames;
}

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
export function channelArtFor(channel: Channel) {
  const loading = channelArt.get(channel) ?? loadChannel(channel);
  channelArt.set(channel, loading);
  return loading;
}

export function secondsFor(motion: MotionName) {
  if (motion === "rainbow") return 2.4;
  return (
    Object.values(BOLT_STATES).find((state) => state.motion === motion)?.seconds ??
    (motion.startsWith("err") ? BOLT_STATES.error.seconds : BOLT_STATES.thinking.seconds)
  );
}
