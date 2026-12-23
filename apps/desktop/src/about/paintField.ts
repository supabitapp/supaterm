import { AURA_BLOOM, GOLD_AURA } from "@supaterm/brand/aura";
import type { Square } from "@supaterm/brand/bolt";
import { recolorHex, type Channel } from "@supaterm/brand/channels";
import { bySteps, stepColour } from "@supaterm/brand/draw";
import { GOLD, inChannel } from "@supaterm/brand/palette";

import { BOLT_HEIGHT } from "./BoltField.ts";

// The light is drawn at a quarter size: it is blurred anyway.
const LIGHT_SCALE = 4;

const context2d = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas context");
  return context;
};

function trace(context: CanvasRenderingContext2D, squares: ReadonlyArray<Square>, grow = 0) {
  context.beginPath();
  for (const { x, y, size } of squares) {
    context.rect(x - grow, y - grow, size + 2 * grow, size + 2 * grow);
  }
  context.fill();
}

/** Paints `channel`'s pixels on `canvas` with the light they cast, `gain` times as strong. */
export function makeFieldPainter(canvas: HTMLCanvasElement, channel: Channel) {
  const context = context2d(canvas);
  const { ink, pulse } = inChannel(GOLD, channel);
  const lights = (["hot", "warm"] as const).map((name) => {
    const layer = document.createElement("canvas");
    return { name, layer, context: context2d(layer), colour: recolorHex(GOLD_AURA[name], channel) };
  });

  return (squares: ReadonlyArray<Square>, gain: number) => {
    const { clientWidth: width, clientHeight: height } = canvas;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      for (const { layer } of lights) {
        layer.width = Math.ceil(width / LIGHT_SCALE);
        layer.height = Math.ceil(height / LIGHT_SCALE);
      }
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    context.save();
    context.globalCompositeOperation = "lighter";
    context.imageSmoothingQuality = "high";
    for (const { name, layer, context: light, colour } of lights) {
      light.setTransform(1, 0, 0, 1, 0, 0);
      light.clearRect(0, 0, layer.width, layer.height);
      light.scale(1 / LIGHT_SCALE, 1 / LIGHT_SCALE);
      light.fillStyle = colour;
      trace(light, squares, 0.25);
      for (const [radius, strength, which] of AURA_BLOOM) {
        if (which !== name) continue;
        context.filter = `blur(${(radius * BOLT_HEIGHT * ratio).toFixed(1)}px)`;
        context.globalAlpha = Math.min(1, strength * gain);
        context.drawImage(layer, 0, 0, layer.width * LIGHT_SCALE, layer.height * LIGHT_SCALE);
      }
    }
    context.restore();

    bySteps(squares).forEach((step, index) => {
      context.fillStyle = stepColour(ink, pulse, index);
      trace(context, step);
    });
  };
}
